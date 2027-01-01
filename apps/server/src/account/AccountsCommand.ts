/**
 * `console accounts`: one account's state (`show`), its containment (`remove`, `lock`, `unlock`,
 * `locked`), the deletion of its data at a school on that school's instruction (`delete`) and the
 * 13-month sweep (`inactive`). Everything here prints ids, kinds, times and counts.
 */
import { DateText, School } from "@stu/core";
import { CryptoSuite } from "@stu/e2ee";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { LockoutsCommand } from "../auth/LockoutsCommand.ts";
import { Schools } from "../school/Schools.ts";
import { AccountLookup } from "./AccountLookup.ts";
import { AccountReport } from "./AccountReport.ts";
import { Deletion } from "./Deletion.ts";
import { InactiveAccounts } from "./InactiveAccounts.ts";
import { InstructedDeletion } from "./InstructedDeletion.ts";

export * as AccountsCommand from "./AccountsCommand.ts";

const show = Effect.fn("AccountsCommand.show")(
  function* (flags: Parameters<typeof AccountLookup.named>[0]) {
    const account = yield* AccountLookup.find(yield* AccountLookup.named(flags));

    yield* Console.log(AccountReport.lines(yield* AccountReport.of(account)).join("\n"));
  },
  // Reading the key state tells a passkey link an empty PRF output made from the others.
  Effect.provide(CryptoSuite.layer),
);

/** "1 session", "2 sessions". */
const counted = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

/**
 * What the operator matches against the school's instruction before `--confirm`, as legal asked
 * (12.12. and 26.12.): each school by id and published name, the sign-up date, the last day a device
 * was there, and whether an address exists. The id alone proves nothing, as it may have been passed on.
 * The other schools are for the operator only, never for the instructing school.
 */
const toMatch = Effect.fn("AccountsCommand.toMatch")(function* (report: AccountReport.Report) {
  const schools = yield* Effect.forEach(
    report.schools,
    ({ school }) =>
      Effect.map(Schools.row(School.Id.make(school)), (row) =>
        Option.match(row, {
          onNone: () => `  Schule: ${school} (no published name)`,
          onSome: ({ name }) => `  Schule: ${school} (${name})`,
        }),
      ),
    { concurrency: 1 },
  );

  const signedUp = School.today(undefined, DateTime.toEpochMillis(report.account.createdAt));

  // Only a demo account has no last day, which `refuseDemo` turned away, or one gone since.
  const lastSeen = Option.flatMap(report.deletion, (deletion) =>
    deletion._tag === "Planned" ? Option.some(deletion.lastDay) : Option.none(),
  );

  return [
    "Match it against the instruction before --confirm:",
    ...schools,
    `  Angemeldet am ${DateText.numeric(signedUp)}`,
    `  Zuletzt gemeldet am ${Option.match(lastSeen, { onNone: () => "?", onSome: DateText.numeric })}`,
    `  Adresse: ${report.account.address === "none" ? "nein" : "ja"}`,
    "Where the instruction says when the student signed up, or whether with an address, it must fit. The last day must not come after the day the student lost access. If anything doesn't fit, ask the school again and delete nothing.",
  ];
});

