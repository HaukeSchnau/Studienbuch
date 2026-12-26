/**
 * A school's exit: from `record` on, its codes admit nobody and its members' devices hold the day
 * (`SchoolEnd`), until `cancel`. On the day, `erase` deletes everything that names the school but
 * the records that outlive it for six years: its `school_exit` row, the account hand-overs and the
 * deletions on its instruction (`InstructedDeletion`) (docs/operations/school-exit.md).
 */
import { CivilTime, Course, DateText, Notebook, School, SchoolEnd } from "@stu/core";
import { Blobs, Compaction, SyncWriter } from "@stu/sync/server";
import * as CliError from "effect/cli/CliError";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { Deletion } from "../account/Deletion.ts";
import { DemoSchool } from "../demo/DemoSchool.ts";
import { Lease } from "../import/Lease.ts";
import { Database } from "../infra/database/Database.ts";
import { DeletionList } from "../restore/DeletionList.ts";
import { DeletionStore } from "../restore/DeletionStore.ts";
import { AccessCodes } from "./AccessCodes.ts";
import { ProcessingAgreement } from "./ProcessingAgreement.ts";
import { Schools } from "./Schools.ts";

export * as SchoolExit from "./SchoolExit.ts";

/** What the school chose for its data: handed back, then deleted, or deleted only. */
export const Choice = Schema.Literals(["return", "delete"]);

export type Choice = typeof Choice.Type;

/**
 * The deletion comes at the earliest this many days after the school's instruction, unless the
 * school asks for an earlier day (the AVV's Ziffer 9, as the Urbs legal thread agreed on 12.12.).
 */
export const noticeDays = 30;

export interface Instruction {
  readonly choice: Choice;
  readonly instructedOn: CivilTime.PlainDate;
  readonly endsOn: CivilTime.PlainDate;
  /** The school asked for a deletion day sooner than {@link noticeDays} after its instruction. */
  readonly earlier: boolean;
  /** The operator who records it. */
  readonly by: string;
}

/**
 * What the deletion found to delete when it started, as counts only (`school_exit.planned`). A
 * device may still write to its notebook until its account's turn, so these are the start's.
 */
export const Counts = Schema.Struct({
  /**
   * Accounts at no other school, which go as "Konto löschen" deletes them: those it admitted, and
   * those its codes made or signed up that no school admitted.
   */
  accounts: Schema.Int,
  /** Accounts kept at another school, which lose this school's notebook, access and memberships. */
  keptAccounts: Schema.Int,
  notebooks: Schema.Int,
  /** Live rows of the notebooks, readable and sealed. */
  notebookRows: Schema.Int,
  courses: Schema.Int,
  /** Live rows of the School and course spaces: the published school data. */
  schoolRows: Schema.Int,
  codes: Schema.Int,
  /** Versions of WebUntis reads in the import's store. */
  reads: Schema.Int,
  importRuns: Schema.Int,
  corpusExports: Schema.Int,
  /** Kept accounts' command-log entries whose readable arguments go (the legal thread's Q7). */
  commands: Schema.Int,
});

export type Counts = typeof Counts.Type;

const decodeCounts = Schema.decodeUnknownEffect(Counts);

const decodeDay = Schema.decodeUnknownEffect(CivilTime.PlainDate);

const encodeCounts = Schema.encodeEffect(Schema.fromJsonString(Counts));

/** An exit on record. */
export interface Exit {
  /** The school's name when its deletion started, since its School row goes with it. */
  readonly schoolName: string | null;
  readonly choice: Choice;
  /** Days as `YYYY-MM-DD`. */
  readonly avvSignedOn: string | null;
  readonly instructedOn: string;
  readonly endsOn: string;
  readonly recordedBy: string;
  readonly recordedAt: Date;
  /** The last archive handed back, and its SHA-256. */
  readonly exportedAt: Date | null;
  readonly exportSha256: string | null;
  readonly deletingSince: Date | null;
  readonly planned: Option.Option<Counts>;
  readonly deletedAt: Date | null;
  readonly deletedBy: string | null;
}

/** The demo school's data is invented, and nobody's to hand back or delete. */
export class InventedSchool extends Schema.TaggedError<
  InventedSchool,
  { readonly brand: unique symbol }
>()("SchoolExit.InventedSchool", {}) {
  override get [CliError.userMessage]() {
    return "The demo school never leaves: its data is invented.";
  }
}

/** The school's deletion has started, so its exit can't move or end. */
export class Deleting extends Schema.TaggedError<Deleting, { readonly brand: unique symbol }>()(
  "SchoolExit.Deleting",
  { school: Schema.String },
) {
  override get [CliError.userMessage]() {
    return `The deletion of ${this.school} has started, so its exit can't change any more. Run the deletion to its end.`;
  }
}

/** The deletion day comes too soon after the instruction. */
export class TooSoon extends Schema.TaggedError<TooSoon, { readonly brand: unique symbol }>()(
  "SchoolExit.TooSoon",
  { endsOn: Schema.String, earliest: Schema.String, earlier: Schema.Boolean },
) {
  override get [CliError.userMessage]() {
    return this.earlier
      ? `--ends-on ${this.endsOn} comes before the instruction on ${this.earliest}.`
      : `--ends-on ${this.endsOn} is less than ${noticeDays} days after the instruction; the earliest day is ${this.earliest}. Only the school can ask for an earlier one, in Textform: then add --earlier.`;
  }
}

