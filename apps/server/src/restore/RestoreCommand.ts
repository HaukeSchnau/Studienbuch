/**
 * What an operator reads and does after a restore (docs/operations/restore.md): `prepare` reports
 * it and stops the deploy, and `console restore open` lets devices connect again. Both print times,
 * school ids, days of AVVs and counts, nothing else.
 */
import { SyncEpoch } from "@stu/sync/server";
import * as CliError from "effect/cli/CliError";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Runtime from "effect/Runtime";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { SchoolExit } from "../school/SchoolExit.ts";
import { DeletionList } from "./DeletionList.ts";

export * as RestoreCommand from "./RestoreCommand.ts";

/** How long devices, old ones too, keep a confirmed change to send it again (`sync_settled_command`). */
const resendable = Duration.days(7);

/** What the operator has to know before the server opens, while it is closed after a restore. */
const closedAfter = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const restore = yield* SyncEpoch.closed;

  if (Option.isNone(restore)) return Option.none();
  const { dataUntil } = restore.value;
  const now = yield* DateTime.now;
  const { markedAt, repeatDue } = yield* DeletionList.standing;

  const schools = yield* sql<{ readonly school: string; readonly accounts: number }>`
    select s.id as school, count(a.account_id)::int as accounts
    from space s left join school_access a on a.school_id = s.id
    where s.kind = 'school' group by s.id order by s.id
  `;

  return Option.some({
    backupMade: Option.match(dataUntil, { onNone: () => "unknown", onSome: DateTime.formatIso }),
    changesLost: Option.match(dataUntil, {
      onNone: () => "unknown",
      onSome: (made) =>
        DateTime.isLessThan(made, DateTime.subtractDuration(now, resendable))
          ? "yes, those made after the backup and more than 7 days ago"
          : "no, devices send them again",
    }),
    // The list's time is when the old server last wrote there, for the operator to compare with the
    // time it stopped.
    deletionsRepeated: Option.match(
      Option.filter(markedAt, () => !repeatDue),
      { onNone: () => "no", onSome: (at) => `yes, from the list of ${DateTime.formatIso(at)}` },
    ),
    accounts: Object.fromEntries(schools.map(({ school, accounts }) => [school, accounts])),
  });
});

/** `prepare` or `serve` stopped after a restore. Its last log line says why, so nothing repeats it. */
export class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()(
  "RestoreCommand.Refused",
  {},
) {
  override readonly [Runtime.errorReported] = false;
}

const withoutList = Effect.logError(
  "The database was restored from a backup, and the list of deletions can't be read in full, so deleted accounts may be back. The server stays closed. Deploy again once the list can be read. docs/operations/restore.md says what else is possible",
);

/** Both days of each school's AVV. */
const agreements = (schools: ReadonlyArray<SchoolExit.OtherAgreement>) =>
  Object.fromEntries(
    schools.map(({ school, listed, here }) => [
      school,
      { listed: listed ?? "none", here: here ?? "none" },
    ]),
  );

const otherAgreements = (schools: ReadonlyArray<SchoolExit.OtherAgreement>) =>
  Effect.logError(
    "The database was restored from a backup, and the list of deletions names a school whose AVV date is another one here, so it wasn't deleted again. The server stays closed until someone has checked it: compare `listed`, the day in the list, and `here`, the day `access avv show` prints, with the signed AVV. If `listed` is right, set it with `access avv record --signed-on` and deploy again. docs/operations/restore.md says what else is possible",
  ).pipe(Effect.annotateLogs({ schools: agreements(schools) }));

/** Says which schools an opened server didn't delete again, since their AVV has another day. */
export const schoolsStay = (schools: ReadonlyArray<SchoolExit.OtherAgreement>) =>
  Effect.logError(
    "The list of deletions names a school whose AVV date is another one here, so it wasn't deleted again. Compare `listed`, the day in the list, and `here`, the day `access avv show` prints, with the signed AVV. If `listed` is right, set it with `access avv record --signed-on` and deploy again. If the school signed a new AVV since, leave it",
  ).pipe(Effect.annotateLogs({ schools: agreements(schools) }));

/**
 * Stops `prepare` while the deletions since the backup aren't all repeated for sure: the list isn't
 * `whole`, or names `schools` that have another AVV's day here.
 */
export const refuseUnrepeated = Effect.fn("RestoreCommand.refuseUnrepeated")(function* (
  whole: boolean,
  schools: ReadonlyArray<SchoolExit.OtherAgreement>,
) {
  if (!whole) yield* withoutList;

  if (schools.length > 0) yield* otherAgreements(schools);

  return yield* Refused.make();
});

/**
 * Ends `prepare`, so the deploy stops, and `serve`, which the host restarts without `prepare`,
 * while the server is closed after a restore. The host shows the last ten lines `prepare` printed
 * as the deploy's error, so what to do comes last. Calder repeats a failed deploy.
 */
