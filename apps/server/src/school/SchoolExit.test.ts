import * as NodeServices from "@effect/platform-node/NodeServices";
import * as PgClient from "@effect/sql-pg/PgClient";
import { WebUntisClient } from "@schnau/webuntis-api";
import { describe, expect, it, layer } from "@effect/vitest";
import {
  Notebook,
  CivilTime,
  Course,
  Enrollment,
  School,
  SchoolEnd,
  Studienbuch,
  Term,
} from "@stu/core";
import { CryptoSuite } from "@stu/e2ee";
import { Command as SyncCommand } from "@stu/sync";
import { Listener, Ports, Pull, Push, SyncServer } from "@stu/sync/server";
import { MemoryBucket, Postgres18 } from "@stu/sync/testing";
import * as Command from "effect/cli/Command";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import * as Stream from "effect/Stream";
import * as TestConsole from "effect/testing/TestConsole";
import { Deletion } from "../account/Deletion.ts";
import { Sessions } from "../auth/Sessions.ts";
import { DemoSchool } from "../demo/DemoSchool.ts";
import { TinySchool } from "../import/evaluation/TinySchool.ts";
import { Export } from "../import/corpus/Export.ts";
import { ImportRun } from "../import/ImportRun.ts";
import { ImportTesting } from "../import/ImportTesting.ts";
import { Lease } from "../import/Lease.ts";
import { RetentionSweep } from "../import/RetentionSweep.ts";
import { DatabaseTesting } from "../infra/database/DatabaseTesting.ts";
import { Gitea } from "../infra/gitea/Gitea.ts";
import { RecordedWebUntis } from "../infra/webuntis/RecordedWebUntis.ts";
import { Sync } from "../sync/Sync.ts";
import { Access } from "./Access.ts";
import { AccessCodes } from "./AccessCodes.ts";
import { ProcessingAgreement } from "./ProcessingAgreement.ts";
import { SchoolCommand } from "./SchoolCommand.ts";
import { SchoolExit } from "./SchoolExit.ts";
import { SchoolExitTesting } from "./SchoolExitTesting.ts";
import { SchoolTesting } from "./SchoolTesting.ts";
import { Schools } from "./Schools.ts";

const cli = (args: ReadonlyArray<string>) =>
  Command.runWith(Command.make("console").pipe(Command.withSubcommands([SchoolCommand.command])), {
    version: "test",
  })(["school", ...args]);

/** The tag `args` fail with, or `ok`. */
const outcome = (...args: ReadonlyArray<string>) =>
  cli(args).pipe(
    Effect.as("ok"),
    Effect.catch((error) => Effect.succeed(error._tag)),
  );

/** What `args` print last, or the tag they fail with. */
const printed = (...args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const before = (yield* TestConsole.logLines).length;

    const failed = yield* cli(args).pipe(
      Effect.as(undefined),
      Effect.catch((error) => Effect.succeed(error._tag)),
    );

    const lines = (yield* TestConsole.logLines).slice(before);

    // The log's lines go to the console too, before the command's own last one.
    return failed ?? lines.findLast(Predicate.isString);
  });

const record = (school: string, ...more: ReadonlyArray<string>) =>
  outcome("exit", "record", "--school", school, "--by", "hauke", ...more);

const publish = (id: string) =>
  Schools.publish(
    {
      id: School.Id.make(id),
      school: { name: id, timeZone: "Europe/Berlin" },
      schoolYears: {},
      terms: {},
      subjects: {},
      classes: {},
      courses: {},
      offerings: {},
      teachers: {},
      rooms: {},
      closures: {},
      weekLabels: {},
      lessons: {},
      exams: {},
    },
    SchoolTesting.replacing,
  );

const decodeDay = Schema.decodeEffect(CivilTime.PlainDate);

type Pulled = Effect.Success<ReturnType<typeof SchoolTesting.pullOnce>>;

const cursorsOf = (pulled: Pulled) =>
  pulled.patches.map(({ space, to }) => ({ space, version: to }));

const decodeEnd = Schema.decodeUnknownOption(Schema.Struct({ endsOn: Schema.String }));

/** The pull's `SchoolEnd` ops, as `<space> <id> <day or Deleted>`. */
const endsIn = (pulled: Pulled) =>
  pulled.patches.flatMap(({ space, ops }) =>
    ops.flatMap(({ tbl, id, row }) =>
      tbl === SchoolEnd.Row.name
        ? [
            `${space} ${id} ${
              row._tag === "Readable"
                ? Option.match(decodeEnd(row.data), {
                    onNone: () => "?",
                    onSome: ({ endsOn }) => endsOn,
                  })
                : row._tag
            }`,
          ]
        : [],
    ),
  );

/** How many live `SchoolEnd` rows the school's space holds. */
const liveEnds = (school: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly live: number }>`
      select count(*)::int as live from sync_row
      where space_id = ${school} and tbl = ${SchoolEnd.Row.name} and data is not null
    `,
  ).pipe(Effect.map(([row]) => row?.live));

const deletingSince = (school: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`update school_exit set deleting_since = now() where school_id = ${school}`,
  );