/** The school has an exit on record, which admits nobody and takes no wipe. */
export class Recorded extends Schema.TaggedError<Recorded, { readonly brand: unique symbol }>()(
  "SchoolExit.Recorded",
  { school: Schema.String },
) {
  override get [CliError.userMessage]() {
    return `${this.school} has an exit on record (school exit show), so it admits nobody and takes no wipe. Only \`school exit cancel\` takes the exit back.`;
  }
}

/** The school's exit, if one is on record. */
export const recordOf = Effect.fn("SchoolExit.recordOf")(function* (school: School.Id) {
  const sql = yield* SqlClient.SqlClient;

  const [record] = yield* sql<Omit<Exit, "planned"> & { readonly planned: unknown }>`
    select school_name as "schoolName", choice, avv_signed_on::text as "avvSignedOn",
      instructed_on::text as "instructedOn",
      ends_on::text as "endsOn", recorded_by as "recordedBy", recorded_at as "recordedAt",
      exported_at as "exportedAt", export_sha256 as "exportSha256",
      deleting_since as "deletingSince", planned, deleted_at as "deletedAt",
      deleted_by as "deletedBy"
    from school_exit where school_id = ${school}
  `;

  if (record === undefined) return Option.none<Exit>();

  // Only `erase` writes the counts, so a row whose counts don't decode is a defect.
  const planned =
    record.planned === null
      ? Option.none<Counts>()
      : Option.some(yield* Effect.orDie(decodeCounts(record.planned)));

  return Option.some<Exit>({ ...record, planned });
});

/**
 * The school `text` names for its exit: one with an exit on record, also after the deletion took
 * its space, or else one with a School space.
 */
export const schoolOf = Effect.fn("SchoolExit.schoolOf")(function* (text: string) {
  const sql = yield* SqlClient.SqlClient;
  const id = School.Id.makeOption(text);

  if (Option.isSome(id)) {
    const [recorded] = yield* sql`select 1 from school_exit where school_id = ${id.value}`;

    if (recorded !== undefined) return id.value;
  }

  return yield* Schools.idOf(text);
});

/**
 * Fails with {@link Recorded} if the school has an exit on record. The caller holds the school's
 * lock, which `record` and `cancel` hold exclusively, so the answer holds until it commits.
 */
export const refuseRecorded = Effect.fn("SchoolExit.refuseRecorded")(function* (school: School.Id) {
  if (Option.isSome(yield* recordOf(school))) return yield* Recorded.make({ school });
});

/** Writes the School space's `SchoolEnd`, or with none removes it, on the publish's path. */
const setEnd = Effect.fn("SchoolExit.setEnd")(
  function* (school: School.Id, endsOn: Option.Option<CivilTime.PlainDate>) {
    const writer = yield* SyncWriter.Service;

    yield* writer.reconcile(
      school,
      SchoolEnd.Row,
      Option.match(endsOn, {
        onNone: () => [],
        onSome: (day) => [{ id: school, row: { endsOn: day } }],
      }),
      { covers: () => true },
    );
  },
  // The row is the schema's own, so a write it refuses is a defect.
  Effect.orDie,
);

/**
 * Records the school's exit, or moves its day or changes its choice when one is on record, until
 * the deletion starts. Its codes admit nobody from the commit on. Answers whether an exit was on
 * record before.
 */
export const record = Effect.fn("SchoolExit.record")(function* (
  school: School.Id,
  instruction: Instruction,
) {
  const sql = yield* SqlClient.SqlClient;

  if (school === DemoSchool.id) return yield* InventedSchool.make();

  const earliest = CivilTime.addDays(
    instruction.instructedOn,
    instruction.earlier ? 0 : noticeDays,
  );

  if (CivilTime.order(instruction.endsOn, earliest) < 0) {
    return yield* TooSoon.make({
      endsOn: CivilTime.format(instruction.endsOn),
      earliest: CivilTime.format(earliest),
      earlier: instruction.earlier,
    });
  }

  const now = DateTime.toDateUtc(yield* DateTime.now);

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      // Exclusively, as a publish holds it: an admission that holds it shared finishes first, and
      // every later one sees the exit.
      yield* Schools.holdSpaces(school, "update");

      const before = yield* recordOf(school);

      if (Option.isSome(before) && before.value.deletingSince !== null) {
        return yield* Deleting.make({ school });
      }

      const agreement = yield* ProcessingAgreement.recordOf(school);
      const avvSignedOn = Option.getOrNull(Option.flatMapNullishOr(agreement, (it) => it.signedOn));

      yield* sql`
        insert into school_exit
          (school_id, avv_signed_on, choice, instructed_on, ends_on, recorded_by, recorded_at)
        values (
          ${school}, ${avvSignedOn}, ${instruction.choice},
          ${CivilTime.format(instruction.instructedOn)}, ${CivilTime.format(instruction.endsOn)},
          ${instruction.by}, ${now}
        )
        on conflict (school_id) do update set
          avv_signed_on = excluded.avv_signed_on, choice = excluded.choice,
          instructed_on = excluded.instructed_on, ends_on = excluded.ends_on,
          recorded_by = excluded.recorded_by, recorded_at = excluded.recorded_at
      `;

      yield* setEnd(school, Option.some(instruction.endsOn));

      return Option.isSome(before);
    }),
  );
});