const deleteAccount = Effect.fn("AccountsCommand.delete")(
  function* (options: {
    readonly account: string;
    readonly school: School.Id;
    readonly instruction: string;
    readonly by: string;
    readonly confirm: boolean;
  }) {
    const { account, school, instruction, by } = options;
    yield* InstructedDeletion.refuseDemo(account);
    const report = yield* AccountReport.of(yield* AccountLookup.byId(account));

    if (!report.schools.some((at) => at.school === school)) {
      return yield* Deletion.NotAtSchool.make({ account, school });
    }

    if (!options.confirm) {
      const others = report.schools.length - 1;

      yield* Console.log(
        [
          ...AccountReport.lines(report),
          `Deleting the data of ${account} at ${school} on the school's instruction ${instruction} deletes its access, memberships and notebook there. ${
            others === 0
              ? `${school} is its only school, so the account goes too, as "Konto löschen" deletes it: its ${counted(report.ways.devices.length, "session", "sessions")}, passkeys, Notfallkarte and keys.`
              : `The account is at ${counted(others, "other school", "other schools")}, so it stays, and its devices drop the notebook at their next pull.`
          }`,
          ...(yield* toMatch(report)),
          `It records the instruction, the school, the time and ${by}, not the account.`,
        ].join("\n"),
      );

      return yield* LockoutsCommand.NotConfirmed.make();
    }

    const { deleted, sessions } = yield* InstructedDeletion.run(account, school, {
      reference: instruction,
      by,
    });

    yield* Console.log(
      [
        `Deleted the data of ${account} at ${school} (access, memberships, notebook) on the school's instruction ${instruction}, recorded with the school, the time and ${by}.`,
        deleted
          ? `${school} was its only school, so the account is gone too, as "Konto löschen" deletes it. Ended ${counted(sessions, "session", "sessions")}. Their open connections close within seconds, or at their next session check within 6 minutes if the server is reconnecting to the database. Each of those devices wipes its entries and unsent changes when it connects again, and opens at the start. Devices that a lock or \`sessions end --account\` signed out in the 90 days before do the same when the app next starts or comes back on screen online. Devices signed out otherwise, as by a new password or Notfallkarte, keep their copy.`
          : "The account stays, since another school keeps it. Its devices drop the notebook at their next pull, those online within seconds. Devices signed out before, as by a lock, keep their copy until they sign in again.",
        // The Urbs legal thread, 12.12.: anything more would tell the school of the others.
        "Tell the school only that its school's data for the account is deleted, the same whether the account is gone or not, and never name another school.",
      ].join("\n"),
    );
  },
  // Reading the key state tells a passkey link an empty PRF output made from the others.
  Effect.provide(CryptoSuite.layer),
);

/** A text an operator must give, such as a reference or their own name. */
const given = Schema.Trim.check(Schema.isNonEmpty());

export const command = Command.make("accounts").pipe(
  Command.withDescription(
    "Accounts: their state, their containment in an incident, and their deletion on a school's instruction or after 13 months away",
  ),
  Command.withSubcommands([
    Command.make("show", AccountLookup.flags, show).pipe(
      Command.withDescription(
        "Prints an account's lock, deletion day, schools, sessions, passkeys, Notfallkarte and key state, as ids, times and counts",
      ),
    ),
    ...LockoutsCommand.commands,
    Command.make(
      "delete",
      {
        account: Flag.String("account").pipe(
          Flag.withDescription("The account's id, as the student's device shows it under Diagnose"),
        ),
        school: Flag.String("school").pipe(
          Flag.withSchema(School.Id),
          Flag.withDescription(
            "The id of the school that instructed, whose part goes: the account's access, memberships and notebook there",
          ),
        ),
        instruction: Flag.String("instruction").pipe(
          Flag.withSchema(given),
          Flag.withDescription(
            "The reference of the school's instruction in Textform, such as its date and file number, never a name or an address. It is recorded",
          ),
        ),
        by: Flag.String("by").pipe(
          Flag.withSchema(given),
          Flag.withDescription("Who runs it, which is recorded"),
        ),
        confirm: Flag.Boolean("confirm").pipe(
          Flag.withDescription("Goes ahead. Without it, the command only says what it would do"),
          Flag.withDefault(false),
        ),
      },
      deleteAccount,
    ).pipe(
      Command.withDescription(
        "Deletes an account's data at a school on that school's instruction in Textform, also while it is locked: its access, memberships and notebook there, and the whole account as \"Konto löschen\" does when it was its only school. The school checked who asked; the student names the account by the id under Diagnose. Records the instruction, the school, the time and the operator",
      ),
    ),
    InactiveAccounts.command,
  ]),
);