describe.skipIf(Postgres18.socket === null)("SchoolExit on PostgreSQL 18", () => {
  layer(Pull.layer(Studienbuch.schema.contract).pipe(Layer.provideMerge(SchoolTesting.database)))(
    (it) => {
      it.effect(
        "records an exit, moves it, and cancels it, and a member's phone holds the day until the cancel",
        () =>
          Effect.gen(function* () {
            const school = "am-see-exit";
            yield* publish(school);
            yield* ProcessingAgreement.set(
              School.Id.make(school),
              Option.some(yield* decodeDay("2027-01-15")),
              "hauke",
            );
            yield* SchoolTesting.account("lena-exit");
            yield* Access.admit("lena-exit", School.Id.make(school), Option.none());
            const before = yield* SchoolTesting.pullOnce("lena-exit", []);

            const recorded = yield* record(
              school,
              "--choice",
              "return",
              "--instructed-on",
              "2027-06-15",
              "--ends-on",
              "2027-07-31",
            );

            const shown = yield* printed("exit", "show", "--school", school);
            const first = yield* SchoolTesting.pullOnce("lena-exit", cursorsOf(before));

            // The school asks for a later day and changes its mind about the return.
            const moved = yield* record(
              school,
              "--choice",
              "delete",
              "--instructed-on",
              "2027-06-15",
              "--ends-on",
              "2027-08-31",
            );

            const second = yield* SchoolTesting.pullOnce("lena-exit", cursorsOf(first));
            const movedTo = yield* SchoolExit.recordOf(School.Id.make(school));
            const cancelled = yield* printed("exit", "cancel", "--school", school, "--by", "hauke");
            const third = yield* SchoolTesting.pullOnce("lena-exit", cursorsOf(second));

            expect({
              before: endsIn(before),
              recorded,
              shown,
              first: endsIn(first),
              moved,
              second: endsIn(second),
              movedTo: Option.map(movedTo, ({ choice, endsOn }) => ({ choice, endsOn })),
              cancelled,
              third: endsIn(third),
              after: yield* printed("exit", "show", "--school", school),
              fresh: endsIn(yield* SchoolTesting.pullOnce("lena-exit", [])),
            }).toEqual({
              before: [],
              recorded: "ok",
              shown: [
                `${school}: exit recorded by hauke at 1970-01-01T00:00:00.000Z`,
                "  choice: return",
                "  instructed on: 2027-06-15",
                "  ends on: 2027-07-31",
                "  AVV signed on: 2027-01-15",
                "  exported: no archive yet",
                "  account data handed over: never",
                "  deleting since: not started",
              ].join("\n"),
              first: [`${school} ${school} 2027-07-31`],
              moved: "ok",
              second: [`${school} ${school} 2027-08-31`],
              movedTo: Option.some({ choice: "delete", endsOn: "2027-08-31" }),
              cancelled: `Cancelled ${school}'s exit. Its codes work again, and its students' devices drop the day at their next sync.`,
              third: [`${school} ${school} Deleted`],
              after: `${school}: no exit on record`,
              fresh: [],
            });
          }),
      );

      it.effect(
        "record refuses the demo school, a day too soon and a deletion that started, which cancel refuses too",
        () =>
          Effect.gen(function* () {
            const school = "am-see-soon";
            yield* publish(school);

            const demo = yield* SchoolExitTesting.record(DemoSchool.id).pipe(
              Effect.as("ok"),
              Effect.catch((error) => Effect.succeed(error._tag)),
            );

            const from = ["--choice", "delete", "--instructed-on", "2027-06-15"];

            expect({
              demo,
              // 29 days after the instruction.
              tooSoon: yield* record(school, ...from, "--ends-on", "2027-07-14"),
              notADay: yield* record(school, ...from, "--ends-on", "2027-02-30"),
              beforeInstruction: yield* record(
                school,
                ...from,
                "--ends-on",
                "2027-06-14",
                "--earlier",
              ),
              nothingRecorded: yield* SchoolExit.recordOf(School.Id.make(school)),
              // 30 days after, and earlier on the school's request.
              thirtyDays: yield* record(school, ...from, "--ends-on", "2027-07-15"),
              earlier: yield* record(school, ...from, "--ends-on", "2027-06-20", "--earlier"),
            }).toEqual({
              demo: "SchoolExit.InventedSchool",
              tooSoon: "SchoolExit.TooSoon",
              notADay: "SchoolCommand.BadDay",
              beforeInstruction: "SchoolExit.TooSoon",
              nothingRecorded: Option.none(),
              thirtyDays: "ok",
              earlier: "ok",
            });

            yield* deletingSince(school);

            expect({
              again: yield* record(school, ...from, "--ends-on", "2027-08-31"),
              cancel: yield* outcome("exit", "cancel", "--school", school, "--by", "hauke"),
              kept: Option.map(
                yield* SchoolExit.recordOf(School.Id.make(school)),
                (it) => it.endsOn,
              ),
            }).toEqual({
              again: "SchoolExit.Deleting",
              cancel: "SchoolExit.Deleting",
              kept: Option.some("2027-06-20"),
            });
          }),
      );

      it.effect("a wipe refuses a school with an exit on record, and takes one cancelled", () =>
        Effect.gen(function* () {
          const school = "am-see-wipe";
          yield* publish(school);

          yield* record(
            school,
            "--choice",
            "delete",
            "--instructed-on",
            "2027-06-15",
            "--ends-on",
            "2027-07-31",
          );

          const refused = yield* outcome("wipe", "--school", school, "--confirm");
          const kept = yield* liveEnds(school);
          yield* outcome("exit", "cancel", "--school", school, "--by", "hauke");

          expect({
            refused,
            kept,
            wiped: yield* outcome("wipe", "--school", school, "--confirm"),
          }).toEqual({
            refused: "SchoolExit.Recorded",
            // The wipe deleted nothing, also not the exit's own row.
            kept: 1,
            wiped: "ok",
          });
        }),
      );

      it.effect(
        "an export's record stays through the sixth year after its run and a deletion's through the sixth after the deletion, by Germany's calendar, and nothing of an exit still deleting goes",
        () =>
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;

            // An exit row; deletingSince and deletedAt null for a running exit.
            const exit = (school: string, deletingSince: string | null, deletedAt: string | null) =>
              sql`
                insert into school_exit (school_id, choice, instructed_on, ends_on, recorded_by,
                  recorded_at, deleting_since, deleted_at, deleted_by)
                values (${school}, 'delete', '2025-05-01', '2025-06-01', 'hauke',
                  '2025-05-01T10:00:00Z', ${deletingSince}, ${deletedAt},
                  ${deletedAt === null ? null : "hauke"})
              `;

            const handover = (school: string, at: string) =>
              sql`
                insert into account_handover (school_id, at, by, sha256)
                values (${school}, ${at}, 'hauke', 'a hash')
              `;

            // Deleted in 2026, with exports from 2025 and 2026.
            yield* exit("records-deleted", "2026-06-01T09:00:00Z", "2026-06-01T10:00:00Z");
            yield* handover("records-deleted", "2025-05-15T10:00:00Z");
            yield* handover("records-deleted", "2026-05-15T10:00:00Z");
            // Exported and deleted at 00:30 and 00:45 on 1 January 2027 in Germany, still 2026 in UTC.
            yield* exit("records-new-year", "2026-12-31T23:40:00Z", "2026-12-31T23:45:00Z");
            yield* handover("records-new-year", "2026-12-31T23:30:00Z");
            // Cancelled, so no exit row is left.
            yield* handover("records-cancelled", "2026-05-15T10:00:00Z");
            yield* exit("records-running", null, null);
            yield* handover("records-running", "2026-05-15T10:00:00Z");
            yield* exit("records-deleting", "2026-06-01T09:00:00Z", null);
            yield* handover("records-deleting", "2025-05-15T10:00:00Z");

            const left = Effect.map(
              sql<{ readonly line: string }>`
                select 'exit ' || school_id as line from school_exit
                where school_id like 'records-%'
                union all
                select 'handover ' || school_id || ' ' || extract(year from at at time zone 'UTC')
                from account_handover
                where school_id like 'records-%'
                order by line
              `,
              (rows) => rows.map(({ line }) => line),
            );

            // 23:59:59 on 31 December in Germany, then midnight.
            const sweep = (year: number) =>
              Effect.gen(function* () {
                const lastDay = yield* SchoolExit.forgetRecords(
                  DateTime.makeUnsafe(`${year}-12-31T22:59:59Z`),
                );

                const onLastDay = yield* left;

                const nextDay = yield* SchoolExit.forgetRecords(
                  DateTime.makeUnsafe(`${year}-12-31T23:00:00Z`),
                );

                return { lastDay, onLastDay, nextDay, onNextDay: yield* left };
              });

            const kept = [
              "exit records-deleting",
              "exit records-running",
              "handover records-deleting 2025",
            ];

            expect({
              in2031: yield* sweep(2031),
              in2032: yield* sweep(2032),
              in2033: yield* sweep(2033),
              later: yield* SchoolExit.forgetRecords(DateTime.makeUnsafe("2040-01-01T12:00:00Z")),
            }).toEqual({
              in2031: {
                lastDay: { exits: 0, handovers: 0 },
                onLastDay: [
                  "exit records-deleted",
                  "exit records-deleting",
                  "exit records-new-year",
                  "exit records-running",
                  "handover records-cancelled 2026",
                  "handover records-deleted 2025",
                  "handover records-deleted 2026",
                  "handover records-deleting 2025",
                  "handover records-new-year 2026",
                  "handover records-running 2026",
                ],
                nextDay: { exits: 0, handovers: 1 },
                onNextDay: [
                  "exit records-deleted",
                  "exit records-deleting",
                  "exit records-new-year",
                  "exit records-running",
                  "handover records-cancelled 2026",
                  "handover records-deleted 2026",
                  "handover records-deleting 2025",
                  "handover records-new-year 2026",
                  "handover records-running 2026",
                ],
              },
              in2032: {
                lastDay: { exits: 0, handovers: 0 },
                onLastDay: [
                  "exit records-deleted",
                  "exit records-deleting",
                  "exit records-new-year",
                  "exit records-running",
                  "handover records-cancelled 2026",
                  "handover records-deleted 2026",
                  "handover records-deleting 2025",
                  "handover records-new-year 2026",
                  "handover records-running 2026",
                ],
                nextDay: { exits: 1, handovers: 3 },
                onNextDay: [
                  "exit records-deleting",
                  "exit records-new-year",
                  "exit records-running",
                  "handover records-deleting 2025",
                  "handover records-new-year 2026",
                ],
              },
              in2033: {
                lastDay: { exits: 0, handovers: 0 },
                onLastDay: [
                  "exit records-deleting",
                  "exit records-new-year",
                  "exit records-running",
                  "handover records-deleting 2025",
                  "handover records-new-year 2026",
                ],
                nextDay: { exits: 1, handovers: 1 },
                onNextDay: kept,
              },
              later: { exits: 0, handovers: 0 },
            });

            expect(yield* left).toEqual(kept);
          }),
      );
    },
  );
});