/**
 * Takes the school's exit back until its deletion starts, so its codes admit again, the sign-ups
 * confirmed during it are admitted (`AccessCodes.admitKept`), and its devices drop the day. Answers
 * whether one was on record.
 */
export const cancel = Effect.fn("SchoolExit.cancel")(function* (school: School.Id) {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* Schools.holdSpaces(school, "update");

      const before = yield* recordOf(school);

      if (Option.isNone(before)) return false;

      if (before.value.deletingSince !== null) return yield* Deleting.make({ school });

      yield* sql`delete from school_exit where school_id = ${school}`;
      yield* AccessCodes.admitKept(school);
      yield* setEnd(school, Option.none());

      return true;
    }),
  );
});

/** No exit is on record, so nothing allows the school's deletion. */
export class NotRecorded extends Schema.TaggedError<
  NotRecorded,
  { readonly brand: unique symbol }
>()("SchoolExit.NotRecorded", { school: Schema.String }) {
  override get [CliError.userMessage]() {
    return `${this.school} has no exit on record. Only a recorded exit whose day has come allows the deletion (school exit record).`;
  }
}

/** The deletion day hasn't come yet. */
export class BeforeTheDay extends Schema.TaggedError<
  BeforeTheDay,
  { readonly brand: unique symbol }
>()("SchoolExit.BeforeTheDay", { school: Schema.String, endsOn: Schema.String }) {
  override get [CliError.userMessage]() {
    return `${this.school} is deleted on ${this.endsOn}, not before. If the school asks in Textform for an earlier day, record the exit again with that day and --earlier.`;
  }
}

/** The school chose to get its data back, and no archive was made yet. */
export class NotExported extends Schema.TaggedError<
  NotExported,
  { readonly brand: unique symbol }
>()("SchoolExit.NotExported", { school: Schema.String }) {
  override get [CliError.userMessage]() {
    return `${this.school} chose to get its data back before the deletion, and no archive was made yet. Make it with school exit export first.`;
  }
}

/** Rows still name the school once everything was deleted, so the last step rolled back. */
export class NotGone extends Schema.TaggedError<NotGone, { readonly brand: unique symbol }>()(
  "SchoolExit.NotGone",
  { school: Schema.String, left: Schema.Record(Schema.String, Schema.Int) },
) {
  override get [CliError.userMessage]() {
    const left = Object.entries(this.left)
      .map(([where, count]) => `${where} ${count}`)
      .join(", ");

    return `The last step rolled back, because rows still named ${this.school} after it: ${left}. Run it again. If it fails the same way, the deletion misses these rows and needs a change in SchoolExit.erase.`;
  }
}

/** Under the account's lock, another school admitted the account. */
class OtherSchool extends Schema.TaggedError<OtherSchool, { readonly brand: unique symbol }>()(
  "SchoolExit.OtherSchool",
  {},
) {}

/**
 * Accounts `u` at no school that one of the school's reservations made or carries a sign-up of,
 * such as a sign-up under way when the exit was recorded. Made for this school, they have no use
 * once it has left (Art. 5(1)(b), (e) DSGVO).
 */
const signedUpOnly = (sql: SqlClient.SqlClient, school: School.Id) => sql`
  not exists (select 1 from school_access a where a.account_id = u.id)
  and exists (
    select 1 from access_reservation r join access_code c on c.id = r.code_id
    where c.school_id = ${school}
      and (r.spent_by = u.id or r.pending_account = u.id
        or exists (select 1 from access_sign_up s where s.reservation_id = r.id and s.account_id = u.id))
  )
`;

/** How many accounts {@link signedUpOnly} finds. */
const signedUpCount = (sql: SqlClient.SqlClient, school: School.Id) =>
  sql`(select count(*) from auth_user u where ${signedUpOnly(sql, school)})::int`;

/** What a deletion of the school finds now. */
export const count = Effect.fn("SchoolExit.count")(function* (school: School.Id) {
  const sql = yield* SqlClient.SqlClient;

  const [counts] = yield* sql<Counts>`
    with spaces as (
      select id, kind from space where id = ${school} or parent_id = ${school}
    ), admitted as (
      select a.account_id as account, exists (
        select 1 from school_access o where o.account_id = a.account_id and o.school_id <> ${school}
      ) as kept
      from school_access a where a.school_id = ${school}
    ), rows as (
      select s.kind, r.data is not null as readable from sync_row r join spaces s on s.id = r.space_id
      where r.data is not null or r.ct is not null
    )
    select
      (select count(*) from admitted where not kept)::int + ${signedUpCount(sql, school)}
        as accounts,
      (select count(*) from admitted where kept)::int as "keptAccounts",
      (select count(*) from spaces where kind = ${Notebook.Space.name})::int as notebooks,
      (select count(*) from rows where kind = ${Notebook.Space.name})::int as "notebookRows",
      (select count(*) from spaces where kind = ${Course.Space.name})::int as courses,
      (select count(*) from rows where kind <> ${Notebook.Space.name} and readable)::int
        as "schoolRows",
      (select count(*) from access_code where school_id = ${school})::int as codes,
      (select count(*) from source_version where school_id = ${school})::int as reads,
      (select count(*) from import_run where school_id = ${school})::int as "importRuns",
      (select count(*) from import_export where school_id = ${school})::int as "corpusExports",
      (select count(*) from command_log l join sync_client c on c.id = l.client_id
        where c.account_id in (select account from admitted where kept)
          and ${Deletion.keepsArguments(sql, school)})::int as commands
  `;

  // One aggregate row always comes back.
  return yield* Effect.orDie(decodeCounts(counts));
});

