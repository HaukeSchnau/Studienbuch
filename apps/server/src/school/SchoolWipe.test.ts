import { WebUntisClient } from "@schnau/webuntis-api";
import { describe, expect, layer } from "@effect/vitest";
import { School, SchoolYear, Studienbuch } from "@stu/core";
import type { Protocol } from "@stu/sync";
import { Pull } from "@stu/sync/server";
import { Postgres18 } from "@stu/sync/testing";
import * as Command from "effect/cli/Command";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestConsole from "effect/testing/TestConsole";
import type { Corpus } from "../import/corpus/Corpus.ts";
import { NamedSchoolTesting } from "../import/corpus/NamedSchoolTesting.ts";
import { TinySchool } from "../import/evaluation/TinySchool.ts";
import { ImportIds } from "../import/ImportIds.ts";
import { ImportRun } from "../import/ImportRun.ts";
import { ImportTesting } from "../import/ImportTesting.ts";
import { Lease } from "../import/Lease.ts";
import { RecordedWebUntis } from "../infra/webuntis/RecordedWebUntis.ts";
import { Access } from "./Access.ts";
import { SchoolCommand } from "./SchoolCommand.ts";
import { SchoolTesting } from "./SchoolTesting.ts";
import { Schools } from "./Schools.ts";
import { SchoolWipe } from "./SchoolWipe.ts";

const thisYear = SchoolYear.Id.make("2026");

const { morning } = ImportTesting;

const cli = (args: ReadonlyArray<string>) =>
  Command.runWith(Command.make("console").pipe(Command.withSubcommands([SchoolCommand.command])), {
    version: "test",
  })(["school", "wipe", ...args]);

/** The tag the wipe fails with, or `ok`. */
const wipe = (school: string, ...more: ReadonlyArray<string>) =>
  cli(["--school", school, ...more]).pipe(
    Effect.as("ok"),
    Effect.catch((error) => Effect.succeed(error._tag)),
  );

const { dayOf, firstEntryOn, list, object, planted } = NamedSchoolTesting;

const classView = RecordedWebUntis.paths.entries(10, "CLASS", 111);

/**
 * `11.1`'s outing on 11 November under `LZ`, who teaches the class nothing else, so it is a course
 * of its own. The import's checkpoint keeps that course while its day is ahead, also once a
 * snapshot lacks the outing.
 */
const withOuting = planted(TinySchool.corpus, classView, (body) => {
  const day = dayOf(body, "2026-11-11");
  const outing = object(structuredClone(firstEntryOn(body, "2026-11-11")));

  outing.ids = [9002];
  outing.position2 = null;
  outing.position4 = [];
  object(object(list(outing.position1)[0]).current).shortName = "LZ";
  day.gridEntries = [...list(day.gridEntries), outing];
});

/** `11.1`'s view without its first entry of 9 November, the first lesson of `DE` that day. */
const withoutMondayDe = planted(TinySchool.corpus, classView, (body) => {
  const day = dayOf(body, "2026-11-09");

  day.gridEntries = list(day.gridEntries).slice(1);
});

/**
 * `12`'s view with a second `MA-E` group under `LB` beside `LC`'s on 9 November, so the import
 * makes a course of each group. With `CANCELLED`, no snapshot shows the two groups meet at once.
 */
const withParallelMaE = (status: "REGULAR" | "CANCELLED") =>
  planted(TinySchool.corpus, RecordedWebUntis.paths.entries(10, "CLASS", 112), (body) => {
    const day = dayOf(body, "2026-11-09");
    const entries = list(day.gridEntries);

    const subjectOf = (entry: (typeof entries)[number]) =>
      object(object(list(object(entry).position2)[0]).current).shortName;

    const group = object(structuredClone(entries.find((entry) => subjectOf(entry) === "MA-E")));

    // The lesson it copies is an exam's, under whose mark LB would only supervise.
    group.type = "NORMAL_TEACHING_PERIOD";
    group.ids = [9101];
    group.status = status;
    object(object(list(group.position1)[0]).current).shortName = "LB";
    day.gridEntries = [...entries, group];
  });