/** Runs `effect` at 09:00 in Germany on `day`, on the live clock moved there. */
const on = (day: string) => ImportTesting.at(DateTime.makeUnsafe(`${day}T08:00:00Z`));

/** The fixture's exit: instructed on the invented school's Monday, deleted 30 days later. */
const instructedOn = "2026-11-02";
const endsOn = "2026-12-02";

/** The school's nightly import as beta runs it, over the invented school's recorded reads. */
const imported = (school: School.Id) =>
  ImportRun.run({
    profile: { ...TinySchool.profile, id: school },
    nightly: true,
    maximum: 350,
    source: () =>
      Layer.effect(WebUntisClient)(
        Effect.map(
          RecordedWebUntis.make(TinySchool.corpus.reads, { asOf: ImportTesting.morning }),
          ({ client }) => client,
        ),
      ),
  });

/** The fixture's exit, as the school instructed it. */
const recordExit = Effect.fn("SchoolExitTest.recordExit")(function* (school: School.Id) {
  return yield* SchoolExit.record(school, {
    choice: "delete",
    instructedOn: yield* decodeDay(instructedOn),
    endsOn: yield* decodeDay(endsOn),
    earlier: false,
    by: "hauke",
  });
});

/**
 * A sign-up under way at the school when its exit is recorded: the account with its address not
 * yet confirmed, and the reservation's token. The fixture's exit is taken back and recorded again.
 */
const inFlight = Effect.fn("SchoolExitTest.inFlight")(function* (school: School.Id, id: string) {
  yield* SchoolExit.cancel(school);
  const code = yield* AccessCodes.mint({ school, kind: "student", maxUses: 30 });
  const { token } = yield* AccessCodes.reserve(code.code);
  yield* SchoolTesting.signUp(id, token);
  yield* recordExit(school);

  return token;
});

/**
 * The account's address confirmed after `AccessCodes.admitConfirmed`, as `Auth`'s `prove` does, on
 * a device that carries the reservation `token`, or none.
 */
const confirmed = (id: string, token: Option.Option<string>) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    Effect.tap(
      AccessCodes.admitConfirmed(id, token),
      () => sql`update auth_user set "emailVerified" = true where id = ${id}`,
    ),
  );

/** The id of the homework that Tom's phone sealed. */
const sealed = "00000000-0000-4000-8000-000000000001";

/**
 * A school with its exit recorded, and `other`, which stays. Lena reads only the school, Tom both;
 * his phone's command log holds a Kurswahl at each, one from before the log named spaces, and a
 * sealed write. `withImport` runs the school's import; else it has one course and the import's row.
 */
const leaving = Effect.fn("SchoolExitTest.leaving")(function* (tag: string, withImport: boolean) {
  const sql = yield* SqlClient.SqlClient;
  const school = School.Id.make(`leaving-${tag}`);
  const other = School.Id.make(`staying-${tag}`);

  if (withImport) {
    expect((yield* imported(school).pipe(ImportTesting.at(ImportTesting.morning))).outcome).toBe(
      "Published",
    );
  } else {
    yield* publish(school);
    yield* sql`
      insert into space (id, kind, parent_id, key)
      values (${yield* Schools.courseSpace(school, "c1")}, 'course', ${school}, 'c1')
    `;
    // The import's row, as a live test's pause leaves it.
    yield* Lease.pause(school, "fixture");
    yield* Lease.resume(school, "fixture");
  }

  yield* publish(other);
  yield* ProcessingAgreement.set(school, Option.some(yield* decodeDay("2026-10-01")), "hauke");

  const lena = `lena-${tag}`;
  const tom = `tom-${tag}`;
  yield* SchoolTesting.account(lena);
  yield* SchoolTesting.account(tom);
  yield* Access.admit(lena, school, Option.none());
  const { notebook } = yield* Access.admit(tom, school, Option.none());
  const kept = Notebook.Id.make(`${tom}-kept`);
  yield* SchoolTesting.alsoAt(tom, other, kept);

  const [course] = yield* sql<{ readonly space: string; readonly id: string }>`
    select id as space, key as id from space
    where parent_id = ${school} and kind = 'course' order by id limit 1
  `;

  const courseSpace = course?.space ?? "";
  const courseId = Course.Id.make(course?.id ?? "");

  yield* sql`
    insert into space_member (space_id, account_id, role, granted_by)
    values (${courseSpace}, ${tom}, 'reader', ${notebook})
  `;

  const session = { id: `${lena}-session`, token: `${lena}-token` };

  yield* sql`
    insert into auth_session (id, "expiresAt", token, "userId")
    values (${session.id}, now() + interval '30 days', ${session.token}, ${lena})
  `;

  const code = yield* AccessCodes.mint({ school, kind: "student", maxUses: 30 });
  yield* AccessCodes.reserve(code.code);

  const client = `${tom}-phone`;
  yield* sql`insert into sync_client (id, account_id, last_mutation_id) values (${client}, ${tom}, 4)`;

  const logged = (
    mutationId: number,
    kind: "Mutate" | "Seal",
    detail: Statement.Fragment,
    spaces: ReadonlyArray<string> | null,
  ) => sql`
    insert into command_log
      (client_id, mutation_id, account_id, kind, name, version, detail, space_ids, sha256,
        applied, at, processed_at)
    values (
      ${client}, ${mutationId}, ${tom}, ${kind}, ${kind === "Mutate" ? "enrollment.set" : null},
      ${kind === "Mutate" ? 1 : null}::int, ${detail}, ${spaces}::text[], ${`sha-${mutationId}`},
      true, now(), now()
    )
  `;

  const kurswahl = (at: string) =>
    sql`jsonb_build_object('args', jsonb_build_object('notebook', ${at}::text, 'courseIds', jsonb_build_array(${courseId}::text)))`;

  yield* logged(1, "Mutate", kurswahl(notebook), [notebook]);
  yield* logged(2, "Mutate", kurswahl(kept), [kept]);
  yield* logged(3, "Mutate", kurswahl(notebook), null);

  yield* logged(
    4,
    "Seal",
    sql`jsonb_build_object('writes', jsonb_build_array(jsonb_build_object('space', ${notebook}::text, 'id', ${sealed}::text, 'bytes', 10, 'sha256', 'c0ffee')), 'keys', jsonb_build_array())`,
    null,
  );

  yield* recordExit(school);

  return {
    school,
    other,
    lena,
    tom,
    notebook,
    kept,
    course: courseId,
    courseSpace,
    session,
    client,
  };
});

type Leaving = Effect.Success<ReturnType<typeof leaving>>;

const remove = (school: string, ...more: ReadonlyArray<string>) =>
  outcome("exit", "delete", "--school", school, "--by", "hauke", ...more);

/**
 * Where rows still name the school, by table: every table with a `school_id` column but
 * `school_exit`, `account_handover` and `instructed_deletion`, which outlive it, and spaces by id or
 * parent. `read` names the tables it read.
 */
const naming = (school: string) =>
  Effect.gen(function* () {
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

    const [spaces] = yield* sql<{ readonly count: number }>`
      select count(*)::int as count from space where id = ${school} or parent_id = ${school}
    `;

    return {
      read: tables.map(({ name }) => name),
      left: Object.fromEntries(
        [...counted, ["space", spaces?.count ?? 0] as const].filter(([, count]) => count > 0),
      ),
    };
  });