/** The day the school signed its AVV as `processing_agreement` has it, or null without one. */
export const avvSignedOn = (school: School.Id) =>
  Effect.map(ProcessingAgreement.recordOf(school), (agreement) =>
    Option.getOrNull(Option.flatMapNullishOr(agreement, ({ signedOn }) => signedOn)),
  );

/** Notes in the school's `school_exit` row that its deletion started, and what it finds. */
const markDeleting = Effect.fn("SchoolExit.markDeleting")(function* (
  school: School.Id,
  at: DateTime.Utc,
) {
  const sql = yield* SqlClient.SqlClient;
  const planned = yield* count(school);
  const deletingSince = DateTime.toDateUtc(at);

  const schoolName = Option.getOrNull(Option.map(yield* Schools.row(school), ({ name }) => name));

  yield* sql`
    update school_exit set deleting_since = ${deletingSince}, school_name = ${schoolName},
      planned = ${yield* Effect.orDie(encodeCounts(planned))}::jsonb
    where school_id = ${school}
  `;

  yield* Effect.logInfo("A school's deletion started").pipe(
    Effect.annotateLogs({ school, ...planned }),
  );

  return { schoolName, deletingSince, planned: Option.some(planned) };
});

/**
 * Step 1: checks the day and the export, and sets `deleting_since` and the counts once, under the
 * school's lock, as `record` and `cancel` take it. From the commit on, the exit can't change, and
 * the import's lease and export refuse the school. Answers the exit as it stands.
 */
const begin = Effect.fn("SchoolExit.begin")(function* (school: School.Id) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* DateTime.now;

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* Schools.holdSpaces(school, "update");

      const exit = yield* recordOf(school);

      if (Option.isNone(exit)) return yield* NotRecorded.make({ school });

      if (exit.value.deletingSince !== null) return exit.value;
      const { endsOn, choice, exportedAt } = exit.value;
      const row = yield* Schools.row(school);
      const today = School.today(Option.getOrUndefined(row), DateTime.toEpochMillis(now));

      // `record` wrote the day.
      if (CivilTime.order(today, yield* Effect.orDie(decodeDay(endsOn))) < 0) {
        return yield* BeforeTheDay.make({ school, endsOn });
      }

      if (choice === "return" && exportedAt === null) return yield* NotExported.make({ school });

      return { ...exit.value, ...(yield* markDeleting(school, now)) };
    }),
  );
});

/**
 * Step 1's other half, on its own because it waits up to five minutes: pauses the import for good
 * and waits out a run that still reads, whose store writes have no fence. Another owner's pause
 * stops new runs just as well, so then it only waits.
 */
const stopImport = (school: School.Id) =>
  Lease.pause(school, Lease.exitPause).pipe(
    Effect.catchTags({
      "Lease.PausedByOther": () =>
        Effect.asVoid(
          Effect.repeat(Lease.drained(school), {
            schedule: Schedule.spaced("1 second"),
            until: (drained) => drained,
          }),
        ),
    }),
  );

/** Under the account's lock, fails with `OtherSchool` unless {@link signedUpOnly} holds for it. */
const onlySignedUp = (account: string, school: School.Id) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    Effect.flatMap(
      sql`select 1 from auth_user u where u.id = ${account} and ${signedUpOnly(sql, school)}`,
      (still) => (still.length > 0 ? Effect.void : OtherSchool.make()),
    ),
  );

/**
 * Step 2, one transaction per account, in id order: every account admitted to the school loses its
 * part there, the whole account when the school is its only one (`Deletion.atSchool`), then every
 * account at no school that the school's codes made or signed up ({@link signedUpOnly}). Each deleted
 * account's devices learn that the school's end was the reason (`AccountDeletion.WhyEnded`).
 */