export const requireOpen = Effect.gen(function* () {
  const facts = yield* closedAfter;

  if (Option.isNone(facts)) return;
  yield* Effect.logWarning("What the restored backup holds").pipe(Effect.annotateLogs(facts.value));

  if ((yield* DeletionList.standing).repeatDue) return yield* refuseUnrepeated(false, []);

  yield* Effect.logError(
    "The database was restored from a backup, so the server stays closed on purpose. Running this again changes nothing. docs/operations/restore.md says what comes before `console restore open --confirm`",
  );

  return yield* Refused.make();
}).pipe(
  Effect.catchTags({
    "SyncEpoch.NotStarted": () =>
      Effect.andThen(
        Effect.logError(
          "The database was restored from a backup, and `prepare` hasn't noticed yet. Deploy again, then follow docs/operations/restore.md up to `console restore open --confirm`",
        ),
        Refused.make(),
      ),
  }),
);

/** The server isn't closed after a restore. */
export class NotClosed extends Schema.TaggedError<NotClosed, { readonly brand: unique symbol }>()(
  "RestoreCommand.NotClosed",
  {},
) {
  override get [CliError.userMessage]() {
    return "The server isn't closed after a restore, so there is nothing to open.";
  }
}

/** The database came back from a backup, and no deploy got as far as noticing it. */
export class NotNoticed extends Schema.TaggedError<NotNoticed, { readonly brand: unique symbol }>()(
  "RestoreCommand.NotNoticed",
  {},
) {
  override get [CliError.userMessage]() {
    return "The database was restored from a backup, but `prepare` hasn't noticed yet. Deploy first, then open the server.";
  }
}

/** The report without `--confirm`, which opened nothing. */
export class NotConfirmed extends Schema.TaggedError<
  NotConfirmed,
  { readonly brand: unique symbol }
>()("RestoreCommand.NotConfirmed", {}) {
  override get [CliError.userMessage]() {
    return "The server stays closed. Once the reopening is approved and the school has its notice, run the command again with --confirm.";
  }
}

/** The deletions since the backup wait, and nobody decided to open the server without them. */
export class NotRepeated extends Schema.TaggedError<
  NotRepeated,
  { readonly brand: unique symbol }
>()("RestoreCommand.NotRepeated", {}) {
  override get [CliError.userMessage]() {
    return "The deletions since the backup haven't been repeated, so the server stays closed. Deploy again once the list can be read. Opening without it is the Geschäftsführer's decision, and legal hears of it first: then add --without-deletion-list.";
  }
}

const open = Effect.fn("RestoreCommand.open")(function* ({
  confirm,
  withoutDeletionList,
}: {
  readonly confirm: boolean;
  readonly withoutDeletionList: boolean;
}) {
  const facts = yield* closedAfter.pipe(
    Effect.catchTags({ "SyncEpoch.NotStarted": () => NotNoticed.make() }),
  );

  if (Option.isNone(facts)) return yield* NotClosed.make();
  const { backupMade, changesLost, deletionsRepeated, accounts } = facts.value;
  const { repeatDue } = yield* DeletionList.standing;

  yield* Console.log(
    [
      `Backup made: ${backupMade}`,
      `Changes lost for good: ${changesLost}`,
      `Deletions repeated: ${deletionsRepeated}`,
      ...Object.entries(accounts).map(([school, count]) => `Accounts at ${school}: ${count}`),
    ].join("\n"),
  );

  if (repeatDue && !withoutDeletionList) return yield* NotRepeated.make();

  if (repeatDue) {
    yield* Console.log(
      "Accounts deleted since the backup are back, and whoever still has one can use it again. The first deploy that can read the list deletes them again, with everything entered until then. The longer that takes, the more goes with them.",
    );
  }

  if (!confirm) return yield* NotConfirmed.make();
  yield* SyncEpoch.open;
  yield* Console.log("The server may start again. Deploy it now.");
});

export const command = Command.make("restore").pipe(
  Command.withDescription("The server after its database came back from a backup"),
  Command.withSubcommands([
    Command.make(
      "open",
      {
        confirm: Flag.Boolean("confirm").pipe(
          Flag.withDescription("Opens the server. Without it, the command only prints the report"),
          Flag.withDefault(false),
        ),
        withoutDeletionList: Flag.Boolean("without-deletion-list").pipe(
          Flag.withDescription(
            "Opens although the deletions since the backup weren't repeated: the Geschäftsführer's decision, which legal hears of first",
          ),
          Flag.withDefault(false),
        ),
      },
      open,
    ).pipe(Command.withDescription("Lets the server start and devices connect after a restore")),
  ]),
);