/** Tom's phone's command log: each entry's detail, by mutation id. */
const commandsOf = (client: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly mutationId: number; readonly detail: unknown }>`
      select mutation_id::int as "mutationId", detail from command_log
      where client_id = ${client}
      order by mutation_id
    `,
  );

const accountExists = (account: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`select 1 from auth_user where id = ${account}`,
  ).pipe(Effect.map((rows) => rows.length > 0));

/** What a deletion leaves of the fixture, which must be the same however it got there. */
const after = (fixture: Leaving) =>
  Effect.gen(function* () {
    const exit = yield* SchoolExit.recordOf(fixture.school);

    return {
      lena: yield* accountExists(fixture.lena),
      tom: yield* SchoolTesting.memberships(fixture.tom),
      named: (yield* naming(fixture.school)).left,
      deleted: Option.map(exit, (it) => it.deletedAt !== null && it.deletedBy === "hauke"),
    };
  });

const afterExpected = (fixture: Leaving) => ({
  lena: false,
  tom: [`notebook ${fixture.kept} owner`, `school ${fixture.other} reader`],
  named: {},
  deleted: Option.some(true),
});

/** A trigger that fails `on`'s statements for rows `when` matches, for as long as `effect` runs. */
const crashing =
  (on: string, when: string) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.flatMap(SqlClient.SqlClient, (sql) =>
      Effect.acquireUseRelease(
        Effect.orDie(
          Effect.andThen(
            sql.unsafe(`
              create function exit_crash() returns trigger language plpgsql
              as $$ begin raise exception 'the process died'; end $$
            `),
            sql.unsafe(
              `create trigger exit_crash before ${on} for each row when (${when}) execute function exit_crash()`,
            ),
          ),
        ),
        () => effect,
        () => Effect.orDie(sql`drop function exit_crash() cascade`),
      ),
    );

/** The sync engine as the server runs it, with pushes and pulls, and no session resolves. */
const engine = SyncServer.layer(Studienbuch.schema).pipe(
  Layer.provideMerge(Listener.layer(PgClient.PgClient, (notification) => notification.payload)),
  Layer.provideMerge(
    Layer.mergeAll(
      Layer.succeed(
        Ports.SessionResolver,
        Ports.SessionResolver.of({ resolve: () => Effect.succeedNone, revoked: Stream.never }),
      ),
      Sync.accountKeys,
      Deletion.accounts,
      MemoryBucket.layer,
      Deletion.ended,
    ),
  ),
  Layer.provideMerge(CryptoSuite.layer),
  Layer.provideMerge(DatabaseTesting.prepared),
  Layer.provideMerge(NodeServices.layer),
);

/** A Kurswahl from Tom's phone for `notebook`, as its outbox sends it: each outcome's tag. */
const kurswahl = (fixture: Leaving, mutationId: number) =>
  Effect.flatMap(Push.Service, (service) =>
    service.push(fixture.tom, {
      clientId: fixture.client,
      syncEpoch: null,
      contract: Studienbuch.schema.contract,
      commands: [
        SyncCommand.Mutate.make({
          mutationId,
          name: Enrollment.set.name,
          version: Enrollment.set.version,
          args: {
            notebook: fixture.notebook,
            termId: Term.Id.make("2026-1"),
            gradeLevel: 11,
            courseIds: [fixture.course],
          },
          at: DateTime.makeUnsafe(0),
        }),
      ],
    }),
  ).pipe(Effect.map(({ outcomes }) => outcomes.map((outcome) => outcome._tag)));

/** Command-log entries that keep readable arguments for `notebook`, from any account. */
const keptFor = (notebook: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) =>
      sql`select mutation_id from command_log where detail -> 'args' ->> 'notebook' = ${notebook}`,
  );

/** A repository that no export may reach. */
const nowhere = Layer.succeed(Gitea.Service)(
  Gitea.Service.of({ commit: () => Effect.die("An ended school's export committed") }),
);