const eraseAccounts = Effect.fn("SchoolExit.eraseAccounts")(function* (
  school: School.Id,
  on: DateTime.Utc,
) {
  const sql = yield* SqlClient.SqlClient;

  const first = (accounts: Statement.Statement<{ readonly account: string }>) =>
    Effect.map(accounts, ([row]) => row?.account);

  const admitted = first(sql`
    select account_id as account from school_access where school_id = ${school}
    order by account_id limit 1
  `);

  const signedUp = first(sql`
    select u.id as account from auth_user u where ${signedUpOnly(sql, school)}
    order by u.id limit 1
  `);

  const done = { deleted: 0, kept: 0, signedUp: 0 };

  for (let account = yield* admitted; account !== undefined; account = yield* admitted) {
    // One that left the school meanwhile isn't listed again.
    const outcome = yield* Deletion.atSchool(account, school, { on, schoolEnded: true }).pipe(
      Effect.catchTags({ "Deletion.NotAtSchool": () => Effect.succeedNone }),
    );

    if (Option.isSome(outcome)) done[outcome.value.deleted ? "deleted" : "kept"]++;
  }

  // One that another school admitted since stays, and its tie here goes with the codes in step 3.
  for (let account = yield* signedUp; account !== undefined; account = yield* signedUp) {
    const { value: deleted } = yield* Deletion.announcing(
      Deletion.run(account, {
        listed: true,
        guard: onlySignedUp(account, school),
        schoolEnded: true,
      }).pipe(
        Effect.as(true),
        Effect.catchTags({ "SchoolExit.OtherSchool": () => Effect.succeed(false) }),
      ),
    );

    if (deleted) done.signedUp++;
  }

  yield* Effect.logInfo("A school's accounts were deleted or left it").pipe(
    Effect.annotateLogs({ school, ...done }),
  );
});

/**
 * How many rows still name the school, by where, leaving out its `school_exit` row, the account
 * hand-overs (`account_handover`) and the deletions on its instruction (`instructed_deletion`),
 * which outlive it, with the accounts its codes made that step 2 left, as counted before the codes
 * went.
 */
const leftOver = Effect.fn("SchoolExit.leftOver")(function* (
  school: School.Id,
  spaces: ReadonlyArray<string>,
  signedUp: number,
) {
  const sql = yield* SqlClient.SqlClient;

  const tables = yield* sql<{ readonly name: string }>`
    select table_name as name from information_schema.columns
    where table_schema = current_schema() and column_name = 'school_id'
      and table_name not in ('school_exit', 'account_handover', 'instructed_deletion')
    order by table_name
  `;

  const counted = yield* Effect.forEach(
    tables,
    ({ name }) =>
      Effect.map(
        sql<{ readonly count: number }>`
          select count(*)::int as count from ${sql(name)} where school_id = ${school}
        `,
        ([row]) => [name, row?.count ?? 0] as const,
      ),
    { concurrency: 1 },
  );

  const [named] = yield* sql<{ readonly spaces: number; readonly commands: number }>`
    select
      (select count(*) from space where id = ${school} or parent_id = ${school})::int as spaces,
      (select count(*) from command_log l
        where l.kind = 'Mutate' and l.detail -> 'args' is not null
          and l.space_ids && ${spaces}::text[])::int as commands
  `;

  const all: ReadonlyArray<readonly [string, number]> = [
    ...counted,
    ["space", named?.spaces ?? 0],
    ["command_log", named?.commands ?? 0],
    ["auth_user", signedUp],
  ];

  return Object.fromEntries(all.filter(([, each]) => each !== 0));
});

/**
 * Step 3, in one transaction, in the lock order of `docs/internals/sign-up-locks.md` and a publish:
 * the import's row, the school, reservations, codes, then the spaces. The keys from `school_access`,
 * `access_code`, `processing_agreement` and `space.parent_id` don't cascade, so a row step 2 left
 * fails a delete, and the check fails on anything else that still names the school.
 */
const eraseSchool = Effect.fn("SchoolExit.eraseSchool")(function* (
  school: School.Id,
  { by, on, again }: { readonly by: string; readonly on: DateTime.Utc; readonly again: boolean },
) {
  const sql = yield* SqlClient.SqlClient;
  const now = DateTime.toDateUtc(yield* DateTime.now);

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      // It waits for a sweep that holds the school, as a publish does.
      yield* Database.waitLonger;

      yield* sql`select 1 from import_school where school_id = ${school} for update`;
      yield* Schools.holdSpaces(school, "update");

      yield* sql`
        select 1 from access_reservation
        where code_id in (select id from access_code where school_id = ${school})
        order by id
        for update
      `;

      yield* sql`select 1 from access_code where school_id = ${school} order by id for update`;
      const signedOn = yield* avvSignedOn(school);

      // Before the codes go, which are these accounts' only tie to the school. With the reservations
      // held, no sign-up, confirmation or admission changes a tie meanwhile.
      const [stranded] = yield* sql<{ readonly accounts: number }>`
        select ${signedUpCount(sql, school)} as accounts
      `;

      // Reservations and sign-ups cascade.
      yield* sql`delete from access_code where school_id = ${school}`;
      yield* sql`delete from processing_agreement where school_id = ${school}`;
      yield* sql`delete from source_version where school_id = ${school}`;
      yield* sql`delete from import_run where school_id = ${school}`;
      yield* sql`delete from import_export where school_id = ${school}`;
      yield* sql`delete from retention_sweep where school_id = ${school}`;
      yield* sql`delete from import_school where school_id = ${school}`;

      const spaces = (yield* sql<{ readonly id: string }>`
        select id from space where id = ${school} or parent_id = ${school}
        order by id
        for update
      `).map(({ id }) => id);

      // Rows, memberships and resets cascade, the notebooks' sealed rows and key boxes among them.
      yield* Blobs.leave(spaces, on);
      yield* sql`delete from space where parent_id = ${school}`;
      yield* sql`delete from space where id = ${school}`;

      // A repeat leaves them to `Expiry`, whose rule covers a sign-up without a code.
      const left = yield* leftOver(school, spaces, again ? 0 : (stranded?.accounts ?? 0));

      if (Object.keys(left).length > 0) return yield* NotGone.make({ school, left });

      // At the end: a deletion that stops before it still has accounts to decide about, and a repeat
      // decides nothing (`eraseAgain`). It goes on in the operator's next run.
      if (!again) {
        yield* DeletionList.note(
          DeletionStore.School.make({ school, avvSignedOn: signedOn }),
          yield* DateTime.now,
        );
      }

      yield* sql`
        update school_exit set deleted_at = ${now}, deleted_by = ${by} where school_id = ${school}
      `;

      yield* Effect.logInfo("A school was deleted at its exit, and nothing names it any more").pipe(
        Effect.annotateLogs({ school, by }),
      );

      return now;
    }),
  );
});