/** The school's run `minutes` after 06:00 on 2 November, publishing what `corpus` recorded. */
const runOn = (school: string, corpus: Corpus.Corpus, minutes = 0, nightly = true) =>
  ImportRun.run({
    profile: { ...TinySchool.profile, id: School.Id.make(school), publish: true },
    nightly,
    maximum: 350,
    source: () =>
      Layer.effect(WebUntisClient)(
        Effect.map(RecordedWebUntis.make(corpus.reads, { asOf: morning }), ({ client }) => client),
      ),
  }).pipe(ImportTesting.at(DateTime.add(morning, { minutes })));

/** Whether the phone holds the lesson and the outing's course that only the first snapshot had. */
const holdsFirst = (phone: Phone, school: School.Id) => {
  const lesson = ImportIds.lesson(
    school,
    ImportIds.course(school, thisYear, "DE/11.1"),
    "2026-11-09",
    8 * 3_600_000,
  );

  const keys = [...phone.rows.keys()];

  return {
    lesson: keys.some((key) => key.endsWith(` Lesson ${lesson}`)),
    outing: keys.some((key) =>
      key.endsWith(` Course ${ImportIds.course(school, thisYear, "?/11.1/LZ")}`),
    ),
  };
};

type Pulled = Effect.Success<ReturnType<typeof SchoolTesting.pullOnce>>;

/** A phone's rows as `<space> <table> <id>`, and its cursors, after applying a pull. */
interface Phone {
  readonly rows: ReadonlyMap<string, unknown>;
  readonly cursors: ReadonlyMap<string, number>;
}

const applied = (phone: Phone, pulled: Pulled): Phone => {
  const rows = new Map(phone.rows);
  const cursors = new Map(phone.cursors);

  const drop = (space: string) => {
    for (const key of rows.keys()) if (key.startsWith(`${space} `)) rows.delete(key);
  };

  for (const space of pulled.removed) {
    drop(space);
    cursors.delete(space);
  }

  for (const { space, reset, to, ops } of pulled.patches) {
    if (reset) drop(space);

    for (const { tbl, id, row } of ops) {
      const key = `${space} ${tbl} ${id}`;

      if (row._tag === "Readable") rows.set(key, row.data);
      else rows.delete(key);
    }

    cursors.set(space, to);
  }

  return { rows, cursors };
};

const pull = (account: string, phone: Phone) =>
  Effect.map(
    SchoolTesting.pullOnce(
      account,
      [...phone.cursors].map(([space, version]): typeof Protocol.Cursor.Type => ({
        space,
        version,
      })),
    ),
    (pulled) => applied(phone, pulled),
  );

/** The live rows of every space the account reads, as its phone keys them. */
const readable = (account: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly key: string; readonly data: unknown }>`
      select r.space_id || ' ' || r.tbl || ' ' || r.id as key, r.data
      from sync_row r join space_member m on m.space_id = r.space_id
      where m.account_id = ${account} and r.data is not null
    `,
  ).pipe(Effect.map((rows) => new Map(rows.map(({ key, data }) => [key, data]))));

const ofSpace = (phone: Phone, space: string) =>
  new Map([...phone.rows].filter(([key]) => key.startsWith(`${space} `)));

const decodeChoice = Schema.decodeUnknownEffect(
  Schema.Struct({ courseIds: Schema.Array(Schema.String) }),
);

/** The courses the phone's enrollments in the notebook list. */
const coursesOf = (phone: Phone, notebook: string) =>
  Effect.map(
    Effect.forEach(
      [...ofSpace(phone, notebook)].filter(([key]) => key.startsWith(`${notebook} Enrollment `)),
      ([, data]) => decodeChoice(data),
      { concurrency: 1 },
    ),
    (choices) => choices.flatMap(({ courseIds }) => courseIds),
  );