// On the live clock from the invented school's morning, which `on` moves to the day: a `TestClock`
// that far ahead hangs the database.
describe.skipIf(Postgres18.socket === null)("SchoolExit's deletion on PostgreSQL 18", () => {
  layer(engine.pipe(Layer.provideMerge(TestConsole.layer), Layer.merge(ImportTesting.clock)), {
    excludeTestServices: true,
  })((it) => {
    it.effect(
      "deletes the school on its day: a one-school account goes, a kept one leaves it, and nothing names it but its record",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const fixture = yield* leaving("day", true);

          const { school, other, tom, notebook, kept, course, courseSpace, session, client } =
            fixture;

          // A hand-over of its account data, and a deletion on its instruction, whose records
          // outlive the school.
          yield* sql`
            insert into account_handover (school_id, at, by, sha256)
            values (${school}, now(), 'hauke', 'a hash')
          `;

          yield* sql`
            insert into instructed_deletion (instruction, school_id, by)
            values ('IGS 2026-11-20 Az. 9', ${school}, 'hauke')
          `;

          const heard = yield* Sessions.listen;
          const ended = yield* heard.pipe(Stream.take(1), Stream.runCollect, Effect.forkChild);

          const dryRun = yield* printed("exit", "delete", "--school", school, "--by", "hauke").pipe(
            on(endsOn),
          );

          const notStarted = Option.map(
            yield* SchoolExit.recordOf(school),
            (it) => it.deletingSince,
          );

          const deleted = yield* remove(school, "--confirm").pipe(on(endsOn));

          const versions = yield* sql<{ readonly space: string; readonly version: number }>`
            select id as space, version::float8 as version from space where id in (${other}, ${kept})
          `;

          // Tom's phone pulls with the cursors it held: the school's at 0, the other's current.
          const pulled = yield* SchoolTesting.pullOnce(tom, [
            ...[school, courseSpace, notebook].map((space) => ({ space, version: 0 })),
            ...versions,
          ]);

          const exit = yield* SchoolExit.recordOf(school);

          expect({
            dryRun,
            notStarted,
            deleted,
            notified: yield* Fiber.join(ended),
            lenasPhone: yield* Deletion.whyEnded(session.token),
            removed: pulled.removed,
            commands: yield* commandsOf(client),
            planned: Option.map(exit, (it) => Option.getOrUndefined(it.planned)),
            handedOver: yield* sql`select by from account_handover where school_id = ${school}`,
            instructed: yield* sql`select by from instructed_deletion where school_id = ${school}`,
          }).toEqual({
            dryRun: "SchoolCommand.NotConfirmed",
            notStarted: Option.some(null),
            deleted: "ok",
            notified: [session.id],
            lenasPhone: Option.some({ ending: "accountDeleted", schoolEnded: true }),
            removed: [courseSpace, notebook, school].toSorted(),
            commands: [
              { mutationId: 1, detail: { argsBytes: expect.any(Number) } },
              {
                mutationId: 2,
                detail: { args: { notebook: kept, courseIds: [course] } },
              },
              { mutationId: 3, detail: { argsBytes: expect.any(Number) } },
              {
                mutationId: 4,
                detail: {
                  writes: [{ space: notebook, id: sealed, bytes: 10, sha256: "c0ffee" }],
                  keys: [],
                },
              },
            ],
            planned: Option.some({
              accounts: 1,
              keptAccounts: 1,
              notebooks: 2,
              notebookRows: 2,
              courses: expect.any(Number),
              schoolRows: expect.any(Number),
              codes: 1,
              reads: expect.any(Number),
              importRuns: 1,
              corpusExports: 0,
              commands: 2,
            }),
            handedOver: [{ by: "hauke" }],
            instructed: [{ by: "hauke" }],
          });

          expect(yield* after(fixture)).toEqual(afterExpected(fixture));
          // Every table that names a school, which a new one joins without a change here.
          expect((yield* naming(school)).read).toEqual([
            "access_code",
            "import_export",
            "import_run",
            "import_school",
            "processing_agreement",
            "retention_sweep",
            "school_access",
            "source_version",
          ]);

          const letter = yield* printed("exit", "show", "--school", school);

          // The school's name, days and counts come from the database; `SchoolExit.letter`'s own
          // test holds the whole text.
          expect(String(letter).split("\n")).toEqual(
            expect.arrayContaining([
              "An: Erfundene Schule, <Anschrift der Schule>",
              "Vertrag zur Auftragsverarbeitung: unterzeichnet am 01.10.2026",
              "Weisung der Schule vom 02.11.2026: Löschung",
              "Löschtag laut Weisung: 02.12.2026",
              "- 1 Konto ohne weitere Schule, mit Anmeldedaten, Schlüsseln, Geräten und Notizbüchern",
              "- bei 1 Konto, das an einer anderen Schule bleibt: Zugang, Mitgliedschaften und Notizbuch an dieser Schule",
              "- 2 Notizbücher mit 2 Datensätzen, darunter die Ende-zu-Ende-verschlüsselten Einträge und ihre Schlüssel",
              "- 1 Zugangscode samt Reservierungen",
              "Außerdem haben wir in mindestens 2 Protokolleinträgen von Konten, die an einer anderen Schule bleiben, die lesbaren Angaben geleert, etwa die Kurswahl.",
              "- technische Abläufe (Traces), bis 10.12.2026",
              "Danach haben wir geprüft, dass keine Tabelle und kein Datenbereich die Schule noch nennt, außer diesem Nachweis, den Aufzeichnungen über die Herausgabe und den Nachweisen über Löschungen einzelner Konten auf Weisung der Schule, und dass kein Protokolleintrag noch lesbare Angaben zu ihren Bereichen enthält.",
              "- dieser Nachweis und die Aufzeichnungen über die Herausgabe (Zeitpunkt, Prüfsumme, Weisung), ohne Daten über Schülerinnen und Schüler, bis 31.12.2032",
              instructedLine,
            ]),
          );
        }).pipe(Effect.scoped),
    );

    it.effect(
      "a sign-up under way when the exit was recorded goes with the school, confirmed after it or not, and the letter counts it",
      () =>
        Effect.gen(function* () {
          const fixture = yield* leaving("in-flight", false);
          const ida = yield* inFlight(fixture.school, "ida-in-flight");
          yield* inFlight(fixture.school, "ben-in-flight");
          yield* inFlight(fixture.school, "eva-in-flight");
          yield* inFlight(fixture.school, "mia-in-flight");

          // Mia signed up at the other school too, and confirms with its code.
          const elsewhere = yield* AccessCodes.mint({
            school: fixture.other,
            kind: "student",
            maxUses: 30,
          });

          const mia = (yield* AccessCodes.reserve(elsewhere.code)).token;
          yield* SchoolTesting.signUp("mia-in-flight", mia);

          // Zoe's passkey took a use before the record, and her admission never came.
          yield* SchoolExit.cancel(fixture.school);

          const passkey = yield* AccessCodes.mint({
            school: fixture.school,
            kind: "student",
            maxUses: 1,
          });

          const zoe = (yield* AccessCodes.reserve(passkey.code)).token;
          yield* AccessCodes.takeUse(zoe);
          yield* SchoolTesting.account("zoe-in-flight");
          yield* AccessCodes.claim(zoe, "zoe-in-flight");
          yield* recordExit(fixture.school);

          // Ida and Ben confirm their addresses after the record, so no school admits them. Ben's
          // device lost its reservation. Eva never confirms.
          const admitted = [
            yield* confirmed("ida-in-flight", Option.some(ida)),
            yield* confirmed("ben-in-flight", Option.none()),
            Option.isSome(yield* confirmed("mia-in-flight", Option.some(mia))),
          ];

          const deleted = yield* remove(fixture.school, "--confirm").pipe(on(endsOn));
          const letter = yield* printed("exit", "show", "--school", fixture.school);
          const exit = yield* SchoolExit.recordOf(fixture.school);

          expect({
            admitted,
            deleted,
            ida: yield* accountExists("ida-in-flight"),
            ben: yield* accountExists("ben-in-flight"),
            eva: yield* accountExists("eva-in-flight"),
            zoe: yield* accountExists("zoe-in-flight"),
            mia: yield* SchoolTesting.memberships("mia-in-flight"),
            accounts: Option.flatMap(exit, (it) =>
              Option.map(it.planned, (counts) => counts.accounts),
            ),
            letter: String(letter)
              .split("\n")
              .filter((line) =>
                ["ohne weitere Schule", "Nachweis"].some((it) => line.includes(it)),
              ),
            after: yield* after(fixture),
          }).toEqual({
            admitted: [Option.none(), Option.none(), true],
            deleted: "ok",
            ida: false,
            ben: false,
            eva: false,
            zoe: false,
            // The other school keeps her, and her sign-up here went with the codes.
            mia: [expect.stringMatching(/^notebook /), `school ${fixture.other} reader`],
            // Lena, Ida, Ben, Eva and Zoe.
            accounts: Option.some(5),
            // No run of the accounts export, so the letter names no record of one.
            letter: [
              "- 5 Konten ohne weitere Schule, mit Anmeldedaten, Schlüsseln, Geräten und Notizbüchern",
              "Danach haben wir geprüft, dass keine Tabelle und kein Datenbereich die Schule noch nennt, außer diesem Nachweis, und dass kein Protokolleintrag noch lesbare Angaben zu ihren Bereichen enthält.",
              "- dieser Nachweis, mit Daten und Zahlen, ohne Daten über Schülerinnen und Schüler, bis 31.12.2032",
            ],
            after: afterExpected(fixture),
          });
        }),
    );

    it.effect(
      "a cancel admits a sign-up confirmed after the record with its reservation and a use of its code, and leaves one confirmed without it, unconfirmed or admitted elsewhere as it was",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const fixture = yield* leaving("cancel-admits", false);
          const ida = yield* inFlight(fixture.school, "ida-cancel-admits");
          yield* inFlight(fixture.school, "ben-cancel-admits");
          yield* inFlight(fixture.school, "eva-cancel-admits");
          const mia = yield* inFlight(fixture.school, "mia-cancel-admits");

          // Ida's device carries her reservation. Ben confirms on a device without it, so even with
          // no exit he would get no school. Eva never confirms. Mia confirms with hers, then the
          // other school admits her.
          const refused = [
            yield* confirmed("ida-cancel-admits", Option.some(ida)),
            yield* confirmed("ben-cancel-admits", Option.none()),
            yield* confirmed("mia-cancel-admits", Option.some(mia)),
          ];

          yield* Access.admit("mia-cancel-admits", fixture.other, Option.none());

          const signUps = (account: string) =>
            Effect.map(
              sql<{ readonly count: number }>`
                select count(*)::int as count from access_sign_up where account_id = ${account}
              `,
              ([row]) => row?.count,
            );

          const cancelled = yield* SchoolExit.cancel(fixture.school);

          expect({
            refused,
            cancelled,
            ida: yield* SchoolTesting.memberships("ida-cancel-admits"),
            idaSignUps: yield* signUps("ida-cancel-admits"),
            ben: yield* SchoolTesting.memberships("ben-cancel-admits"),
            benSignUps: yield* signUps("ben-cancel-admits"),
            eva: yield* SchoolTesting.memberships("eva-cancel-admits"),
            evaSignUps: yield* signUps("eva-cancel-admits"),
            mia: yield* SchoolTesting.memberships("mia-cancel-admits"),
            // Nothing left that could admit her here later.
            marked: yield* sql`select id from access_reservation where pending_account is not null`,
            // The fixture's code, Ida's, Ben's, Eva's and Mia's.
            uses: yield* sql`
              select uses from access_code where school_id = ${fixture.school} order by uses
            `,
          }).toEqual({
            refused: [Option.none(), Option.none(), Option.none()],
            cancelled: true,
            ida: [expect.stringMatching(/^notebook /), `school ${fixture.school} reader`],
            idaSignUps: 0,
            ben: [],
            benSignUps: 1,
            eva: [],
            evaSignUps: 1,
            mia: [expect.stringMatching(/^notebook /), `school ${fixture.other} reader`],
            marked: [],
            uses: [{ uses: 0 }, { uses: 0 }, { uses: 0 }, { uses: 0 }, { uses: 1 }],
          });
        }),
    );

    it.effect(
      "nothing brings an ended school's import back: its next run, a pause, an export or a sweep",
      () =>
        Effect.gen(function* () {
          const { school } = yield* leaving("import", true);
          yield* remove(school, "--confirm").pipe(on(endsOn));

          const run = yield* imported(school).pipe(on("2026-12-03"));
          yield* Lease.pause(school, "live-test");

          const exported = yield* Export.run({
            profile: { ...TinySchool.profile, id: school },
            until: DateTime.makeUnsafe("2026-12-03T08:00:00Z"),
          }).pipe(Effect.provide(nowhere), Effect.exit);

          yield* RetentionSweep.sweepDue.pipe(on("2026-12-03"));

          expect({
            run: run.outcome,
            exported: DatabaseTesting.settled(exported),
            named: (yield* naming(school)).left,
          }).toEqual({ run: "Paused", exported: "Export.Ended", named: {} });
        }),
    );

    it.effect(
      "refuses before the day, without the archive the school chose, and without --confirm, and finishes once, with the photos' time from the day",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const { school, other, tom, notebook } = yield* leaving("refusals", false);

          yield* sql`
            insert into blob (hash, account_id, bytes)
            values ('refusals-photo', ${tom}, 65564)
          `;

          yield* sql`
            insert into sync_row (space_id, tbl, id, version, envelope, ct)
            values (${notebook}, '', 'with-photo', 1, '{"blobs":["refusals-photo"]}', '\\x00')
          `;

          const returning = [
            "exit",
            "record",
            "--school",
            school,
            "--by",
            "hauke",
            "--choice",
            "return",
            "--instructed-on",
            instructedOn,
            "--ends-on",
            endsOn,
          ];

          expect({
            notRecorded: yield* remove(other, "--confirm").pipe(on(endsOn)),
            dayBefore: yield* remove(school, "--confirm").pipe(on("2026-12-01")),
            returning: yield* outcome(...returning),
            notExported: yield* remove(school, "--confirm").pipe(on(endsOn)),
            untouched: Option.map(yield* SchoolExit.recordOf(school), (it) => it.deletingSince),
          }).toEqual({
            notRecorded: "SchoolExit.NotRecorded",
            dayBefore: "SchoolExit.BeforeTheDay",
            returning: "ok",
            notExported: "SchoolExit.NotExported",
            untouched: Option.some(null),
          });

          yield* sql`
            update school_exit set exported_at = now(), export_sha256 = 'c0ffee'
            where school_id = ${school}
          `;

          expect({
            // Later than its day, as when a restore brought the school back.
            deleted: yield* remove(school, "--confirm").pipe(on("2026-12-05")),
            photo: yield* sql`
              select account_id as account, (unreferenced_since at time zone 'utc')::text as since
              from blob
              where hash = 'refusals-photo'
            `,
            again: yield* printed("exit", "delete", "--school", school, "--by", "hauke").pipe(
              on(endsOn),
            ),
            record: yield* outcome(...returning),
            cancel: yield* outcome("exit", "cancel", "--school", school, "--by", "hauke"),
          }).toEqual({
            deleted: "ok",
            photo: [{ account: null, since: `${endsOn} 00:00:00` }],
            again: expect.stringMatching(/^leaving-refusals was deleted at /u),
            record: "Schools.UnknownSchool",
            cancel: "Schools.UnknownSchool",
          });
        }),
    );

    // Each crash leaves its step half done, and the run after it finishes the job.
    it.effect.each([
      {
        tag: "crash-1",
        step: "step 1, as it pauses the import",
        statement: "update on import_school",
        when: "new.paused_by = 'exit'",
      },
      {
        tag: "crash-2",
        step: "step 2, deleting Lena",
        statement: "delete on auth_user",
        when: "old.id = 'lena-crash-2'",
      },
      {
        tag: "crash-3",
        step: "step 2, as Tom leaves",
        statement: "delete on school_access",
        when: "old.account_id = 'tom-crash-3'",
      },
      {
        tag: "crash-4",
        step: "step 3",
        statement: "update on school_exit",
        when: "new.deleted_at is not null",
      },
    ])("a crash in $step leaves a run that converges", ({ tag, statement, when }) =>
      Effect.gen(function* () {
        const fixture = yield* leaving(tag, false);

        const crashed = yield* cli([
          "exit",
          "delete",
          "--school",
          fixture.school,
          "--by",
          "hauke",
          "--confirm",
        ]).pipe(on(endsOn), crashing(statement, when), Effect.exit);

        const started = Option.map(
          yield* SchoolExit.recordOf(fixture.school),
          (it) => it.deletingSince !== null && it.deletedAt === null,
        );

        expect({ crashed: Exit.isFailure(crashed), started }).toEqual({
          crashed: true,
          started: Option.some(true),
        });

        expect(yield* remove(fixture.school, "--confirm").pipe(on(endsOn))).toBe("ok");
        expect(yield* after(fixture)).toEqual(afterExpected(fixture));
      }),
    );

    // `sign-up-locks.md`: each path takes its account before the other's spaces, so whichever
    // holds Tom's lock first finishes and the other finds him gone or kept.
    it.effect.each([
      { first: "the deletion", tag: "locks-1" },
      { first: "Konto löschen", tag: "locks-2" },
    ])(
      'the deletion and "Konto löschen" of a kept account, $first first, both finish',
      ({ first, tag }) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const fixture = yield* leaving(tag, false);

          const deletion = remove(fixture.school, "--confirm").pipe(on(endsOn));

          const kontoLöschen = Deletion.run(fixture.tom, { listed: true }).pipe(
            Effect.provide(Deletion.ended),
            Effect.as("ok"),
          );

          const [one, other] = yield* DatabaseTesting.behind(
            sql`select 1 from space where id = ${fixture.notebook} for update`,
            first === "the deletion" ? deletion : kontoLöschen,
            first === "the deletion" ? kontoLöschen : deletion,
          );

          expect({
            one: DatabaseTesting.settled(one),
            other: DatabaseTesting.settled(other),
            tom: yield* accountExists(fixture.tom),
            named: (yield* naming(fixture.school)).left,
          }).toEqual({ one: "ok", other: "ok", tom: false, named: {} });
        }),
    );

    // `sign-up-locks.md`: a confirmation holds the school shared, then the account, then its
    // reservations; the deletion holds the school alone in step 1 and the account in step 2. So
    // whichever comes first finishes, and the account is gone either way.
    it.effect.each([
      { first: "the deletion", tag: "in-flight-locks-1" },
      { first: "the confirmation", tag: "in-flight-locks-2" },
    ])(
      "the deletion and the confirmation of a sign-up under way, $first first, both finish",
      ({ first, tag }) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const fixture = yield* leaving(tag, false);
          const ida = `ida-${tag}`;
          const token = yield* inFlight(fixture.school, ida);
          const deletion = remove(fixture.school, "--confirm").pipe(on(endsOn));

          const confirmation = Effect.map(
            AccessCodes.admitConfirmed(ida, Option.some(token)),
            Option.isSome,
          );

          const reservation = sql`
            select 1 from access_reservation
            where id in (select reservation_id from access_sign_up where account_id = ${ida})
            for update
          `;

          const [deleted, admitted] =
            first === "the deletion"
              ? yield* DatabaseTesting.behind(reservation, deletion, confirmation)
              : yield* Effect.map(
                  DatabaseTesting.behind(reservation, confirmation, deletion),
                  ([confirmed, removed]) => [removed, confirmed] as const,
                );

          expect({
            deleted: DatabaseTesting.settled(deleted),
            admitted: DatabaseTesting.settled(admitted),
            ida: yield* accountExists(ida),
            named: (yield* naming(fixture.school)).left,
          }).toEqual({ deleted: "ok", admitted: false, ida: false, named: {} });
        }),
    );

    it.effect(
      "a kept account's queued Kurswahl, sent after it left and after the deletion, keeps no arguments, and the deletion finishes",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const fixture = yield* leaving("outbox", false);

          // Step 3 waits behind the school's codes, after Tom left the school in step 2.
          const { release } = yield* DatabaseTesting.holding(
            sql`select 1 from access_code where school_id = ${fixture.school} for update`,
          );

          const deletion = yield* Effect.forkChild(
            remove(fixture.school, "--confirm").pipe(on(endsOn)),
          );

          yield* DatabaseTesting.waiting(1);
          // Tom's phone was offline through the day, and its outbox still holds a Kurswahl.
          const between = yield* kurswahl(fixture, 5);
          yield* release;
          const deleted = yield* Fiber.join(deletion);

          expect({
            between,
            deleted,
            after: yield* kurswahl(fixture, 6),
            kept: yield* keptFor(fixture.notebook),
          }).toEqual({ between: ["Rejected"], deleted: "ok", after: ["Rejected"], kept: [] });
        }),
    );

    it.effect("a sweep that waited for the deletion records nothing that names the school", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const fixture = yield* leaving("sweep", false);

        // The deletion waits in step 3 holding the school, the sweep for the school.
        const [deletion, sweep] = yield* DatabaseTesting.behind(
          sql`select 1 from access_code where school_id = ${fixture.school} for update`,
          remove(fixture.school, "--confirm").pipe(on(endsOn)),
          RetentionSweep.sweepDue.pipe(on(endsOn), Effect.as("ok")),
        );

        expect({
          deletion: DatabaseTesting.settled(deletion),
          sweep: DatabaseTesting.settled(sweep),
          named: (yield* naming(fixture.school)).left,
        }).toEqual({ deletion: "ok", sweep: "ok", named: {} });
      }),
    );
  });
});