/**
 * Deletes everything that names the school once its exit's day has come, as `--confirm` runs it,
 * and keeps its `school_exit` row with the counts and `deleted_at`. Every step converges, so after
 * a crash anywhere a second run finishes the job. Answers the exit as it stands afterwards.
 */
export const erase = Effect.fn("SchoolExit.erase")(function* (school: School.Id, by: string) {
  const started = yield* begin(school);

  if (started.deletedAt !== null) return started;

  yield* stopImport(school);
  // The day itself and not the run, so a deletion repeated after a restore keeps the photos' time.
  const on = yield* Effect.orDie(Effect.fromOption(DateTime.make(started.endsOn)));
  yield* eraseAccounts(school, on);
  const deletedAt = yield* eraseSchool(school, { by, on, again: false });

  return { ...started, deletedAt, deletedBy: by } satisfies Exit;
});

/** Whether anything still names the school but the records that outlive it. */
export const remains = (school: School.Id) =>
  Effect.map(leftOver(school, [], 0), (left) => Object.keys(left).length > 0);

/** The day in the list isn't the day this database has for the school's AVV, so it isn't the same. */
export class OtherAgreement extends Schema.TaggedError<
  OtherAgreement,
  { readonly brand: unique symbol }
>()("SchoolExit.OtherAgreement", {
  school: Schema.String,
  listed: Schema.NullOr(Schema.String),
  here: Schema.NullOr(Schema.String),
}) {}

/**
 * After a restore, deletes the school again whose deletion ended at `since`, once its AVV's day is
 * still the `listed` one (D122), but no account: each that went with it has an entry of its own. One
 * that is still here loses its part and stays, since another school may have kept it. An exit that
 * the backup holds is taken as it is, and none made up: the filed letter stays the proof.
 */
export const eraseAgain = Effect.fn("SchoolExit.eraseAgain")(function* (
  school: School.Id,
  listed: string | null,
  since: DateTime.Utc,
  by: string,
) {
  // Before what is left, since another run may finish the deletion in between, and the day goes too.
  const here = yield* avvSignedOn(school);

  if (!(yield* remains(school))) return;

  if (here !== listed) return yield* OtherAgreement.make({ school, listed, here });
  const exit = yield* recordOf(school);

  if (Option.isSome(exit) && exit.value.deletingSince === null) yield* markDeleting(school, since);

  yield* stopImport(school);

  const on = Option.flatMap(exit, ({ endsOn }) => DateTime.make(endsOn)).pipe(
    Option.getOrElse(() => since),
  );

  const sql = yield* SqlClient.SqlClient;

  const members = yield* sql<{ readonly account: string }>`
    select account_id as account from school_access where school_id = ${school} order by account_id
  `;

  yield* Effect.forEach(members, ({ account }) => Deletion.partAgain(account, school, { on }), {
    concurrency: 1,
    discard: true,
  });
  yield* eraseSchool(school, { by, on, again: true });
});

/** The schools whose deletion started and hasn't finished, such as in a backup made meanwhile. */
export const unfinished = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql<{ readonly school: School.Id }>`
    select school_id as school from school_exit
    where deleting_since is not null and deleted_at is null order by school_id
  `;

  return rows.map(({ school }) => school);
}).pipe(Effect.withSpan("SchoolExit.unfinished"));

/** "1 Konto", "2 Konten": the count and the form for it. */
const counted = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

/** The form for the count, such as "das" or "die". */
const agreeing = (count: number, one: string, many: string) => (count === 1 ? one : many);

/**
 * How long copies outside the database last after the deletion day, in days (Anlage 1). Traces
 * say 8: ClickHouse drops a Berlin day by a four-hourly TTL merge, so day 7's spans last 4 h more.
 */
export const lasting = {
  traces: 8,
  logs: 10,
  backups: 35,
  // Three days more than the server keeps one, for the daily cleanup and one that fails.
  photos: Blobs.keptDays + 3,
} as const;

/** How many years after the end of its year the record stays, as the letter's copy (§ 257 HGB). */
export const recordYears = 6;

/**
 * The year through whose end a record made at `at` stays, by Germany's calendar: the copy of the
 * Löschbestätigung from its deletion on, a run of the accounts export from that run on, and a
 * deletion on a school's instruction from that deletion on (`InstructedDeletion.forget`).
 */
export const keptThrough = (at: Date) => School.today(undefined, at.getTime()).year + recordYears;

