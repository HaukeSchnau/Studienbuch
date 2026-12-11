import { describe, expect, layer } from "@effect/vitest";
import { CivilTime, School, SchoolEnd, Studienbuch } from "@stu/core";
import { Pull } from "@stu/sync/server";
import { Postgres18 } from "@stu/sync/testing";
import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestConsole from "effect/testing/TestConsole";
import { DemoSchool } from "../demo/DemoSchool.ts";
import { Access } from "./Access.ts";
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
    },
  );
});