/** An instant as the database hands it back. */
const instant = (iso: string) => DateTime.toDateUtc(DateTime.makeUnsafe(iso));

/** An exit whose deletion has finished, with `each` in every count. */
const finished = (each: number, more: Partial<SchoolExit.Exit>): SchoolExit.Exit => ({
  schoolName: "IGS Lilienthal",
  choice: "delete",
  avvSignedOn: "2026-09-01",
  instructedOn: "2026-12-10",
  endsOn: "2026-12-11",
  recordedBy: "hauke",
  recordedAt: instant("2026-12-10T09:00:00Z"),
  exportedAt: null,
  exportSha256: null,
  deletingSince: instant("2026-12-12T02:14:56Z"),
  planned: Option.some({
    accounts: each,
    keptAccounts: each,
    notebooks: each,
    notebookRows: each,
    courses: each,
    schoolRows: each,
    codes: each,
    reads: each,
    importRuns: each,
    corpusExports: each,
    commands: each,
  }),
  deletedAt: instant("2026-12-12T02:14:56.105Z"),
  deletedBy: "hauke",
  ...more,
});

/** A school without records of an accounts hand-over or of deletions on its instruction, and no list. */
const none = { handedOver: false, instructed: false, listed: false };

/** The line legal approved on 12.12. for a school that instructed deletions of single accounts. */
const instructedLine =
  "- die Nachweise über Löschungen einzelner Konten auf Weisung der Schule (Aktenzeichen der Weisung, Zeitpunkt), ohne Kennung des Kontos, jeweils bis zum Ende des sechsten Jahres nach der Löschung";