/**
 * Deletes each record past the year {@link keptThrough} names at `now`: a deleted school's
 * `school_exit` row by its deletion, and each run of the accounts export by its own day, whether
 * its exit was cancelled, still runs or ended in the deletion. Nothing of an exit still being
 * deleted goes. Answers how many rows went.
 */
export const forgetRecords = Effect.fn("SchoolExit.forgetRecords")(function* (now: DateTime.Utc) {
  const sql = yield* SqlClient.SqlClient;
  const year = School.today(undefined, DateTime.toEpochMillis(now)).year;
  const past = ({ at }: { readonly at: Date }) => keptThrough(at) < year;

  const deleting = sql`
    exists (
      select 1 from school_exit e
      where e.school_id = h.school_id and e.deleting_since is not null and e.deleted_at is null
    )
  `;

  const exits = yield* sql<{ readonly school: string; readonly at: Date }>`
    select school_id as school, deleted_at as at from school_exit where deleted_at is not null
  `.pipe(Effect.map((rows) => rows.filter(past).map(({ school }) => school)));

  // `at` is the key's millisecond instant, as `SchoolExport.handOverAccounts` writes it.
  const handovers = yield* sql<{ readonly school: string; readonly at: Date }>`
    select school_id as school, at from account_handover h where not ${deleting}
  `.pipe(Effect.map((rows) => rows.filter(past)));

  if (exits.length === 0 && handovers.length === 0) return { exits: 0, handovers: 0 };

  const handed =
    handovers.length === 0
      ? []
      : yield* sql`
          delete from account_handover h
          where ${sql.or(handovers.map(({ school, at }) => sql`(h.school_id = ${school} and h.at = ${at})`))}
            and not ${deleting}
          returning 1
        `;

  const exited =
    exits.length === 0
      ? []
      : yield* sql`
          delete from school_exit where school_id in ${sql.in(exits)} and deleted_at is not null
          returning 1
        `;

  const counts = { exits: exited.length, handovers: handed.length };

  yield* Effect.logInfo("Deleted the exit and export records past their retention").pipe(
    Effect.annotateLogs(counts),
  );

  return counts;
});

/** Which records of the school outlive it beside the exit's own. */
export interface Kept {
  /** Runs of the accounts export (`account_handover`). */
  readonly handedOver: boolean;
  /** Deletions of single accounts' parts on its instruction (`instructed_deletion`). */
  readonly instructed: boolean;
  /** The entries that repeat the deletion after a restore, once the list runs (`DeletionList`). */
  readonly listed: boolean;
}

/**
 * The Löschbestätigung in the Urbs legal thread's words of 12.12., filled in, with the address,
 * place and date left for the sender and times in Germany's zone. It names the records `kept`
 * holds, and only those. None before the deletion has finished, or without an AVV.
 */