const checkpoint = (school: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{
      readonly revision: number;
      readonly kept: ReadonlyArray<string>;
      readonly pending: string;
      readonly kurswahl: string;
    }>`
      select revision, pending::text as pending,
        array(
          select key from jsonb_each(previous)
          where jsonb_typeof(value) <> 'array' or jsonb_array_length(value) > 0
          order by key
        ) as kept,
        kurswahl::text as kurswahl
      from import_school where school_id = ${school}
    `,
  ).pipe(Effect.map(([row]) => row));

/** Every row of the school's spaces, tombstones too, with its version. */
const stored = (school: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly line: string }>`
      select r.space_id || ' ' || r.tbl || ' ' || r.id || ' ' || r.version || ' '
        || coalesce(r.data::text, '-') as line
      from sync_row r join space s on s.id = r.space_id
      where s.id = ${school} or s.parent_id = ${school}
      order by line
    `,
  ).pipe(Effect.map((rows) => rows.map(({ line }) => line)));

/** The live clock from the invented school's morning, moved for each run (`ImportTesting.at`). */
const database = Pull.layer(Studienbuch.schema.contract).pipe(
  Layer.provideMerge(SchoolTesting.database),
  Layer.merge(ImportTesting.clock),
);

describe.skipIf(Postgres18.socket === null)("SchoolWipe on PostgreSQL 18", () => {
  layer(database, { excludeTestServices: true })((it) => {
    it.effect(
      "after a wipe and the next run, a phone holds exactly the fresh rows, and its notebook, enrollment and courses",
      () =>
        Effect.gen(function* () {
          const school = School.Id.make("tiny-wipe");
          const account = "lena-wipe";
          const outing = ImportIds.course(school, thisYear, "?/11.1/LZ");
          yield* runOn(school, withOuting);

          yield* SchoolTesting.account(account);
          const { notebook } = yield* Access.admit(account, school, Option.none());
          const offered = yield* ImportTesting.at(morning)(Schools.offered(school, 11));
          yield* Access.enroll(notebook, Option.getOrThrow(offered));
          const memberships = yield* SchoolTesting.memberships(account);
          const before = yield* pull(account, { rows: new Map(), cursors: new Map() });
          const courses = yield* coursesOf(before, notebook);
          const revision = (yield* checkpoint(school))?.revision ?? 0;
          // A school that only ever has the fresh run, whose stored reads the wipe leaves alone.
          const control = School.Id.make("tiny-wipe-control");
          yield* runOn(control, withoutMondayDe, 10);
          const schoolReads = (yield* SchoolWipe.count(school)).reads;
          const controlReads = (yield* SchoolWipe.count(control)).reads;

          const outcome = yield* wipe(school, "--confirm");
          const wiped = yield* pull(account, before);
          const left = yield* SchoolWipe.count(school);
          const controlLeft = yield* SchoolWipe.count(control);
          const reset = yield* checkpoint(school);

          // Until a night offers the courses again, a daytime run offers no outing either: a
          // Kurswahl keeps only what is offered, so the outing alone would take every other course.
          const daytime = yield* runOn(school, withOuting, 5, false);

          // The second snapshot lacks Monday's DE lesson and the outing. Without the wipe both stay
          // published, and the outing's course stays in the checkpoint, which publishes it again.
          const fresh = yield* runOn(school, withoutMondayDe, 10);
          const after = yield* pull(account, wiped);
          const outingSpace = yield* Schools.courseSpace(school, outing);

          expect({
            outcome,
            before: holdsFirst(before, school),
            wiped: [...wiped.rows.keys()].filter((key) => !key.startsWith(`${notebook} `)),
            wipedNotebook: ofSpace(wiped, notebook),
            left: left.rows,
            reads: { school: left.reads, control: controlLeft.reads },
            reset: { ...reset, revision: (reset?.revision ?? 0) - revision },
            daytime: [daytime.outcome, daytime.report.rows.Course, daytime.report.rows.Lesson],
            fresh: fresh.outcome,
            after: holdsFirst(after, school),
            courses: yield* coursesOf(after, notebook),
            memberships: yield* SchoolTesting.memberships(account),
          }).toEqual({
            outcome: "ok",
            before: { lesson: true, outing: true },
            // The phone dropped every row of the school at its next sync, and kept its notebook.
            wiped: [],
            wipedNotebook: ofSpace(before, notebook),
            left: {},
            // The import's store forgot every read of the school, and none of the other's.
            reads: { school: 0, control: controlReads },
            // The checkpoint keeps only its courses and which group's lessons each holds. A course
            // publishes with a fresh offering alone.
            reset: { revision: 1, kept: ["courses", "filings"], pending: "[]", kurswahl: "[]" },
            daytime: ["Published", { written: 0, removed: 0 }, { written: 0, removed: 0 }],
            fresh: "Published",
            after: { lesson: false, outing: false },
            // Every course of the enrollment came back but the outing's, which is gone.
            courses: courses.filter((course) => course !== outing),
            memberships: memberships.filter((line) => !line.includes(outingSpace)),
          });

          // The outing's course was one of the student's, and both schools stored reads, so their
          // going shows.
          expect([
            courses.includes(outing),
            memberships.some((line) => line.includes(outingSpace)),
            schoolReads > 0,
            controlReads > 0,
          ]).toEqual([true, true, true, true]);

          // What the phone holds is what the server holds for it, and the school holds what a
          // school that only ever had the fresh run holds.
          expect(after.rows).toEqual(yield* readable(account));
          expect((yield* SchoolWipe.count(school)).rows).toEqual(
            (yield* SchoolWipe.count(control)).rows,
          );
        }),
    );

    it.effect("keeps each group's course when the fresh snapshot can't tell the groups apart", () =>
      Effect.gen(function* () {
        const school = School.Id.make("tiny-wipe-groups");
        const account = "tom-wipe";
        yield* runOn(school, withParallelMaE("REGULAR"));

        yield* SchoolTesting.account(account);
        const { notebook } = yield* Access.admit(account, school, Option.none());
        const offered = yield* ImportTesting.at(morning)(Schools.offered(school, 12));
        yield* Access.enroll(notebook, Option.getOrThrow(offered));
        const memberships = yield* SchoolTesting.memberships(account);
        const before = yield* pull(account, { rows: new Map(), cursors: new Map() });
        const courses = yield* coursesOf(before, notebook);

        yield* wipe(school, "--confirm");
        yield* runOn(school, withParallelMaE("CANCELLED"), 10);
        const after = yield* pull(account, before);

        expect({
          groups: ["MA-E/12/LB", "MA-E/12/LC"].map((key) =>
            courses.includes(ImportIds.course(school, thisYear, key)),
          ),
          courses: yield* coursesOf(after, notebook),
          memberships: yield* SchoolTesting.memberships(account),
        }).toEqual({ groups: [true, true], courses, memberships });
      }),
    );

    it.effect("deletes nothing without --confirm, or while a run reads", () =>
      Effect.gen(function* () {
        const school = "tiny-wipe-guard";
        yield* runOn(school, TinySchool.corpus);
        const rows = yield* stored(school);
        const kept = yield* checkpoint(school);
        const { reads } = yield* SchoolWipe.count(School.Id.make(school));

        const [unconfirmed, printed] = yield* wipe(school).pipe(
          Effect.zip(TestConsole.logLines),
          Effect.provide(TestConsole.layer),
        );

        yield* Lease.claim(School.Id.make(school));
        const reading = yield* wipe(school, "--confirm");

        expect({
          unconfirmed,
          printed,
          reading,
          rows: yield* stored(school),
          reads: (yield* SchoolWipe.count(School.Id.make(school))).reads,
          checkpoint: yield* checkpoint(school),
        }).toEqual({
          unconfirmed: "SchoolWipe.NotConfirmed",
          // The dry run names how many stored reads a wipe would delete.
          printed: [
            expect.stringContaining(
              `, and ${reads} versions of its WebUntis reads in the import's`,
            ),
          ],
          reading: "SchoolWipe.ImportReading",
          rows,
          reads,
          checkpoint: kept,
        });

        expect(reads).toBeGreaterThan(0);
      }),
    );
  });
});