/** The line legal approved on 25.12. for the list of deletions, once it runs. */
const listedLine =
  "- in einer verschlüsselten Liste außerhalb der Datenbank bis zu 35 Tage die zufälligen Kennungen der betroffenen Konten mit Art und Zeitpunkt der Löschung und die Kennung der Schule mit dem Tag ihres Auftragsverarbeitungsvertrags, damit die Löschung auch nach dem Einspielen einer Datensicherung bestehen bleibt";

// The Urbs legal thread's text of 12.12., filled in; only the counts' forms differ between them.
describe("SchoolExit.letter", () => {
  it.effect(
    "names the records of deletions on the school's instruction without an accounts hand-over",
    () =>
      Effect.gen(function* () {
        const lines = Option.map(
          yield* SchoolExit.letter(finished(1, {}), { ...none, instructed: true }),
          (text) =>
            text
              .split("\n")
              .filter(
                (line) => line.includes("Weisung der Schule,") || line.includes("einzelner Konten"),
              ),
        );

        expect(lines).toEqual(
          Option.some([
            "Danach haben wir geprüft, dass keine Tabelle und kein Datenbereich die Schule noch nennt, außer diesem Nachweis und den Nachweisen über Löschungen einzelner Konten auf Weisung der Schule, und dass kein Protokolleintrag noch lesbare Angaben zu ihren Bereichen enthält.",
            instructedLine,
          ]),
        );
      }),
  );

  it.effect("is legal's letter, for a deletion only and every count's form for more than one", () =>
    Effect.gen(function* () {
      expect(yield* SchoolExit.letter(finished(2, {}), none)).toEqual(
        Option.some(
          [
            "Urbs UG (haftungsbeschränkt), Stellinger Chaussee 19, 22529 Hamburg",
            "",
            "An: IGS Lilienthal, <Anschrift der Schule>",
            "<Ort>, den <Datum des Schreibens>",
            "",
            "Löschbestätigung nach Ziffer 9 des Vertrags zur Auftragsverarbeitung",
            "",
            "Vertrag zur Auftragsverarbeitung: unterzeichnet am 01.09.2026",
            "Weisung der Schule vom 10.12.2026: Löschung",
            "Löschtag laut Weisung: 11.12.2026",
            "Gelöscht am 12.12.2026 um 3:14 Uhr",
            "",
            "Wir haben alle Daten gelöscht, die wir im Auftrag der Schule verarbeitet haben, mit den unten genannten Ausnahmen. Bei Beginn der Löschung waren das:",
            "- 2 Konten ohne weitere Schule, mit Anmeldedaten, Schlüsseln, Geräten und Notizbüchern",
            "- bei 2 Konten, die an einer anderen Schule bleiben: Zugang, Mitgliedschaften und Notizbuch an dieser Schule",
            "- 2 Notizbücher mit 2 Datensätzen, darunter die Ende-zu-Ende-verschlüsselten Einträge und ihre Schlüssel",
            "- 2 Datensätze der Schuldaten, in 2 Kursen",
            "- 2 Zugangscodes samt Reservierungen",
            "- 2 gespeicherte Abrufe aus WebUntis, 2 Importläufe und die Aufzeichnungen über 2 Exporte des Imports",
            "- der Eintrag zum Vertrag zur Auftragsverarbeitung",
            "Außerdem haben wir in mindestens 2 Protokolleinträgen von Konten, die an einer anderen Schule bleiben, die lesbaren Angaben geleert, etwa die Kurswahl.",
            "",
            "Danach haben wir geprüft, dass keine Tabelle und kein Datenbereich die Schule noch nennt, außer diesem Nachweis, und dass kein Protokolleintrag noch lesbare Angaben zu ihren Bereichen enthält.",
            "",
            "Was danach noch besteht, und bis wann:",
            "- technische Abläufe (Traces), bis 20.12.2026",
            "- Protokolle mit Kennungen und Zahlen, ohne Inhalte, bis 22.12.2026; Auszüge daraus länger nur, falls sie zur Aufklärung eines Sicherheitsvorfalls nötig sind, und dann bis zu dessen Abschluss",
            "- Protokolleinträge von Konten, die an einer anderen Schule bleiben, mit Kennungen, Größen und Prüfsummen, ohne lesbare Angaben, bis spätestens 12.03.2027",
            "- Datensicherungen, bis 16.01.2027. Spielen wir bis dahin eine Sicherung zurück, löschen wir diese Daten erneut.",
            "- Verschlüsselte Fotos löschen wir spätestens 35 Tage nach der Löschung der Konten.",
            "- nicht umkehrbare Prüfwerte beendeter Sitzungen mit Grund und Zeitpunkt, ohne Kennung von Konto oder Schule, bis zu 13 Monate, damit Geräte, die sich später melden, ihre Kopie löschen",
            "- Protokolle unseres E-Mail-Dienstleisters über frühere E-Mails an Konten, nach dessen Aufbewahrungsfrist",
            "- Kopien auf den Geräten der Schülerinnen und Schüler; Geräte, die bei der Löschung noch angemeldet sind oder deren Sitzungen wir in den 90 Tagen davor gezielt für das einzelne Konto beendet haben, entfernen sie, wenn sie sich innerhalb von 13 Monaten wieder verbinden. Vorher zeigt die App einen letzten Hinweis, mit dem die Schülerinnen und Schüler ihre Einträge sichern können; sobald sie ihn bestätigen, löscht die App die Kopie. Auf öffentlichen Computern, auf einzeln entfernten Geräten und auf Geräten, auf denen das Studienbuch nie geöffnet war, entfällt der Hinweis. Die übrigen Kopien sind nicht in unserem Besitz.",
            "- dieser Nachweis, mit Daten und Zahlen, ohne Daten über Schülerinnen und Schüler, bis 31.12.2032",
            "",
            "Hauke Schnau, Geschäftsführer",
          ].join("\n"),
        ),
      );
    }),
  );

  it.effect(
    "takes each count's form for one, names the return, its archive, the accounts hand-over's records and those of deletions on the school's instruction, and dates in German summer time",
    () =>
      Effect.gen(function* () {
        const exit = finished(1, {
          choice: "return",
          instructedOn: "2027-06-15",
          endsOn: "2027-07-31",
          exportedAt: instant("2027-07-30T21:30:00Z"),
          exportSha256: "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
          deletedAt: instant("2027-07-31T22:30:00Z"),
        });

        expect(
          yield* SchoolExit.letter(exit, { handedOver: true, instructed: true, listed: true }),
        ).toEqual(
          Option.some(
            [
              "Urbs UG (haftungsbeschränkt), Stellinger Chaussee 19, 22529 Hamburg",
              "",
              "An: IGS Lilienthal, <Anschrift der Schule>",
              "<Ort>, den <Datum des Schreibens>",
              "",
              "Löschbestätigung nach Ziffer 9 des Vertrags zur Auftragsverarbeitung",
              "",
              "Vertrag zur Auftragsverarbeitung: unterzeichnet am 01.09.2026",
              "Weisung der Schule vom 15.06.2027: Herausgabe der Schuldaten und Löschung",
              "Löschtag laut Weisung: 31.07.2027",
              "Gelöscht am 01.08.2027 um 0:30 Uhr",
              "",
              "Vorher herausgegeben: Archiv vom 30.07.2027, Prüfsumme (SHA-256) 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
              "",
              "Wir haben alle Daten gelöscht, die wir im Auftrag der Schule verarbeitet haben, mit den unten genannten Ausnahmen. Bei Beginn der Löschung waren das:",
              "- 1 Konto ohne weitere Schule, mit Anmeldedaten, Schlüsseln, Geräten und Notizbüchern",
              "- bei 1 Konto, das an einer anderen Schule bleibt: Zugang, Mitgliedschaften und Notizbuch an dieser Schule",
              "- 1 Notizbuch mit 1 Datensatz, darunter die Ende-zu-Ende-verschlüsselten Einträge und ihre Schlüssel",
              "- 1 Datensatz der Schuldaten, in 1 Kurs",
              "- 1 Zugangscode samt Reservierungen",
              "- 1 gespeicherter Abruf aus WebUntis, 1 Importlauf und die Aufzeichnungen über 1 Export des Imports",
              "- der Eintrag zum Vertrag zur Auftragsverarbeitung",
              "Außerdem haben wir in mindestens 1 Protokolleintrag von Konten, die an einer anderen Schule bleiben, die lesbaren Angaben geleert, etwa die Kurswahl.",
              "",
              "Danach haben wir geprüft, dass keine Tabelle und kein Datenbereich die Schule noch nennt, außer diesem Nachweis, den Aufzeichnungen über die Herausgabe und den Nachweisen über Löschungen einzelner Konten auf Weisung der Schule, und dass kein Protokolleintrag noch lesbare Angaben zu ihren Bereichen enthält.",
              "",
              "Was danach noch besteht, und bis wann:",
              "- technische Abläufe (Traces), bis 09.08.2027",
              "- Protokolle mit Kennungen und Zahlen, ohne Inhalte, bis 11.08.2027; Auszüge daraus länger nur, falls sie zur Aufklärung eines Sicherheitsvorfalls nötig sind, und dann bis zu dessen Abschluss",
              "- Protokolleinträge von Konten, die an einer anderen Schule bleiben, mit Kennungen, Größen und Prüfsummen, ohne lesbare Angaben, bis spätestens 30.10.2027",
              "- Datensicherungen, bis 05.09.2027. Spielen wir bis dahin eine Sicherung zurück, löschen wir diese Daten erneut.",
              "- Verschlüsselte Fotos löschen wir spätestens 35 Tage nach der Löschung der Konten.",
              listedLine,
              "- nicht umkehrbare Prüfwerte beendeter Sitzungen mit Grund und Zeitpunkt, ohne Kennung von Konto oder Schule, bis zu 13 Monate, damit Geräte, die sich später melden, ihre Kopie löschen",
              "- Protokolle unseres E-Mail-Dienstleisters über frühere E-Mails an Konten, nach dessen Aufbewahrungsfrist",
              "- Kopien auf den Geräten der Schülerinnen und Schüler; Geräte, die bei der Löschung noch angemeldet sind oder deren Sitzungen wir in den 90 Tagen davor gezielt für das einzelne Konto beendet haben, entfernen sie, wenn sie sich innerhalb von 13 Monaten wieder verbinden. Vorher zeigt die App einen letzten Hinweis, mit dem die Schülerinnen und Schüler ihre Einträge sichern können; sobald sie ihn bestätigen, löscht die App die Kopie. Auf öffentlichen Computern, auf einzeln entfernten Geräten und auf Geräten, auf denen das Studienbuch nie geöffnet war, entfällt der Hinweis. Die übrigen Kopien sind nicht in unserem Besitz.",
              "- dieser Nachweis und die Aufzeichnungen über die Herausgabe (Zeitpunkt, Prüfsumme, Weisung), ohne Daten über Schülerinnen und Schüler, bis 31.12.2033",
              instructedLine,
              "",
              "Hauke Schnau, Geschäftsführer",
            ].join("\n"),
          ),
        );
      }),
  );

  it.effect(
    "leaves the name to fill in when the record lacks it, and writes none before the deletion has finished or without an AVV",
    () =>
      Effect.gen(function* () {
        const addressee = Option.map(
          yield* SchoolExit.letter(finished(0, { schoolName: null }), none),
          (text) => text.split("\n")[2],
        );

        const all = { handedOver: true, instructed: true, listed: true };

        expect({
          addressee,
          underWay: yield* SchoolExit.letter(finished(1, { deletedAt: null }), all),
          withoutAvv: yield* SchoolExit.letter(finished(1, { avvSignedOn: null }), all),
        }).toEqual({
          addressee: Option.some("An: <Name der Schule>, <Anschrift der Schule>"),
          underWay: Option.none(),
          withoutAvv: Option.none(),
        });
      }),
  );
});