export const letter = Effect.fn("SchoolExit.letter")(function* (exit: Exit, kept: Kept) {
  const { avvSignedOn, deletedAt } = exit;
  const { handedOver, instructed, listed } = kept;

  if (deletedAt === null || avvSignedOn === null || Option.isNone(exit.planned)) {
    return Option.none<string>();
  }

  const planned = exit.planned.value;
  // `record` and `ProcessingAgreement` wrote the days.
  const day = (text: string) => Effect.map(Effect.orDie(decodeDay(text)), DateText.numeric);
  const deleted = School.now(undefined, deletedAt.getTime());
  const after = (days: number) => DateText.numeric(CivilTime.addDays(deleted.date, days));

  const archive =
    exit.exportedAt === null
      ? []
      : [
          "",
          `Vorher herausgegeben: Archiv vom ${DateText.numeric(School.today(undefined, exit.exportedAt.getTime()))}, Prüfsumme (SHA-256) ${exit.exportSha256 ?? ""}`,
        ];

  const besides = [
    ...(handedOver ? ["den Aufzeichnungen über die Herausgabe"] : []),
    ...(instructed
      ? ["den Nachweisen über Löschungen einzelner Konten auf Weisung der Schule"]
      : []),
  ];

  // "diesem Nachweis", "… und …" or "…, … und …".
  const exceptions = ["diesem Nachweis", ...besides]
    .map((each, index, all) =>
      index === 0 ? each : `${index === all.length - 1 ? " und" : ","} ${each}`,
    )
    .join("");

  return Option.some(
    [
      "Urbs UG (haftungsbeschränkt), Stellinger Chaussee 19, 22529 Hamburg",
      "",
      `An: ${exit.schoolName ?? "<Name der Schule>"}, <Anschrift der Schule>`,
      "<Ort>, den <Datum des Schreibens>",
      "",
      "Löschbestätigung nach Ziffer 9 des Vertrags zur Auftragsverarbeitung",
      "",
      `Vertrag zur Auftragsverarbeitung: unterzeichnet am ${yield* day(avvSignedOn)}`,
      `Weisung der Schule vom ${yield* day(exit.instructedOn)}: ${exit.choice === "return" ? "Herausgabe der Schuldaten und Löschung" : "Löschung"}`,
      `Löschtag laut Weisung: ${yield* day(exit.endsOn)}`,
      `Gelöscht am ${DateText.numeric(deleted.date)} um ${DateText.time(deleted.time)} Uhr`,
      ...archive,
      "",
      "Wir haben alle Daten gelöscht, die wir im Auftrag der Schule verarbeitet haben, mit den unten genannten Ausnahmen. Bei Beginn der Löschung waren das:",
      `- ${counted(planned.accounts, "Konto", "Konten")} ohne weitere Schule, mit Anmeldedaten, Schlüsseln, Geräten und Notizbüchern`,
      `- bei ${counted(planned.keptAccounts, "Konto", "Konten")}, ${agreeing(planned.keptAccounts, "das", "die")} an einer anderen Schule ${agreeing(planned.keptAccounts, "bleibt", "bleiben")}: Zugang, Mitgliedschaften und Notizbuch an dieser Schule`,
      `- ${counted(planned.notebooks, "Notizbuch", "Notizbücher")} mit ${counted(planned.notebookRows, "Datensatz", "Datensätzen")}, darunter die Ende-zu-Ende-verschlüsselten Einträge und ihre Schlüssel`,
      `- ${counted(planned.schoolRows, "Datensatz", "Datensätze")} der Schuldaten, in ${counted(planned.courses, "Kurs", "Kursen")}`,
      `- ${counted(planned.codes, "Zugangscode", "Zugangscodes")} samt Reservierungen`,
      `- ${counted(planned.reads, "gespeicherter Abruf", "gespeicherte Abrufe")} aus WebUntis, ${counted(planned.importRuns, "Importlauf", "Importläufe")} und die Aufzeichnungen über ${counted(planned.corpusExports, "Export", "Exporte")} des Imports`,
      "- der Eintrag zum Vertrag zur Auftragsverarbeitung",
      `Außerdem haben wir in mindestens ${counted(planned.commands, "Protokolleintrag", "Protokolleinträgen")} von Konten, die an einer anderen Schule bleiben, die lesbaren Angaben geleert, etwa die Kurswahl.`,
      "",
      `Danach haben wir geprüft, dass keine Tabelle und kein Datenbereich die Schule noch nennt, außer ${exceptions}, und dass kein Protokolleintrag noch lesbare Angaben zu ihren Bereichen enthält.`,
      "",
      "Was danach noch besteht, und bis wann:",
      `- technische Abläufe (Traces), bis ${after(lasting.traces)}`,
      `- Protokolle mit Kennungen und Zahlen, ohne Inhalte, bis ${after(lasting.logs)}; Auszüge daraus länger nur, falls sie zur Aufklärung eines Sicherheitsvorfalls nötig sind, und dann bis zu dessen Abschluss`,
      `- Protokolleinträge von Konten, die an einer anderen Schule bleiben, mit Kennungen, Größen und Prüfsummen, ohne lesbare Angaben, bis spätestens ${after(Compaction.commandDays)}`,
      `- Datensicherungen, bis ${after(lasting.backups)}. Spielen wir bis dahin eine Sicherung zurück, löschen wir diese Daten erneut.`,
      `- Verschlüsselte Fotos löschen wir spätestens ${String(lasting.photos)} Tage nach der Löschung der Konten.`,
      ...(listed
        ? [
            "- in einer verschlüsselten Liste außerhalb der Datenbank bis zu 35 Tage die zufälligen Kennungen der betroffenen Konten mit Art und Zeitpunkt der Löschung und die Kennung der Schule mit dem Tag ihres Auftragsverarbeitungsvertrags, damit die Löschung auch nach dem Einspielen einer Datensicherung bestehen bleibt",
          ]
        : []),
      "- nicht umkehrbare Prüfwerte beendeter Sitzungen mit Grund und Zeitpunkt, ohne Kennung von Konto oder Schule, bis zu 13 Monate, damit Geräte, die sich später melden, ihre Kopie löschen",
      "- Protokolle unseres E-Mail-Dienstleisters über frühere E-Mails an Konten, nach dessen Aufbewahrungsfrist",
      "- Kopien auf den Geräten der Schülerinnen und Schüler; Geräte, die bei der Löschung noch angemeldet sind oder deren Sitzungen wir in den 90 Tagen davor gezielt für das einzelne Konto beendet haben, entfernen sie, wenn sie sich innerhalb von 13 Monaten wieder verbinden. Vorher zeigt die App einen letzten Hinweis, mit dem die Schülerinnen und Schüler ihre Einträge sichern können; sobald sie ihn bestätigen, löscht die App die Kopie. Auf öffentlichen Computern, auf einzeln entfernten Geräten und auf Geräten, auf denen das Studienbuch nie geöffnet war, entfällt der Hinweis. Die übrigen Kopien sind nicht in unserem Besitz.",
      `- ${handedOver ? "dieser Nachweis und die Aufzeichnungen über die Herausgabe (Zeitpunkt, Prüfsumme, Weisung)" : "dieser Nachweis, mit Daten und Zahlen"}, ohne Daten über Schülerinnen und Schüler, bis 31.12.${keptThrough(deletedAt)}`,
      ...(instructed
        ? [
            "- die Nachweise über Löschungen einzelner Konten auf Weisung der Schule (Aktenzeichen der Weisung, Zeitpunkt), ohne Kennung des Kontos, jeweils bis zum Ende des sechsten Jahres nach der Löschung",
          ]
        : []),
      "",
      "Hauke Schnau, Geschäftsführer",
    ].join("\n"),
  );
});
