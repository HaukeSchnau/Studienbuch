import { TransportError, WebUntisClient } from "@schnau/webuntis-api";
import { assert, describe, expect, it, layer } from "@effect/vitest";
import { CivilTime, Course, Enrollment, School, SchoolYear, Studienbuch } from "@stu/core";
import { Pull, SyncWriter } from "@stu/sync/server";
import { Postgres18 } from "@stu/sync/testing";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Struct from "effect/Struct";
import * as TestClock from "effect/testing/TestClock";
import { DatabaseTesting } from "../infra/database/DatabaseTesting.ts";
import { TelemetryTesting } from "../infra/telemetry/TelemetryTesting.ts";
import { RecordedWebUntis } from "../infra/webuntis/RecordedWebUntis.ts";
import { Access } from "../school/Access.ts";
import { SchoolTesting } from "../school/SchoolTesting.ts";
import { Schools } from "../school/Schools.ts";
import type { Corpus } from "./corpus/Corpus.ts";
import { NamedSchoolTesting } from "./corpus/NamedSchoolTesting.ts";
import { Evaluator } from "./evaluation/Evaluator.ts";
import { TinySchool } from "./evaluation/TinySchool.ts";
import { ImportCommand } from "./ImportCommand.ts";
import { ImportIds } from "./ImportIds.ts";
import { ImportRun } from "./ImportRun.ts";
import { ImportTesting } from "./ImportTesting.ts";
import { Lease } from "./Lease.ts";
import { NaiveImport } from "./NaiveImport.ts";
import { Projection } from "./Projection.ts";
import { RetentionSweep } from "./RetentionSweep.ts";
import { SelfCheck } from "./SelfCheck.ts";
import { SourceStore } from "./source/SourceStore.ts";

const thisYear = SchoolYear.Id.make("2026");

const { dayOf, firstEntryOn, list, object, planted } = NamedSchoolTesting;
const { lessonDays, lessonOps, pullOnce } = SchoolTesting;
const { morning } = ImportTesting;
const entriesOf = (resource: number) => RecordedWebUntis.paths.entries(10, "CLASS", resource);
const minutesAfter = (minutes: number) => DateTime.add(morning, { minutes });

type Client = WebUntisClient["Service"];

type Batch = Client["timetable"]["getEntriesForResources"];

/**
 * A connection that answers from the recording as WebUntis did on the morning of 2 November. It
 * sends no request, so it has none for the gate.
 */
const recorded =
  (corpus: Corpus.Corpus, change: (client: Client) => Client = (client) => client) =>
  () =>
    Layer.effect(WebUntisClient)(
      Effect.map(RecordedWebUntis.make(corpus.reads, { asOf: morning }), ({ client }) =>
        change(client),
      ),
    );

const withBatch =
  (batch: (client: Client) => Batch) =>
  (client: Client): Client => ({
    ...client,
    timetable: { ...client.timetable, getEntriesForResources: batch(client) },
  });

/** Every class view's read says it started, then waits for `release`. */
const held = (reading: Deferred.Deferred<void>, release: Deferred.Deferred<void>) =>
  withBatch(
    (client) => (input, batchOptions) =>
      Deferred.succeed(reading, undefined).pipe(
        Effect.andThen(Deferred.await(release)),
        Effect.andThen(client.timetable.getEntriesForResources(input, batchOptions)),
      ),
  );

/** The view of the class `resource` fails, as one resource of a batch can. */
const failingClass = (resource: number) =>
  withBatch(
    (client) => (input, batchOptions) =>
      input.resourceType === "CLASS" && input.resources.includes(resource)
        ? Effect.succeed([
            {
              resource,
              result: Result.fail(
                TransportError.make({ method: "GET", path: "timetable", message: "unavailable" }),
              ),
            },
          ])
        : client.timetable.getEntriesForResources(input, batchOptions),
  );

const failingTwelve = failingClass(112);

/** The view of `12` answers without days and with WebUntis's error, as a partial answer can. */
const erringTwelve = withBatch(
  (client) => (input, batchOptions) =>
    input.resources.includes(112)
      ? Effect.succeed([
          {
            resource: 112,
            raw: { format: 2, days: [], errors: [{ code: "PARTIAL" }] },
            result: Result.succeed({ format: 2, days: [], errors: [{ code: "PARTIAL" }] }),
          },
        ])
      : client.timetable.getEntriesForResources(input, batchOptions),
);

/** The view of the student `S1` fails, as one resource of a batch can. */
const failingStudent = withBatch(
  (client) => (input, batchOptions) =>
    input.resourceType === "STUDENT" && input.resources.includes(501)
      ? Effect.succeed([
          {
            resource: 501,
            result: Result.fail(
              TransportError.make({ method: "GET", path: "timetable", message: "unavailable" }),
            ),
          },
        ])
      : client.timetable.getEntriesForResources(input, batchOptions),
);

/** The students' directory dies, as a defect after the publish would. */
const dyingDirectory = (client: Client): Client => ({
  ...client,
  timetable: {
    ...client.timetable,
    getFilter: (input) =>
      input.resourceType === "STUDENT" ? Effect.die("broken") : client.timetable.getFilter(input),
  },
});

/** The students' directory without its last student, which only the nightly self-check reads. */
const shorterDirectory = (client: Client): Client => ({
  ...client,
  timetable: {
    ...client.timetable,
    getFilter: (input) =>
      input.resourceType === "TEACHER"
        ? Effect.map(client.timetable.getFilter(input), (filter) => ({
            ...filter,
            teachers: filter.teachers.toReversed(),
          }))
        : client.timetable.getFilter(input),
  },
});

/** TinySchool with its term opening on Monday of 2026-W45, the day of the runs' first window. */
const openingOnW45: Corpus.Corpus = {
  ...TinySchool.corpus,
  cases: {
    ...TinySchool.corpus.cases,
    terms: [{ id: "after-break", start: "2026-11-02", end: "2027-01-31" }],
  },
};

const options = (
  school: string,
  overrides: Partial<ImportRun.Options> = {},
): ImportRun.Options => ({
  profile: { ...TinySchool.profile, id: School.Id.make(school), publish: true },
  nightly: true,
  maximum: 350,
  source: recorded(TinySchool.corpus),
  ...overrides,
});

const runAt = (instant: DateTime.Utc, run: ImportRun.Options) =>
  ImportRun.run(run).pipe(ImportTesting.at(instant));

/** Tables a run wrote or removed rows of, with their counts. */
const changed = (ran: ImportRun.Ran) =>
  Object.fromEntries(
    Object.entries(ran.report.rows).filter(([, { written, removed }]) => written + removed > 0),
  );

/** Every row of the school's spaces, as `<space> <table> <id> <data>`. */
const published = (school: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly line: string }>`
      select r.space_id || ' ' || r.tbl || ' ' || r.id || ' ' || coalesce(r.data::text, '-') as line
      from sync_row r join space s on s.id = r.space_id
      where s.id = ${school} or s.parent_id = ${school}
      order by line
    `,
  ).pipe(Effect.map((rows) => rows.map(({ line }) => line)));

const idsOf = (school: string, table: "Lesson" | "Closure" | "WeekLabel") =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly id: string }>`
      select r.id from sync_row r join space s on s.id = r.space_id
      where (s.id = ${school} or s.parent_id = ${school}) and r.tbl = ${table}
        and r.data is not null
    `,
  ).pipe(Effect.map((rows) => new Set(rows.map(({ id }) => id))));

const decodeMarked = Schema.decodeUnknownOption(
  Schema.Struct({
    date: Schema.String,
    status: Schema.String,
    hasOtherText: Schema.optional(Schema.Boolean),
  }),
);

/** The dates of the school's lessons, by id. */
const lessonsOf = (school: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly id: string; readonly date: string }>`
      select r.id, r.data->>'date' as date
      from sync_row r join space s on s.id = r.space_id
      where s.parent_id = ${school} and r.tbl = 'Lesson' and r.data is not null
    `,
  ).pipe(Effect.map((rows) => new Map(rows.map(({ id, date }) => [id, date]))));

/** The dates of the lessons of `before` that `after` lacks. */
const removedFrom = (before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>) =>
  [...before].flatMap(([id, date]) => (after.has(id) ? [] : [date])).toSorted();

const checkpoint = (school: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{
      readonly revision: number;
      readonly previous: string;
      readonly pending: string;
    }>`
      select revision, coalesce(previous::text, '') as previous, pending::text as pending
      from import_school where school_id = ${school}
    `,
  ).pipe(Effect.map(([row]) => row));

const decodeCheckpointDays = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({ lessons: Schema.Array(Schema.Struct({ date: Schema.String })) }),
  ),
);

const decodeCheckpointCourses = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      courses: Schema.Array(Schema.Struct({ id: Schema.String })),
      offerings: Schema.Array(Schema.Struct({ courseId: Schema.String })),
    }),
  ),
);

/** The days of the checkpoint's lessons, in order, and its revision. */
const checkpointDays = (school: string) =>
  Effect.gen(function* () {
    const row = yield* checkpoint(school);
    const { lessons } = yield* decodeCheckpointDays(row?.previous ?? "");
    const days = [...new Set(lessons.map(({ date }) => date))].toSorted();

    return { days, revision: row?.revision };
  });

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Json));
const decodeSelfCheck = Schema.decodeUnknownEffect(Schema.fromJsonString(SelfCheck.Result));

/** The school's self-checks, run by run. */
const selfChecks = (school: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly selfCheck: string }>`
      select self_check::text as "selfCheck" from import_run
      where school_id = ${school} and self_check is not null order by started_at, id
    `,
  ).pipe(
    Effect.flatMap((rows) =>
      Effect.forEach(rows, ({ selfCheck }) => decodeSelfCheck(selfCheck), { concurrency: 1 }),
    ),
  );

const outcomes = (school: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly outcome: string | null; readonly sent: number }>`
      select outcome, sent from import_run where school_id = ${school} order by started_at, id
    `,
  );

/** The first lesson of `DE` in `11.1` on Monday of 2026-W46. */
const mondayDe = (school: string) =>
  ImportIds.lesson(
    School.Id.make(school),
    ImportIds.course(School.Id.make(school), thisYear, "DE/11.1"),
    "2026-11-09",
    8 * 3_600_000,
  );

/** `11.1`'s view without its first entry of 9 November. */
const withoutMondayDe = planted(TinySchool.corpus, entriesOf(111), (body) => {
  const day = dayOf(body, "2026-11-09");

  day.gridEntries = list(day.gridEntries).slice(1);
});

/** `11.1`'s first entry of 9 November in the day's last block. */
const movedMondayDe = planted(TinySchool.corpus, entriesOf(111), (body) => {
  firstEntryOn(body, "2026-11-09").duration = {
    start: "2026-11-09T15:15",
    end: "2026-11-09T16:35",
  };
});

/** The recording answering until January's end, without lessons after November, for later runs. */
const throughJanuary = (corpus: Corpus.Corpus): Corpus.Corpus => ({
  ...corpus,
  reads: new Map(
    [...corpus.reads].map(([path, read]) => [
      path,
      {
        versions: read.versions.map((version) =>
          version.end === "2026-11-29" ? { ...version, end: "2027-01-31" } : version,
        ),
      },
    ]),
  ),
});

/** The invented school with `11.1` gone from the class directory. */
const withoutClass111 = planted(
  TinySchool.corpus,
  RecordedWebUntis.paths.filter(10, "CLASS"),
  (body) => {
    body.classes = list(body.classes).filter((each) => object(object(each).class).id !== 111);
  },
);

/** The invented school without a recording of `11.1`'s view, so a read of it fails. */
const withoutView111 = {
  ...TinySchool.corpus,
  reads: new Map([...TinySchool.corpus.reads].filter(([path]) => path !== entriesOf(111))),
};

/** `11.1`'s outing on 11 November under `LZ`, who teaches the class nothing else. */
const withOuting = planted(TinySchool.corpus, entriesOf(111), (body) => {
  const day = dayOf(body, "2026-11-11");
  const outing = object(structuredClone(firstEntryOn(body, "2026-11-11")));

  outing.ids = [9002];
  outing.position2 = null;
  outing.position4 = [];
  object(object(list(outing.position1)[0]).current).shortName = "LZ";
  day.gridEntries = [...list(day.gridEntries), outing];
});

/** `12`'s `MA-E` on Mondays, 11:30, with a second group beside it on `dates`, under `LB`. */
const withParallelMaE = (dates = ["2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23"]) =>
  planted(TinySchool.corpus, entriesOf(112), (body) => {
    for (const [index, date] of dates.entries()) {
      const day = dayOf(body, date);
      const second = object(structuredClone(firstEntryOn(body, date)));

      second.ids = [9101 + index];
      object(object(list(second.position1)[0]).current).shortName = "LB";
      day.gridEntries = [...list(day.gridEntries), second];
    }
  });

/** `12`'s lessons under `LD` instead of `LC` from 16 November on. */
const withNewTeacher = (corpus: Corpus.Corpus) =>
  planted(corpus, entriesOf(112), (body) => {
    for (const date of ["2026-11-16", "2026-11-17", "2026-11-23", "2026-11-24"]) {
      const day = dayOf(body, date);

      for (const entry of list(day.gridEntries).map(object)) {
        const [first] = entry.position1 === null ? [] : list(entry.position1);
        const teacher = first === undefined ? undefined : object(object(first).current);

        if (teacher?.shortName === "LC") {
          teacher.shortName = "LD";
        }
      }
    }
  });

const bridgeDay = {
  id: 3,
  name: "Brückentag",
  start: "2026-11-20",
  end: "2026-11-20",
  bookable: false,
};

const withBridgeDay = planted(TinySchool.corpus, RecordedWebUntis.paths.appData, (body) => {
  body.holidays = [...list(body.holidays), bridgeDay];
});

interface ListedYear {
  readonly id: number;
  readonly name: string;
  readonly dateRange: { readonly start: string; readonly end: string };
}

/** The invented school's recording with WebUntis listing `years` as its school years. */
const listing = (...years: ReadonlyArray<ListedYear>): Corpus.Corpus => {
  const path = RecordedWebUntis.paths.schoolYears;
  const versions = TinySchool.corpus.reads.get(path)?.versions ?? [];

  return {
    ...TinySchool.corpus,
    reads: new Map([
      ...TinySchool.corpus.reads,
      [
        path,
        {
          versions: versions.map((version) => ({
            ...version,
            body: years.map((year) => ({ ...year })),
          })),
        },
      ],
    ]),
  };
};

/** The year whose lessons the invented school records, from their first day on. */
const fromW45: ListedYear = {
  id: 10,
  name: "2026/2027",
  dateRange: { start: "2026-11-02", end: "2027-07-07" },
};

const lastYear: ListedYear = {
  id: 7,
  name: "2025/2026",
  dateRange: { start: "2025-08-14", end: "2026-07-01" },
};

/** A day between `lastYear` and `fromW45`. */
const betweenYears = DateTime.makeUnsafe("2026-10-20T04:00:00Z");

/** The dates of the school's published years and terms, by id. */
const yearsAndTerms = (school: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly line: string }>`
      select r.tbl || ' ' || r.id || ' ' || (r.data->'dates'->>'start') || ' '
        || (r.data->'dates'->>'end') as line
      from sync_row r
      where r.space_id = ${school} and r.tbl in ('SchoolYear', 'Term') and r.data is not null
      order by line
    `,
  ).pipe(Effect.map((rows) => rows.map(({ line }) => line)));

/** The live clock from the invented school's morning, moved for each run (`ImportTesting.at`). */
const database = Pull.layer(Studienbuch.schema.contract).pipe(
  Layer.provideMerge(SchoolTesting.database),
  Layer.merge(ImportTesting.clock),
);

describe.skipIf(Postgres18.socket === null)("ImportRun on PostgreSQL 18", () => {
  layer(database, { excludeTestServices: true })((it) => {
    it.effect(
      "publishes a snapshot, and the same snapshot again writes only the Stand's step",
      () =>
        Effect.gen(function* () {
          const first = yield* runAt(morning, options("tiny-first"));
          const again = yield* runAt(minutesAfter(10), options("tiny-first"));
          const later = yield* runAt(minutesAfter(31), options("tiny-first"));
          const status = yield* Schools.importStatus(School.Id.make("tiny-first"));

          expect({
            first: [first.outcome, first.report.rows.Lesson?.written, first.report.unplanned],
            again: changed(again),
            later: changed(later),
            runs: yield* outcomes("tiny-first"),
            status: Option.map(status, ({ observedAt, coveredUntil }) => [
              DateTime.formatIso(observedAt).slice(0, 16),
              CivilTime.format(coveredUntil),
            ]),
          }).toEqual({
            // Four weeks of the invented school's lessons, the joint INF lesson once a week, and
            // nothing the plan didn't read.
            first: ["Published", 60, []],
            again: {},
            later: { ImportStatus: { written: 1, removed: 0 } },
            // A recording sends no request; the live connection's runs count theirs.
            runs: [
              { outcome: "Published", sent: 0 },
              { outcome: "Published", sent: 0 },
              { outcome: "Published", sent: 0 },
            ],
            // WebUntis leaves out weekends, so the window's last Sunday counts as covered.
            status: Option.some(["2026-11-02T05:31", "2026-11-29"]),
          });
        }),
    );

    it.effect("publishes the coming year's first four weeks from a day between two years", () =>
      Effect.gen(function* () {
        const school = "tiny-coming-year";
        const source = recorded(listing(lastYear, fromW45));
        const ran = yield* runAt(betweenYears, options(school, { source }));

        const status = yield* Schools.importStatus(School.Id.make(school));

        expect({
          outcome: ran.outcome,
          lessons: ran.report.rows.Lesson?.written,
          rows: yield* yearsAndTerms(school),
          coveredUntil: Option.map(status, ({ coveredUntil }) => CivilTime.format(coveredUntil)),
        }).toEqual({
          outcome: "Published",
          // The same four weeks a run on their first day publishes.
          lessons: 60,
          // WebUntis's first and last school day bound the year and its Halbjahre.
          rows: [
            "SchoolYear 2026 2026-11-02 2027-07-07",
            "Term 2026-1 2026-11-02 2027-01-31",
            "Term 2026-2 2027-02-01 2027-07-07",
          ],
          // No school year holds the days before the first, so the Stand covers them too.
          coveredUntil: Option.some("2026-11-29"),
        });
      }),
    );

    it.effect("between years, reads only the year list and keeps what it published", () =>
      Effect.gen(function* () {
        const school = "tiny-between-years";
        const before = yield* runAt(morning, options(school));
        const rows = yield* published(school);
        const status = yield* Schools.importStatus(School.Id.make(school));

        // Past the Stand's step, so a run that published would move it.
        const ran = yield* runAt(
          minutesAfter(40),
          options(school, { source: recorded(listing(lastYear)) }),
        );

        expect({
          outcomes: [before.outcome, ran.outcome],
          reads: Object.keys(ran.report.reads),
          failures: ran.report.failures,
          rows: yield* published(school),
          status: yield* Schools.importStatus(School.Id.make(school)),
          runs: (yield* outcomes(school)).map(({ outcome }) => outcome),
        }).toEqual({
          outcomes: ["Published", "BetweenYears"],
          reads: ["schoolyears"],
          failures: {},
          rows,
          status,
          runs: ["Published", "BetweenYears"],
        });
      }),
    );

    it.effect("fails, reading nothing after the year list, when two years would share ids", () =>
      Effect.gen(function* () {
        const school = "tiny-calendar-mismatch";

        // It starts on 27 July, in the year of the usual calendar that 2026/27 is in already.
        const fromJuly: ListedYear = {
          id: 11,
          name: "2027/2028",
          dateRange: { start: "2027-07-27", end: "2028-07-05" },
        };

        const ran = yield* runAt(
          morning,
          options(school, { source: recorded(listing(fromW45, fromJuly)) }),
        );

        expect({
          outcome: ran.outcome,
          failure: ran.report.failure,
          reads: Object.keys(ran.report.reads),
          rows: yield* published(school),
        }).toEqual({
          outcome: "Failed",
          failure: "Plan.CalendarMismatch",
          reads: ["schoolyears"],
          rows: [],
        });
      }),
    );

    // The harness takes each Kurswahl from 2026-W45 and W46 and scores W47 and W48, as the night's
    // self-check does on its first window in the import's term.
    it.effect(
      "the nightly self-check measures as the harness does, before and after publishing",
      () =>
        Effect.gen(function* () {
          const harness = yield* Evaluator.evaluate({
            corpus: openingOnW45,
            corpusName: "tiny-school",
            profile: TinySchool.profile,
            importName: "naive",
            importLayer: NaiveImport.layer,
            weeks: Option.none(),
            timeline: false,
          });

          const nights = yield* Effect.forEach(
            [false, true],
            (publish) =>
              Effect.gen(function* () {
                const school = publish ? "tiny-check-live" : "tiny-check-dark";
                const run = options(school, { profile: { ...options(school).profile, publish } });
                const first = yield* runAt(morning, run);
                const again = yield* runAt(minutesAfter(10), run);

                return {
                  outcomes: [first.outcome, again.outcome],
                  checks: yield* selfChecks(school),
                };
              }),
            { concurrency: 1 },
          );

          const measured = SelfCheck.Result.cases.Measured.make({
            students: 8,
            chosen: 8,
            studentWeeks: harness.views.student,
            kurswahl: harness.kurswahl,
            ghostCourses: harness.ghostCourses,
            courseIdentity: Struct.omit(harness.courseIdentity, ["subjects"]),
            hiddenDays: 0,
            // The store holds nothing before the first night.
            earlier: { days: 0, students: 0 },
          });

          // The second night takes no Kurswahl: it keeps the first night's.
          const checks = [measured, { ...measured, chosen: 0 }];

          assert.isAbove(harness.views.student.weeks.of, 0);

          expect(nights).toEqual([
            { outcomes: ["Dark", "Dark"], checks },
            { outcomes: ["Published", "Published"], checks },
          ]);
        }),
    );

    it.effect.each([
      { name: "a student view fails", change: failingStudent, reason: "TransportError" },
      // A defect after the publish: the publish stands, and the self-check says the run failed.
      { name: "the self-check dies", change: dyingDirectory, reason: "Failed" },
    ])("when $name the self-check is unmeasured and the night's rows stand", ({ change, reason }) =>
      Effect.gen(function* () {
        const school = `tiny-check-${reason}`;
        const sql = yield* SqlClient.SqlClient;

        const ran = yield* runAt(
          morning,
          options(school, { source: recorded(TinySchool.corpus, change) }),
        );

        const [kept] = yield* sql<{ readonly kurswahl: string }>`
          select kurswahl::text as kurswahl from import_school where school_id = ${school}
        `;

        expect({
          outcome: ran.outcome,
          lessons: (yield* idsOf(school, "Lesson")).size,
          checks: yield* selfChecks(school),
          kept: kept?.kurswahl,
        }).toEqual({
          outcome: "Published",
          lessons: 60,
          checks: [SelfCheck.Result.cases.NotMeasured.make({ reason })],
          kept: "[]",
        });
      }),
    );

    it.effect.each([
      { name: "fails", school: "tiny-failing", change: failingTwelve, tag: "TransportError" },
      {
        name: "answers with an error",
        school: "tiny-erring",
        change: erringTwelve,
        tag: "ImportRun.AnsweredWithErrors",
      },
    ])(
      "publishes nothing when one read $name, and the next complete run publishes",
      ({ school, change, tag }) =>
        Effect.gen(function* () {
          const failed = yield* runAt(
            morning,
            options(school, { source: recorded(TinySchool.corpus, change) }),
          );

          const before = { rows: yield* published(school), checkpoint: yield* checkpoint(school) };
          const complete = yield* runAt(minutesAfter(10), options(school));

          expect({
            failed: [failed.outcome, failed.report.failures, failed.report.versionsStored > 0],
            before,
            complete: [complete.outcome, (yield* idsOf(school, "Lesson")).size],
          }).toEqual({
            // The reads that answered are stored: the store is a log.
            failed: ["Incomplete", { [tag]: 1 }, true],
            before: { rows: [], checkpoint: { revision: 0, previous: "", pending: "[]" } },
            complete: ["Published", 60],
          });
        }),
    );

    it.effect.each([
      {
        name: "keeps a lesson one snapshot lacks, and removes it when the next lacks it too",
        school: "tiny-twice",
        snapshots: [TinySchool.corpus, withoutMondayDe, withoutMondayDe],
        present: [true, true, false],
      },
      {
        name: "never removes a lesson that came back between two snapshots that lack it",
        school: "tiny-back",
        snapshots: [TinySchool.corpus, withoutMondayDe, TinySchool.corpus, withoutMondayDe],
        present: [true, true, true, true],
      },
      {
        name: "replaces a lesson whose entry moved to another slot at once",
        school: "tiny-moved",
        snapshots: [TinySchool.corpus, movedMondayDe],
        present: [true, false],
      },
    ])("$name", ({ school, snapshots, present }) =>
      Effect.gen(function* () {
        const seen: Array<boolean> = [];

        for (const [index, snapshot] of snapshots.entries()) {
          const ran = yield* runAt(
            minutesAfter(10 * index),
            options(school, { source: recorded(snapshot) }),
          );

          assert.strictEqual(ran.outcome, "Published");
          seen.push((yield* idsOf(school, "Lesson")).has(mondayDe(school)));
        }

        expect(seen).toEqual(present);
      }),
    );

    it.effect("removes a closure only when two holiday reads in a row lack it", () =>
      Effect.gen(function* () {
        const school = "tiny-bridge";
        const bridge = ImportIds.closure(School.Id.make(school), bridgeDay.id);
        const seen: Array<boolean> = [];

        for (const [index, snapshot] of [
          withBridgeDay,
          TinySchool.corpus,
          TinySchool.corpus,
        ].entries()) {
          yield* runAt(minutesAfter(10 * index), options(school, { source: recorded(snapshot) }));
          seen.push((yield* idsOf(school, "Closure")).has(bridge));
        }

        expect(seen).toEqual([true, true, false]);
      }),
    );

    it.effect("removes every published date of a closure that two holiday reads lack", () =>
      Effect.gen(function* () {
        const school = "tiny-bridge-shrunk";
        const bridge = ImportIds.closure(School.Id.make(school), bridgeDay.id);
        const holidays = RecordedWebUntis.paths.appData;
        const longBridge = { ...bridgeDay, end: "2026-11-22" };

        const long = planted(TinySchool.corpus, holidays, (body) => {
          body.holidays = [...list(body.holidays), longBridge];
        });

        // A day bridge again, from an answer for another school year, which covers no closure.
        const shrunk = planted(TinySchool.corpus, holidays, (body) => {
          body.holidays = [...list(body.holidays), bridgeDay];
          object(body.currentSchoolYear).id = 11;
        });

        const seen: Array<boolean> = [];

        for (const [index, snapshot] of [
          long,
          shrunk,
          TinySchool.corpus,
          TinySchool.corpus,
        ].entries()) {
          yield* runAt(minutesAfter(10 * index), options(school, { source: recorded(snapshot) }));
          seen.push((yield* idsOf(school, "Closure")).has(bridge));
        }

        expect(seen).toEqual([true, true, true, false]);
      }),
    );

    it.effect("removes the labels of the weeks it reads once the profile gives them none", () =>
      Effect.gen(function* () {
        const school = "tiny-unlabelled";
        const labelled = options(school);
        const unlabelled = { ...labelled.profile, weekLabel: () => Option.none<string>() };

        yield* runAt(morning, labelled);
        const before = (yield* idsOf(school, "WeekLabel")).size;
        yield* runAt(minutesAfter(10), options(school, { profile: unlabelled }));

        expect([before, (yield* idsOf(school, "WeekLabel")).size]).toEqual([4, 0]);
      }),
    );

    it.effect("deletes nothing while the directory drops a class for less than two days", () =>
      Effect.gen(function* () {
        const school = "tiny-dropped";
        const source = recorded(throughJanuary(withoutClass111));
        yield* runAt(
          morning,
          options(school, { source: recorded(throughJanuary(TinySchool.corpus)) }),
        );

        const before = yield* lessonsOf(school);
        const second = yield* runAt(minutesAfter(10), options(school, { source }));
        const third = yield* runAt(minutesAfter(20), options(school, { source }));

        // Tuesday at 22:00 at the school, the last run before the bound.
        const tuesday = DateTime.add(morning, { days: 1, hours: 16 });
        const fourth = yield* runAt(tuesday, options(school, { source }));

        const fifth = yield* runAt(
          DateTime.add(tuesday, { minutes: 10 }),
          options(school, { source }),
        );

        const after = yield* lessonsOf(school);
        const ran = [second, third, fourth, fifth];

        expect({
          runs: ran.map(({ outcome, report }) => [outcome, report.unplanned.length]),
          removed: removedFrom(before, after),
        }).toEqual({ runs: ran.map(() => ["Published", 0]), removed: [] });
      }),
    );

    it.effect("publishes when the directory drops a class whose view fails", () =>
      Effect.gen(function* () {
        const school = "tiny-dropped-failing";
        yield* runAt(morning, options(school));

        const dropped = yield* runAt(
          minutesAfter(10),
          options(school, { source: recorded(withoutClass111, failingClass(111)) }),
        );

        expect([dropped.outcome, dropped.report.failures]).toEqual(["Published", {}]);
      }),
    );

    it.effect("from two days after the directory drops a class, lessons WebUntis removed go", () =>
      Effect.gen(function* () {
        // `12`'s Tuesday of W46 empties on Wednesday, 4 November, while `11.1`'s view answers.
        const emptied = planted(withoutClass111, entriesOf(112), (body) => {
          dayOf(body, "2026-11-10").gridEntries = [];
        });

        /** The dates of the lessons the runs of Wednesday remove. */
        const removedBy = Effect.fn("ImportRunTest.removedBy")(function* (
          school: string,
          wednesday: Corpus.Corpus,
        ) {
          const start = recorded(throughJanuary(TinySchool.corpus));
          yield* runAt(morning, options(school, { source: start }));
          const dropped = recorded(throughJanuary(withoutClass111));
          yield* runAt(minutesAfter(10), options(school, { source: dropped }));
          const before = yield* lessonsOf(school);

          for (const minutes of [0, 10]) {
            yield* runAt(
              DateTime.add(morning, { days: 2, minutes }),
              options(school, { source: recorded(throughJanuary(wednesday)) }),
            );
          }

          return removedFrom(before, yield* lessonsOf(school));
        });

        const unchanged = yield* removedBy("tiny-dropped-unchanged", withoutClass111);
        const changed = yield* removedBy("tiny-dropped-changed", emptied);

        const onTuesday = (dates: ReadonlyArray<string>) =>
          dates.filter((date) => date === "2026-11-10").length;

        // `11.1`'s own lessons from Wednesday on go in both, and `12`'s two of that Tuesday too.
        expect({
          dropped: unchanged.length > 0 && unchanged.every((date) => date >= "2026-11-04"),
          more: changed.length - unchanged.length,
          moreOnTuesday: onTuesday(changed) - onTuesday(unchanged),
        }).toEqual({ dropped: true, more: 2, moreOnTuesday: 2 });
      }),
    );

    it.effect(
      "an event entered by day reaches its students, and a lesson it moves leaves its slot",
      () =>
        Effect.gen(function* () {
          const school = School.Id.make("tiny-event-by-day");
          const sql = yield* SqlClient.SqlClient;
          const inSchool = (key: string) => ImportIds.course(school, thisYear, key);

          // `11.1` goes on a trip at 08:00 on 9 November, and its `DE` of that time moves to 15:15.
          const trip = planted(TinySchool.corpus, entriesOf(111), (body) => {
            const day = dayOf(body, "2026-11-09");
            const lesson = firstEntryOn(body, "2026-11-09");
            const event = object(structuredClone(lesson));

            Object.assign(event, { ids: [9002], position1: null, position2: null, position4: [] });
            lesson.duration = { start: "2026-11-09T15:15", end: "2026-11-09T16:35" };
            day.gridEntries = [event, ...list(day.gridEntries)];
          });

          yield* runAt(morning, options(school));
          yield* SchoolTesting.account("lena-event");
          const { notebook } = yield* Access.admit("lena-event", school, Option.none());
          yield* Access.enroll(notebook, Option.getOrThrow(yield* Schools.offered(school, 11)));

          // The lessons of the courses her Kurswahl names, on the day of the trip.
          const herDay = Effect.map(
            sql<{ readonly courseId: string; readonly start: number }>`
            select l.data->>'courseId' as "courseId", (l.data->>'start')::int / 60000 as start
            from sync_row e
              cross join jsonb_array_elements_text(e.data->'courseIds') as chosen (id)
              join sync_row l on l.tbl = 'Lesson' and l.data->>'courseId' = chosen.id
            where e.space_id = ${notebook} and e.tbl = 'Enrollment'
              and l.data->>'date' = '2026-11-09'
            order by start
          `,
            (rows) => rows.map(({ courseId, start }) => [courseId, start]),
          );

          const before = yield* herDay;

          // Twice, so the second one builds on what the first one kept.
          for (const minutes of [60, 70]) {
            const { outcome } = yield* runAt(
              minutesAfter(minutes),
              options(school, { nightly: false, source: recorded(trip) }),
            );

            expect(outcome).toBe("Published");
          }

          const moved = before.map((each) =>
            each[0] === inSchool("DE/11.1") ? [each[0], 915] : each,
          );

          expect(before).toContainEqual([inSchool("DE/11.1"), 480]);
          expect(yield* herDay).toEqual(
            [[inSchool("?/11.1"), 480], ...moved].toSorted((a, b) => Number(a[1]) - Number(b[1])),
          );
        }),
    );

    it.effect("a daytime run on a re-planned week creates no course and keeps every choice", () =>
      Effect.gen(function* () {
        const school = School.Id.make("tiny-replanned");
        const writer = yield* SyncWriter.Service;

        // `11.1`'s Monday `DE` of W46 becomes an `MA-E` group no nightly run has seen.
        const replanned = planted(TinySchool.corpus, entriesOf(111), (body) => {
          const subject = object(
            object(list(firstEntryOn(body, "2026-11-09").position2)[0]).current,
          );

          subject.shortName = "MA-E";
          subject.longName = "Mathematik E";
          subject.displayName = "Mathematik E";
        });

        yield* runAt(morning, options(school));
        yield* SchoolTesting.account("lena-replanned");
        const { notebook } = yield* Access.admit("lena-replanned", school, Option.none());
        const offered = yield* Schools.offered(school, 11);
        const choice = Option.getOrThrow(offered);
        yield* Access.enroll(notebook, choice);

        const daytime = yield* runAt(
          minutesAfter(60),
          options(school, { nightly: false, source: recorded(replanned) }),
        );

        const kept = yield* Effect.exit(
          writer.write(
            notebook,
            Enrollment.set.writes,
            Enrollment.set.run({ notebook, ...choice }),
          ),
        );

        const status = yield* Schools.importStatus(school);

        expect({
          daytime: [daytime.outcome, daytime.report.unattributed],
          courses: [
            daytime.report.rows.Course?.written,
            daytime.report.rows.CourseOffering?.written,
          ],
          // Asked on the layer's clock, the choice is the invented school's term, whatever the day.
          choice: [choice.termId, choice.courseIds.length],
          kept: Exit.isSuccess(kept),
          coveredUntil: Option.map(status, ({ coveredUntil }) => CivilTime.format(coveredUntil)),
        }).toEqual({
          daytime: ["Published", 1],
          courses: [0, 0],
          choice: ["2026-1", 6],
          kept: true,
          // The daytime run covers nothing past the day it couldn't attribute an entry of, and
          // the days the nightly run covered still stand.
          coveredUntil: Option.some("2026-11-29"),
        });
      }),
    );

    // As beta's first night after `filings` came: its parallel groups were a course each from the
    // start, and no course it offers is without a lesson.
    it.effect("the first night on a checkpoint without filings changes no row", () =>
      Effect.gen(function* () {
        const school = "tiny-without-filings";
        const sql = yield* SqlClient.SqlClient;
        const source = recorded(throughJanuary(withParallelMaE()));

        yield* runAt(morning, options(school, { source }));
        yield* sql`
          update import_school set previous = previous - 'filings' where school_id = ${school}
        `;

        const night = yield* runAt(minutesAfter(10), options(school, { source }));

        const [filed] = yield* sql<{ readonly courses: number }>`
          select count(distinct filing->>'courseId')::int as courses
          from import_school, jsonb_array_elements(previous->'filings') filing
          where school_id = ${school}
        `;

        expect({ outcome: night.outcome, changed: changed(night), filed }).toEqual({
          outcome: "Published",
          changed: {},
          // Every course of the invented school with a teacher, the parallel group's too.
          filed: { courses: 14 },
        });
      }),
    );

    // A Kurswahl names a course by its id, so a night that files its lessons under another course
    // would leave the student without the subject.
    it.effect.each([
      {
        name: "a second group in one slot of the window",
        school: "tiny-odd-slot",
        before: TinySchool.corpus,
        after: withParallelMaE(["2026-11-23"]),
        chosen: "MA-E/12",
        shared: 0,
      },
      {
        name: "a second group for good",
        school: "tiny-second-group",
        before: TinySchool.corpus,
        after: withParallelMaE(["2026-11-16", "2026-11-23"]),
        chosen: "MA-E/12",
        shared: 1,
      },
      {
        name: "a new teacher of one of two parallel groups",
        school: "tiny-new-teacher",
        before: withParallelMaE(),
        after: withNewTeacher(withParallelMaE()),
        chosen: "MA-E/12/LC",
        shared: 0,
      },
    ])("$name leaves a chosen course its lessons", ({ school: name, before, after, ...of }) =>
      Effect.gen(function* () {
        const school = School.Id.make(name);
        const sql = yield* SqlClient.SqlClient;

        yield* runAt(morning, options(school, { source: recorded(throughJanuary(before)) }));
        yield* SchoolTesting.account(name);
        const { notebook } = yield* Access.admit(name, school, Option.none());
        const offered = Option.getOrThrow(yield* Schools.offered(school, 12));
        const course = ImportIds.course(school, thisYear, of.chosen);

        yield* Access.enroll(notebook, { ...offered, courseIds: [course] });

        /** The slots of the lessons the notebook's courses hold from 3 November on. */
        const plan = Effect.map(
          sql<{ readonly slot: string }>`
            select distinct (r.data->>'date') || ' ' || (r.data->>'start') as slot
            from sync_row r join space s on s.id = r.space_id
            join sync_row e on e.space_id = ${notebook} and e.tbl = 'Enrollment'
              and e.data->'courseIds' ? s.key
            where s.parent_id = ${school} and r.tbl = 'Lesson' and r.data is not null
              and r.data->>'date' >= '2026-11-03'
            order by slot
          `,
          (rows) => rows.map(({ slot }) => slot),
        );

        const chosenFor = yield* plan;
        const source = recorded(throughJanuary(after));
        const outcomes = [];

        // A night, and the days after it, which confirm what is gone.
        for (const [minutes, nightly] of [
          [24 * 60, true],
          [24 * 60 + 60, false],
          [24 * 60 + 120, false],
        ] as const) {
          const ran = yield* runAt(minutesAfter(minutes), options(school, { nightly, source }));

          outcomes.push(ran.outcome);
        }

        expect({
          outcomes,
          plan: yield* plan,
          any: chosenFor.length > 0,
          counts: yield* ImportCommand.chosenCourses(school, "2026-11-03"),
          // Past the recording's last lesson, as for a course that ended.
          ended: (yield* ImportCommand.chosenCourses(school, "2026-12-01")).empty,
          // The notebook chose nothing for the 2. Halbjahr, so its last choice still counts.
          february: (yield* ImportCommand.chosenCourses(school, "2027-02-10")).chosen,
        }).toEqual({
          outcomes: ["Published", "Published", "Published"],
          plan: chosenFor,
          any: true,
          counts: { chosen: 1, empty: 0, emptyIn: 0, shared: of.shared, sharedIn: of.shared },
          ended: 1,
          february: 1,
        });
      }),
    );

    it.effect(
      "a crash inside the publish leaves rows, previous and the checkpoint as they were",
      () =>
        Effect.gen(function* () {
          const school = "tiny-crash";
          yield* runAt(morning, options(school));
          const before = { rows: yield* published(school), checkpoint: yield* checkpoint(school) };
          const writer = yield* SyncWriter.Service;

          const crashing = SyncWriter.Service.of({
            ...writer,
            reconcile: (space, table, rows, reconcileOptions) =>
              table.name === "Lesson"
                ? Effect.die("a crash in the middle of a publish")
                : writer.reconcile(space, table, rows, reconcileOptions),
          });

          const crashed = yield* runAt(
            minutesAfter(40),
            options(school, { source: recorded(movedMondayDe) }),
          ).pipe(Effect.provideService(SyncWriter.Service, crashing));

          expect({
            crashed: [crashed.outcome, crashed.report.failure],
            after: { rows: yield* published(school), checkpoint: yield* checkpoint(school) },
            runs: (yield* outcomes(school)).map(({ outcome }) => outcome),
          }).toEqual({
            crashed: ["Failed", "Defect"],
            after: before,
            runs: ["Published", "Failed"],
          });
        }),
    );

    it.effect("a run that another checkpoint landed before rolls back", () =>
      Effect.gen(function* () {
        const school = "tiny-superseded";
        const sql = yield* SqlClient.SqlClient;
        yield* runAt(morning, options(school));
        const rows = yield* published(school);
        const reading = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();

        const run = yield* Effect.forkChild(
          runAt(
            minutesAfter(40),
            options(school, { source: recorded(movedMondayDe, held(reading, release)) }),
          ),
        );

        yield* Deferred.await(reading);
        // As a run would whose lease passed while this one read.
        yield* sql`update import_school set revision = revision + 1 where school_id = ${school}`;
        yield* Deferred.succeed(release, undefined);
        const ran = yield* Fiber.join(run);

        expect({
          outcome: ran.outcome,
          rows: yield* published(school),
          revision: (yield* checkpoint(school))?.revision,
        }).toEqual({ outcome: "Superseded", rows, revision: 2 });
      }),
    );

    it.effect("a run whose reservation waits past its lease reads nothing and times out", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const school = School.Id.make("tiny-late");
        const holding = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const connected = yield* Ref.make(false);

        // Another reservation keeps the budget's lock, as a slow commit would.
        const other = yield* Effect.forkChild(
          sql.withTransaction(
            ImportRun.reserve({
              school,
              date: ImportTesting.today,
              nightly: false,
              maximum: 1,
              startedAt: morning,
            }).pipe(
              Effect.tap(() => Deferred.succeed(holding, undefined)),
              Effect.tap(() => Deferred.await(release)),
            ),
          ),
        );

        yield* Deferred.await(holding);
        const clock = yield* TestClock.make();

        const source = () =>
          Ref.set(connected, true).pipe(
            Effect.andThen(Effect.die("a connection")),
            Layer.effect(WebUntisClient),
          );

        const run = yield* Effect.forkChild(
          ImportRun.run(options(school, { source })).pipe(
            ImportTesting.at(morning),
            Effect.provideService(Clock.Clock, clock),
          ),
        );

        yield* DatabaseTesting.someoneWaits;
        yield* clock.adjust("6 minutes");
        yield* Deferred.succeed(release, undefined);
        yield* Fiber.join(other);
        const ran = yield* Fiber.join(run);

        const rows = yield* sql<{ readonly outcome: string | null; readonly sent: number }>`
          select outcome, sent from import_run
          where id = ${Option.getOrElse(ran.run, () => "")}::uuid
        `;

        expect({ outcome: ran.outcome, rows, connected: yield* Ref.get(connected) }).toEqual({
          outcome: "TimedOut",
          rows: [{ outcome: "TimedOut", sent: 0 }],
          connected: false,
        });
      }),
    );

    it.effect("a pause waits for the run that reads, and no run starts after it", () =>
      Effect.gen(function* () {
        const school = School.Id.make("tiny-paused");
        const reading = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();

        const run = yield* Effect.forkChild(
          runAt(
            morning,
            options(school, { source: recorded(TinySchool.corpus, held(reading, release)) }),
          ),
        );

        yield* Deferred.await(reading);

        // The pause looks at the lease every second of a clock of its own, which the test moves.
        const clock = yield* TestClock.make();

        const pause = yield* Effect.forkChild(
          Lease.pause(school, "live-test-a").pipe(Effect.provideService(Clock.Clock, clock)),
        );

        const leased = Lease.drained(school).pipe(
          Effect.map((drained) => !drained),
          ImportTesting.at(minutesAfter(1)),
        );

        const waiting: Array<boolean> = [];

        for (let look = 0; look < 3; look++) {
          yield* clock.adjust("1 second");
          waiting.push((yield* leased) && pause.pollUnsafe() === undefined);
        }

        yield* Deferred.succeed(release, undefined);
        const ran = yield* Fiber.join(run);

        // Its next look finds the lease gone.
        while (pause.pollUnsafe() === undefined) {
          yield* clock.adjust("1 second");
          yield* leased;
        }

        yield* Fiber.join(pause);
        const after = yield* runAt(minutesAfter(10), options(school));
        const second = yield* Effect.flip(Lease.pause(school, "live-test-b"));
        const other = yield* Effect.flip(Lease.resume(school, "live-test-b"));
        yield* Lease.resume(school, "live-test-a");
        const resumed = yield* runAt(minutesAfter(20), options(school));

        expect({
          waiting,
          ran: ran.outcome,
          after: after.outcome,
          second: second._tag,
          other: other._tag,
          resumed: resumed.outcome,
        }).toEqual({
          waiting: [true, true, true],
          ran: "Published",
          after: "Paused",
          second: "Lease.PausedByOther",
          other: "Lease.NotPausedBy",
          resumed: "Published",
        });
      }),
    );

    it.effect("a pause its owner resumed while it waited fails", () =>
      Effect.gen(function* () {
        const school = School.Id.make("tiny-resumed");
        const reading = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();

        const run = yield* Effect.forkChild(
          runAt(
            morning,
            options(school, { source: recorded(TinySchool.corpus, held(reading, release)) }),
          ),
        );

        yield* Deferred.await(reading);
        const clock = yield* TestClock.make();

        const pause = yield* Lease.pause(school, "live-test-a").pipe(
          Effect.provideService(Clock.Clock, clock),
          Effect.flip,
          Effect.forkChild,
        );

        const leased = Lease.drained(school).pipe(ImportTesting.at(minutesAfter(1)));

        // The pause is written before it waits, so the resume finds it.
        while (
          yield* Lease.resume(school, "live-test-a").pipe(
            Effect.as(false),
            Effect.orElseSucceed(() => true),
          )
        ) {
          yield* leased;
        }

        yield* Deferred.succeed(release, undefined);
        yield* Fiber.join(run);

        while (pause.pollUnsafe() === undefined) {
          yield* clock.adjust("1 second");
          yield* leased;
        }

        expect((yield* Fiber.join(pause))._tag).toBe("Lease.NotPausedBy");
      }),
    );

    it.effect("clears a lease only for the claim that took it", () =>
      Effect.gen(function* () {
        const school = School.Id.make("tiny-lease");
        const first = yield* Lease.claim(school);
        yield* Lease.release(school, "00000000-0000-4000-8000-000000000000");
        const busy = yield* Effect.flip(Lease.claim(school));
        yield* Lease.release(school, first.owner);
        const second = yield* Lease.claim(school);

        expect([busy._tag, second.owner === first.owner]).toEqual(["Lease.Busy", false]);
      }),
    );

    it.effect("two reservations racing for the day's last requests can't both pass", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const school = School.Id.make("tiny-budget");

        const reserve = (maximum: number) =>
          ImportRun.reserve({
            school,
            date: ImportTesting.today,
            nightly: false,
            maximum,
            startedAt: morning,
          });

        yield* reserve(ImportRun.dailyCap - 26);
        const holding = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();

        // The first keeps its transaction open after its reservation, as a slow commit would.
        const first = yield* Effect.forkChild(
          sql.withTransaction(
            reserve(26).pipe(
              Effect.tap(() => Deferred.succeed(holding, undefined)),
              Effect.tap(() => Deferred.await(release)),
            ),
          ),
        );

        yield* Deferred.await(holding);
        const second = yield* Effect.forkChild(reserve(26));

        // Without the budget's lock the second runs through, and the check fails on `blocked`.
        const blocked = yield* Effect.raceFirst(
          Effect.as(DatabaseTesting.someoneWaits, true),
          Effect.as(Fiber.await(second), false),
        );

        yield* Deferred.succeed(release, undefined);

        expect({
          blocked,
          first: (yield* Fiber.join(first)).fits,
          second: (yield* Fiber.join(second)).fits,
          over: (yield* runAt(morning, options(school, { maximum: 1 }))).outcome,
        }).toEqual({ blocked: true, first: true, second: false, over: "OverBudget" });
      }),
    );

    it.effect("stores no student's name or unknown field, and the stored reads import alike", () =>
      Effect.gen(function* () {
        const school = School.Id.make("tiny-stored");
        const sql = yield* SqlClient.SqlClient;

        const student = {
          type: "STUDENT",
          status: "REGULAR",
          shortName: "S1",
          longName: "Schüler 1",
          displayName: "Schüler 1",
          displayNameLabel: "Schüler 1",
        };

        // A student in the class directory and in a lesson's position, and a field without a rule.
        const named = planted(
          planted(TinySchool.corpus, RecordedWebUntis.paths.filter(10, "CLASS"), (body) => {
            body.students = [
              {
                student: {
                  id: 509,
                  shortName: "S9",
                  longName: "Schüler 9",
                  displayName: "Schüler 9",
                },
                classes: [],
                assignmentGroups: [],
                imageUrl: null,
              },
            ];
          }),
          entriesOf(111),
          (body) => {
            const entry = firstEntryOn(body, "2026-11-11");

            entry.position4 = [...list(entry.position4), { current: student, removed: null }];
            entry.secretNote = "Schüler 2";
            entry.status = "CHANGED";
            entry.substitutionText = "Herr Beispiel fehlt";
          },
        );

        // The same lesson in a student's own view, whose text names the student.
        const namedInOwnView = planted(
          named,
          RecordedWebUntis.paths.entries(10, "STUDENT", 501),
          (body) => {
            firstEntryOn(body, "2026-11-11").lessonText = "Nachschreiben Lena Muster";
          },
        );

        const { profile } = options(school);

        const ran = yield* runAt(
          morning,
          options(school, {
            profile: { ...profile, readsExams: true },
            source: recorded(namedInOwnView),
          }),
        );

        const bodies = yield* sql<{ readonly body: string }>`
          select body::text as body from source_version where school_id = ${school}
        `;

        const text = bodies.map(({ body }) => body).join("\n");

        const [directory] = yield* sql<{ readonly students: number }>`
          select jsonb_array_length(body->'students') as students from source_version
          where school_id = ${school} and path = ${RecordedWebUntis.paths.filter(10, "CLASS")}
        `;

        // The list holds every pupil's exams, and the import asks only for course, class and teacher.
        const [exams] = yield* sql<{ readonly exams: number; readonly students: number }>`
          select count(*)::int as exams, sum(jsonb_array_length(exam->'students'))::int as students
          from source_version, jsonb_array_elements(body->'exams') as exam
          where school_id = ${school} and path = ${RecordedWebUntis.paths.exams(10)}
        `;

        const kept = (yield* checkpoint(school))?.previous ?? "";
        const stored = yield* SourceStore.recording(school);
        const fromStore = yield* ImportTesting.naive({ ...named, reads: stored });
        const fromRaw = yield* ImportTesting.naive(named);

        expect({
          outcome: ran.outcome,
          drift: ran.report.drift,
          // Students stay in the students' own directory, which this plan doesn't read.
          directoryStudents: directory?.students,
          exams,
          // Both keep only stock phrases, as rows do.
          freeText: [text.includes("Herr Beispiel"), kept.includes("Herr Beispiel")],
          // The exam's students, the account's own name, and the planted ones.
          names: ["Schüler", '"S1"', '"S4"', '"S9"', "Konto A", "secretNote", "Lena"].filter(
            (name) => text.includes(name),
          ),
        }).toEqual({
          outcome: "Published",
          drift: ["<year>/entries/CLASS/<id> days[].gridEntries[].secretNote"],
          directoryStudents: 0,
          exams: { exams: 1, students: 0 },
          freeText: [false, false],
          names: [],
        });

        // A text no row shows isn't the school's own any more, and neither reaches a row.
        const [shown, expected] = [fromStore, fromRaw].map(({ result }) => ({
          ...result,
          lessons: result.lessons.map((lesson) =>
            Projection.withStockPhrase(TinySchool.profile, lesson),
          ),
        }));

        assert.deepStrictEqual(shown, expected);
      }),
    );

    it.effect("a live run after a dark one publishes no lesson before its own day", () =>
      Effect.gen(function* () {
        const school = "tiny-dark-monday";
        const sql = yield* SqlClient.SqlClient;
        const dark = { ...options(school).profile, publish: false };
        const source = recorded(throughJanuary(TinySchool.corpus));
        yield* runAt(morning, options(school, { profile: dark, source }));

        const tuesday = yield* runAt(
          DateTime.add(morning, { days: 1 }),
          options(school, { source }),
        );

        const [monday] = yield* sql<{ readonly lessons: number }>`
          select count(*)::int as lessons from sync_row r join space s on s.id = r.space_id
          where s.parent_id = ${school} and r.tbl = 'Lesson' and r.data->>'date' = '2026-11-02'
        `;

        expect([tuesday.outcome, monday?.lessons]).toEqual(["Published", 0]);
      }),
    );

    // 3 December is day 29 after 4 November, whose lessons hold an Entfall. Each row runs where the
    // school's date is a day ahead of UTC's, and Auckland's also of Berlin's.
    it.effect.each([
      { school: "tiny-kept-berlin", zone: "Europe/Berlin", at: "2026-12-02T23:30:00Z" },
      { school: "tiny-kept-auckland", zone: "Pacific/Auckland", at: "2026-12-02T12:00:00Z" },
    ])(
      "on 3 December in $zone, removes 4 November's lessons and keeps 5 November's",
      ({ school, zone, at }) =>
        Effect.gen(function* () {
          const tiny = options(school).profile;
          const timeZone = CivilTime.TimeZone.make(zone);
          const profile = { ...tiny, school: { ...tiny.school, timeZone } };
          const source = recorded(throughJanuary(TinySchool.corpus));
          yield* runAt(morning, options(school, { profile, source }));
          const before = yield* lessonDays(school);
          const later = yield* runAt(DateTime.makeUnsafe(at), options(school, { profile, source }));
          const after = yield* lessonDays(school);

          expect({
            outcome: later.outcome,
            removed: before.filter((day) => !after.includes(day)),
            first: after[0],
          }).toEqual({
            outcome: "Published",
            removed: ["2026-11-02", "2026-11-03", "2026-11-04"],
            first: "2026-11-05",
          });
        }),
    );

    // Both nights' windows lie within the recording, whose student views end on 29 November.
    it.effect.each([
      { name: "the store kept of the week before", lost: false, days: 5 },
      // One student's stored day without its school day can't be read completely.
      { name: "the store kept read completely", lost: true, days: 5 },
    ])("a night judges with the students' views $name", ({ lost, days }) =>
      Effect.gen(function* () {
        const school = School.Id.make(lost ? "tiny-earlier-lost" : "tiny-earlier");
        const sql = yield* SqlClient.SqlClient;
        yield* runAt(DateTime.subtract(morning, { days: 7 }), options(school));

        if (lost) {
          yield* sql`
            update source_version set body = jsonb_set(body, '{days}', '[]')
            where school_id = ${school} and day = '2026-10-27'
              and path = ${RecordedWebUntis.paths.entries(10, "STUDENT", 501)}
          `;
        }

        yield* runAt(morning, options(school));

        const earlier = (yield* selfChecks(school)).map((check) =>
          check._tag === "Measured" ? check.earlier : check.reason,
        );

        expect(earlier).toEqual([
          { days: 0, students: 0 },
          { days, students: 8 },
        ]);
      }),
    );

    it.effect(
      "a device learns that the school wrote beside a lesson, and that it took it back",
      () =>
        Effect.gen(function* () {
          const school = School.Id.make("tiny-other-text");
          const words = "Arbeitsblätter liegen im Raum";

          const cancelled = (text: string | null) =>
            recorded(
              planted(TinySchool.corpus, entriesOf(111), (body) => {
                const entry = firstEntryOn(body, "2026-11-09");

                entry.status = "CANCELLED";
                entry.substitutionText = text;

                // Beside a lesson that takes place they are counted and mark nothing.
                if (text !== null) firstEntryOn(body, "2026-11-10").notesAll = text;
              }),
            );

          const first = yield* runAt(morning, options(school, { source: cancelled(words) }));
          yield* SchoolTesting.account("lena-other-text");
          const { notebook } = yield* Access.admit("lena-other-text", school, Option.none());
          const offered = yield* Schools.offered(school, 11);
          yield* Access.enroll(notebook, Option.getOrThrow(offered));

          const before = yield* pullOnce("lena-other-text", []);
          const cursors = before.patches.map(({ space, to }) => ({ space, version: to }));
          const rows = yield* published(school);
          const kept = (yield* checkpoint(school))?.previous ?? "";

          const second = yield* runAt(
            minutesAfter(10),
            options(school, { source: cancelled(null) }),
          );

          const after = yield* pullOnce("lena-other-text", cursors);

          const marks = (response: typeof before) =>
            response.patches.flatMap(({ ops }) =>
              ops.flatMap(({ tbl, row }) => {
                const lesson =
                  tbl === "Lesson" && row._tag === "Readable"
                    ? decodeMarked(row.data)
                    : Option.none();

                return Option.isSome(lesson) && lesson.value.date === "2026-11-09"
                  ? [[lesson.value.status, lesson.value.hasOtherText]]
                  : [];
              }),
            );

          expect({
            counted: [first.report.otherTexts, second.report.otherTexts],
            notes: [first, second].map(({ report }) => report.writtenBeside?.fields.notesAll),
            before: marks(before).filter(([status]) => status === "Cancelled"),
            // The run writes that one lesson, and the phone's next pull brings it.
            written: changed(second),
            after: marks(after),
            holdsWords: [...rows, kept].some((each) => each.includes("Arbeitsblätter")),
          }).toEqual({
            counted: [2, 1],
            notes: [
              { changed: 0, planned: 1, fullWeeks: 0 },
              { changed: 0, planned: 0, fullWeeks: 0 },
            ],
            before: [["Cancelled", true]],
            written: { Lesson: { written: 1, removed: 0 } },
            after: [["Cancelled", undefined]],
            holdsWords: false,
          });
        }),
    );

    it.effect("a device offline for six weeks loses the lessons more than 28 days past", () =>
      Effect.gen(function* () {
        const school = School.Id.make("tiny-offline");
        const source = recorded(throughJanuary(TinySchool.corpus));
        yield* runAt(morning, options(school, { source }));
        yield* SchoolTesting.account("lena-offline");
        const { notebook } = yield* Access.admit("lena-offline", school, Option.none());
        const offered = yield* Schools.offered(school, 11);
        yield* Access.enroll(notebook, Option.getOrThrow(offered));

        const first = yield* pullOnce("lena-offline", []);
        const held = lessonOps(first);
        const cursors = first.patches.map(({ space, to }) => ({ space, version: to }));

        // 14 December less 28 days.
        const expired = held.flatMap(({ key, date }) =>
          Option.exists(date, (row) => row.date < "2026-11-16") ? [key] : [],
        );

        const later = yield* runAt(
          DateTime.add(morning, { days: 42 }),
          options(school, { source }),
        );

        const second = lessonOps(yield* pullOnce("lena-offline", cursors));

        expect({
          outcome: later.outcome,
          // Her phone held lessons on both sides of the cutoff.
          held: [expired.length > 0, expired.length < held.length],
          second: second.map(({ key, tag }) => `${key} ${tag}`).toSorted(),
        }).toEqual({
          outcome: "Published",
          held: [true, true],
          second: expired.map((key) => `${key} Deleted`).toSorted(),
        });
      }),
    );

    // A dark import's checkpoint is the only copy of the lessons it read.
    it.effect(
      "a sweep during a pause leaves no lesson more than 28 days past in the checkpoint",
      () =>
        Effect.gen(function* () {
          const school = School.Id.make("tiny-swept");
          const dark = { ...options(school).profile, publish: false };
          yield* runAt(morning, options(school, { profile: dark }));
          yield* ImportTesting.at(morning)(Lease.pause(school, "retention-test"));
          const before = yield* checkpointDays(school);
          // 03:00 in Berlin on 3 December, so 5 November is the oldest day kept.
          const slot = DateTime.makeUnsafe("2026-12-03T02:00:00Z");
          yield* RetentionSweep.sweepDue.pipe(ImportTesting.at(slot));
          const after = yield* checkpointDays(school);

          expect({
            held: before.days.includes("2026-11-05"),
            dropped: before.days.filter((day) => !after.days.includes(day)),
            first: after.days[0],
            revision: after.revision === before.revision,
          }).toEqual({
            held: true,
            dropped: ["2026-11-02", "2026-11-03", "2026-11-04"],
            first: "2026-11-05",
            revision: true,
          });
        }),
    );

    // The store files a read under what was asked for, so the pupils would lie there as teachers.
    it.effect.each([
      {
        asked: "TEACHER",
        answered: "STUDENT",
        outcome: "Incomplete",
        checks: [],
      },
      {
        asked: "STUDENT",
        answered: "TEACHER",
        outcome: "Published",
        checks: ["SourceStore.Unstorable"],
      },
    ] as const)("refuses the $answered directory for the $asked one", (each) =>
      Effect.gen(function* () {
        const school = `tiny-directory-${each.asked.toLowerCase()}`;
        const sql = yield* SqlClient.SqlClient;

        const mixedUp = (client: Client): Client => ({
          ...client,
          timetable: {
            ...client.timetable,
            getFilter: (input) =>
              client.timetable.getFilter(
                input.resourceType === each.asked
                  ? { ...input, resourceType: each.answered }
                  : input,
              ),
          },
        });

        const source = recorded(TinySchool.corpus, mixedUp);
        const ran = yield* runAt(morning, options(school, { source }));

        const stored = yield* sql<{ readonly path: string }>`
          select path from source_version
          where school_id = ${school} and (
            path like ${`%filter-${each.asked}`}
            or (path like '%/filter-%' and jsonb_array_length(body->'students') > 0)
          )
        `;

        expect({
          outcome: ran.outcome,
          checks: (yield* selfChecks(school)).map((check) =>
            check._tag === "Measured" ? "measured" : check.reason,
          ),
          stored,
        }).toEqual({ outcome: each.outcome, checks: each.checks, stored: [] });
      }),
    );

    // Until the school has signed, say. What the check kept of the students goes with it.
    it.effect(
      "a profile that reads no student's view asks for no student and warns of nothing",
      () =>
        Effect.gen(function* () {
          const school = "tiny-no-views";
          const sql = yield* SqlClient.SqlClient;
          yield* runAt(DateTime.subtract(morning, { days: 7 }), options(school));
          const { lines } = yield* TelemetryTesting.Captured;
          const before = lines.length;
          const { profile } = options(school);
          const off = options(school, { profile: { ...profile, studentViewLevels: [] } });
          const ran = yield* runAt(morning, off);

          const [kept] = yield* sql<{ readonly kurswahl: number; readonly views: number }>`
          select jsonb_array_length(kurswahl) as kurswahl,
            (select count(*)::int from source_version
              where school_id = ${school} and path like '%/entries/STUDENT/%'
                and observed_at = ${DateTime.toDateUtc(morning)}) as views
          from import_school where school_id = ${school}
        `;

          expect({
            outcome: ran.outcome,
            reads: Object.keys(ran.report.reads).filter((read) => read.includes("STUDENT")),
            checks: (yield* selfChecks(school)).map((check) =>
              check._tag === "Measured" ? "measured" : check.reason,
            ),
            kept,
            warned: lines.slice(before).filter((line) => line.includes('"level":"WARN"')),
          }).toEqual({
            outcome: "Published",
            reads: [],
            checks: ["measured", SelfCheck.off],
            kept: { kurswahl: 0, views: 0 },
            warned: [],
          });
        }).pipe(Effect.provide(TelemetryTesting.layer)),
    );

    /** The school's exams as devices have them: the id and the row, `-` for a removed one. */
    const examsOf = (school: string) =>
      Effect.map(published(school), (lines) =>
        lines.flatMap((line) => {
          const [, id = "", row = ""] = / Exam (?<id>\S+) (?<row>.*)$/u.exec(line) ?? [];

          return id === "" ? [] : [{ id, row }];
        }),
      );

    // The exam is on 9 November, so it is ahead of both runs, by day and by night.
    it.effect(
      "a profile that stops reading WebUntis's list replaces its exams at once by those of the timetables",
      () =>
        Effect.gen(function* () {
          const school = "tiny-no-list";
          const sql = yield* SqlClient.SqlClient;
          const corpus = throughJanuary(TinySchool.corpus);
          const lastWeek = DateTime.subtract(morning, { days: 7 });
          const { profile } = options(school);

          const listed = options(school, {
            profile: { ...profile, readsExams: true },
            source: recorded(corpus),
          });

          yield* runAt(lastWeek, listed);
          const before = yield* examsOf(school);

          const lists = Effect.map(
            sql<{ readonly versions: number }>`
              select count(*)::int as versions from source_version
              where school_id = ${school} and path = ${RecordedWebUntis.paths.exams(10)}
            `,
            ([row]) => row?.versions,
          );

          const off = options(school, {
            source: recorded(corpus, (client) => ({
              ...client,
              exams: { ...client.exams, list: () => Effect.die("the exams were asked for") },
            })),
          });

          const byDay = yield* runAt(DateTime.add(lastWeek, { hours: 3 }), {
            ...off,
            nightly: false,
          });

          const after = yield* examsOf(school);
          const byNight = yield* runAt(morning, off);
          const later = { exams: yield* examsOf(school), lists: yield* lists };
          const checks = yield* selfChecks(school);

          // The same nights at a school whose list is read.
          const other = "tiny-with-list";

          const otherListed = {
            ...listed,
            profile: { ...listed.profile, id: School.Id.make(other) },
          };

          yield* runAt(lastWeek, otherListed);
          yield* runAt(morning, otherListed);
          const likeOther = yield* selfChecks(other);

          yield* runAt(DateTime.add(morning, { days: 36 }), off);

          expect({
            before: before.map(({ id }) => id),
            // The same course, day, time and kind, once.
            after: after.filter(({ row }) => row !== "-").map(({ row }) => row),
            gone: after.filter(({ row }) => row === "-").map(({ id }) => id),
            ran: [byDay, byNight].map(({ outcome, report }) => ({
              outcome,
              asked: Object.keys(report.reads).filter((read) => read.includes("exams")),
              unplanned: report.unplanned,
              failures: report.failures,
            })),
            later,
            aged: yield* lists,
            checks,
          }).toEqual({
            before: ["exam-901"],
            after: before.map(({ row }) => row),
            gone: ["exam-901"],
            ran: [byDay, byNight].map(() => ({
              outcome: "Published",
              asked: [],
              unplanned: [],
              failures: {},
            })),
            later: { exams: after, lists: 1 },
            aged: 0,
            checks: likeOther,
          });

          // The upper school's courses with a subject, of which one writes in this Halbjahr.
          const [none, ...some] = yield* ImportCommand.examsByCourse(
            School.Id.make(school),
            "2026-11-03",
          );

          expect([none > 1, some]).toEqual([true, [1, 0, 0, 0, 0]]);
        }),
    );

    // Nothing has confirmed it since, so it may be cancelled by now.
    it.effect("a first publish shows no exam that only dark runs saw", () =>
      Effect.gen(function* () {
        const school = "tiny-dark-exam";
        const { profile } = options(school);
        const corpus = throughJanuary(TinySchool.corpus);

        const dark = yield* runAt(
          morning,
          options(school, {
            profile: { ...profile, publish: false },
            source: recorded(corpus),
          }),
        );

        const seen = (yield* checkpoint(school))?.previous.includes('"kind": "Klausur"');

        const withoutExam = planted(corpus, entriesOf(112), (body) => {
          firstEntryOn(body, "2026-11-09").type = "NORMAL_TEACHING_PERIOD";
        });

        const live = yield* runAt(
          DateTime.add(morning, { days: 1 }),
          options(school, { source: recorded(withoutExam) }),
        );

        expect({
          outcomes: [dark.outcome, live.outcome],
          seen,
          exams: yield* examsOf(school),
          kept: (yield* checkpoint(school))?.previous.includes('"kind": "Klausur"'),
        }).toEqual({ outcomes: ["Dark", "Published"], seen: true, exams: [], kept: false });
      }),
    );

    it.effect("switched off, the first run drops the kept Kurswahlen, however it ends", () =>
      Effect.gen(function* () {
        const school = "tiny-off-incomplete";
        const sql = yield* SqlClient.SqlClient;

        const kept = Effect.map(
          sql<{ readonly kurswahl: number }>`
            select jsonb_array_length(kurswahl) as kurswahl from import_school
            where school_id = ${school}
          `,
          ([row]) => row?.kurswahl,
        );

        yield* runAt(DateTime.subtract(morning, { days: 7 }), options(school));
        const before = yield* kept;
        const { profile } = options(school);

        const ran = yield* runAt(
          morning,
          options(school, {
            nightly: false,
            profile: { ...profile, studentViewLevels: [] },
            source: recorded(withoutView111),
          }),
        );

        expect([before, ran.outcome, yield* kept]).toEqual([8, "Incomplete", 0]);
      }),
    );

    it.effect("a run whose teachers' directory changed keeps none older than 35 days", () =>
      Effect.gen(function* () {
        const school = School.Id.make("tiny-directory");
        const sql = yield* SqlClient.SqlClient;
        const corpus = throughJanuary(TinySchool.corpus);
        yield* runAt(morning, options(school, { source: recorded(corpus) }));
        const changed = options(school, { source: recorded(corpus, shorterDirectory) });
        const ran = yield* runAt(DateTime.add(morning, { days: 36 }), changed);

        const kept = yield* sql<{ readonly observed: string }>`
          select to_char(observed_at at time zone 'UTC', 'YYYY-MM-DD') as observed
          from source_version
          where school_id = ${school} and path = ${RecordedWebUntis.paths.filter(10, "TEACHER")}
        `;

        expect([ran.outcome, kept.map(({ observed }) => observed)]).toEqual([
          "Published",
          ["2026-12-08"],
        ]);
      }),
    );

    // WebUntis answers with every pupil of the school, whichever years the import reads. The night
    // needs the list for itself only.
    it.effect.each([
      { name: "whose lessons nobody reads", gradeLevels: [11, 12, 13] as const, lessons: false },
      { name: "whose lessons a run reads", gradeLevels: [8, 11, 12, 13] as const, lessons: true },
    ])("keeps no students' directory, nor a pupil below the self-check's years $name", (each) =>
      Effect.gen(function* () {
        const { gradeLevels, lessons } = each;
        const school = `tiny-pupils-${gradeLevels.length}`;
        const sql = yield* SqlClient.SqlClient;

        const pupil = (id: number, schoolClass: string) => ({
          student: { id, shortName: `P${id}`, longName: `Kind ${id}`, displayName: `Kind ${id}` },
          classes: [
            {
              class: { id: 1, shortName: schoolClass, longName: "", displayName: "" },
              dateRange: { start: "2026-08-13", end: "2027-07-07" },
              department: null,
            },
          ],
          assignmentGroups: [],
          imageUrl: null,
        });

        const corpus = planted(
          TinySchool.corpus,
          RecordedWebUntis.paths.filter(10, "STUDENT"),
          (body) => {
            body.students = [...list(body.students), pupil(98_581, "8.1"), pupil(98_551, "5.1")];
          },
        );

        const { profile } = options(school);

        const ran = yield* runAt(
          morning,
          options(school, { profile: { ...profile, gradeLevels }, source: recorded(corpus) }),
        );

        const directories = yield* sql<{ readonly path: string }>`
          select path from source_version where school_id = ${school} and path like '%filter-STUDENT'
        `;

        const holding = yield* sql<{ readonly row: string }>`
          select row from (
            select path || body::text as row from source_version where school_id = ${school}
            union all select r::text from import_run r where school_id = ${school}
            union all select s::text from import_school s where school_id = ${school}
          ) as rows
          where row ~ '985[58]1'
        `;

        const course = ImportIds.course(School.Id.make(school), thisYear, "DE/8.1");

        expect({
          outcome: ran.outcome,
          checks: (yield* selfChecks(school)).map((check) =>
            check._tag === "Measured" ? check.students : check.reason,
          ),
          directories,
          holding,
          lessons: (yield* published(school)).some((line) => line.includes(course)),
        }).toEqual({
          outcome: "Published",
          checks: [8],
          directories: [],
          holding: [],
          lessons,
        });
      }),
    );

    // The rule holds for the lists stored before it too: they go by age like every version.
    it.effect(
      "the first run stores exams without pupils, and the lists with them go after 35 days",
      () =>
        Effect.gen(function* () {
          const school = School.Id.make("tiny-exams");
          const sql = yield* SqlClient.SqlClient;
          const exams = RecordedWebUntis.paths.exams(10);

          // Student 504 with a Nachteilsausgleich, as WebUntis sends it with the exam.
          const corpus = throughJanuary(
            planted(TinySchool.corpus, exams, (body) => {
              Object.assign(object(list(object(list(body.exams)[0]).students)[0]), {
                gradeProtection: true,
                disadvantageCompensation: true,
                gender: "W",
              });
            }),
          );

          const before = DateTime.subtract(morning, { minutes: 10 });
          const [first] = corpus.reads.get(exams)?.versions ?? [];

          yield* sql`
          insert into source_version (school_id, path, day, observed_at, hash, body)
          values (${school}, ${exams}, null, ${DateTime.toDateUtc(before)}, 'an earlier build',
            ${yield* encodeJson(first?.body ?? {})}::jsonb)
        `;

          const stored = Effect.map(
            sql<{ readonly day: string; readonly pupils: boolean; readonly marked: boolean }>`
              select to_char(observed_at at time zone 'UTC', 'YYYY-MM-DD') as day,
                jsonb_path_exists(body, '$.exams[*].students[*]') as pupils,
                jsonb_path_exists(body, '$.** ? (@.disadvantageCompensation == true)') as marked
              from source_version where school_id = ${school} and path = ${exams} order by observed_at
            `,
            (rows) => ({
              pupils: rows.flatMap(({ day, pupils }) => (pupils ? [day] : [])),
              marked: rows.flatMap(({ day, marked }) => (marked ? [day] : [])),
              newestHasPupils: rows.at(-1)?.pupils,
            }),
          );

          const { profile } = options(school);

          const listed = options(school, {
            profile: { ...profile, readsExams: true },
            source: recorded(corpus),
          });

          yield* runAt(morning, listed);
          const release = yield* stored;
          yield* runAt(DateTime.add(morning, { days: 34 }), listed);
          const month = yield* stored;
          yield* runAt(DateTime.add(morning, { days: 36 }), listed);

          const old = ["2026-11-02"];

          expect({ release, month, later: yield* stored }).toEqual({
            release: { pupils: old, marked: old, newestHasPupils: false },
            month: { pupils: old, marked: old, newestHasPupils: false },
            later: { pupils: [], marked: [], newestHasPupils: false },
          });
        }),
    );

    // An outing's course is over with its day, and so is a course an older rule made for one,
    // such as beta's grade-12 event of September: neither reaches a first publish.
    it.effect("a checkpoint keeps an outing's own course only while its day is ahead", () =>
      Effect.gen(function* () {
        const school = "tiny-outing";
        const outing = ImportIds.course(School.Id.make(school), thisYear, "?/11.1/LZ");
        const source = recorded(throughJanuary(withOuting));
        const dark = options(school, { profile: { ...options(school).profile, publish: false } });

        const held = Effect.gen(function* () {
          const { courses, offerings } = yield* decodeCheckpointCourses(
            (yield* checkpoint(school))?.previous ?? "",
          );

          return {
            course: courses.some(({ id }) => id === outing),
            offering: offerings.some(({ courseId }) => courseId === outing),
          };
        });

        yield* runAt(morning, { ...dark, source });
        const before = yield* held;
        const thursday = DateTime.add(morning, { days: 10 });
        yield* runAt(thursday, { ...dark, source });
        const after = yield* held;

        const live = yield* runAt(DateTime.add(thursday, { minutes: 10 }), {
          ...options(school),
          source,
        });

        expect({
          before,
          after,
          live: live.outcome,
          published: (yield* published(school)).some((line) => line.includes(outing)),
        }).toEqual({
          before: { course: true, offering: true },
          after: { course: false, offering: false },
          live: "Published",
          published: false,
        });
      }),
    );

    // The live run is a daytime one, which creates no course to choose, two days after the dark nightly run,
    // as beta's first publish is.
    // An outing ahead in the dark checkpoint, at a first publish whose snapshot lacks it because
    // WebUntis withdrew it, and at a daytime one, whose snapshot has it.
    it.effect.each([
      { name: "a first publish writes no outing's course its snapshot lacks", has: false },
      { name: "a daytime first publish writes the outing's course its snapshot has", has: true },
    ])("$name", ({ has }) =>
      Effect.gen(function* () {
        const school = `tiny-first-outing-${has}`;
        const outing = ImportIds.course(School.Id.make(school), thisYear, "?/11.1/LZ");
        const dark = options(school, { profile: { ...options(school).profile, publish: false } });

        yield* runAt(morning, { ...dark, source: recorded(withOuting) });

        const live = yield* runAt(
          minutesAfter(10),
          options(school, {
            nightly: !has,
            source: recorded(has ? withOuting : TinySchool.corpus),
          }),
        );

        expect({
          live: live.outcome,
          published: (yield* published(school)).some((line) => line.includes(outing)),
        }).toEqual({ live: "Published", published: has });
      }),
    );

    it.effect(
      "a dark run keeps its checkpoint and writes no row, and a live run builds on it",
      () =>
        Effect.gen(function* () {
          const school = "tiny-dark";
          const sql = yield* SqlClient.SqlClient;
          const dark = { ...options(school).profile, publish: false };
          const first = yield* runAt(morning, options(school, { profile: dark }));

          const afterDark = {
            rows: yield* published(school),
            checkpoint: yield* checkpoint(school),
          };

          const { courses: held } = yield* decodeCheckpointCourses(
            afterDark.checkpoint?.previous ?? "",
          );

          // WebUntis leaves out 9 November for `11.1`, so the live run doesn't cover that week.
          const withoutMonday = planted(TinySchool.corpus, entriesOf(111), (body) => {
            body.days = list(body.days).filter((day) => object(day).date !== "2026-11-09");
          });

          const live = yield* runAt(
            DateTime.add(morning, { days: 2 }),
            options(school, { nightly: false, source: recorded(throughJanuary(withoutMonday)) }),
          );

          const [spaces] = yield* sql<{ readonly school: number; readonly courses: number }>`
            select count(*) filter (where id = ${school})::int as school,
              count(*) filter (where parent_id = ${school} and kind = ${Course.Space.name})::int
                as courses
            from space where id = ${school} or parent_id = ${school}
          `;

          expect({
            first: first.outcome,
            rows: afterDark.rows,
            revision: afterDark.checkpoint?.revision,
            live: [live.outcome, (yield* checkpoint(school))?.revision],
            tables: Object.keys(changed(live)).toSorted(),
            // The School space, and a Course space for each course of the checkpoint.
            spaces: [spaces?.school, spaces?.courses],
            // Only the dark run saw the lesson, and nothing published says it is there.
            monday: (yield* idsOf(school, "Lesson")).has(mondayDe(school)),
          }).toEqual({
            first: "Dark",
            rows: [],
            revision: 1,
            live: ["Published", 2],
            tables: [
              "Closure",
              "Course",
              "CourseOffering",
              "Exam",
              "ImportStatus",
              "Lesson",
              "Room",
              "School",
              "SchoolClass",
              "SchoolYear",
              "Subject",
              "Teacher",
              "Term",
              "WeekLabel",
            ],
            spaces: [1, held.length],
            monday: false,
          });
        }),
    );
  });
});

describe("ImportRun", () => {
  it.effect("admits no request past the reservation, the deadline or a lost session", () =>
    Effect.gen(function* () {
      const until = DateTime.makeUnsafe(60_000);
      const { gate, sent } = yield* ImportRun.dispatch(2, until);
      yield* gate.admit;
      yield* gate.admit;
      const over = yield* Effect.flip(gate.admit);
      const late = yield* ImportRun.dispatch(5, until);
      yield* TestClock.adjust("1 minute");
      const past = yield* Effect.flip(late.gate.admit);
      const lost = yield* ImportRun.dispatch(5, DateTime.makeUnsafe(120_000));
      yield* lost.gate.admit;
      yield* lost.gate.lose;
      const after = yield* Effect.flip(lost.gate.admit);

      expect([yield* sent, over._tag, past._tag, after._tag, yield* lost.sent]).toEqual([
        2,
        "ImportRun.OverReservation",
        "ImportRun.PastDeadline",
        "ImportRun.SessionLost",
        1,
      ]);
    }),
  );

  it("sends until the lease ends or the school's day does, also on the days the clocks change", () => {
    const school = TinySchool.profile.school;

    const until = (startedAt: string, leaseUntil: string) =>
      DateTime.formatIso(
        ImportRun.sendsUntil(
          school,
          DateTime.makeUnsafe(startedAt),
          DateTime.makeUnsafe(leaseUntil),
        ),
      );

    expect([
      until("2026-11-02T12:00:00Z", "2026-11-02T12:05:00Z"),
      until("2026-11-02T22:58:00Z", "2026-11-02T23:03:00Z"),
      until("2026-11-02T23:00:00Z", "2026-11-02T23:05:00Z"),
      until("2026-03-29T21:58:00Z", "2026-03-29T22:03:00Z"),
      until("2026-10-25T22:58:00Z", "2026-10-25T23:03:00Z"),
    ]).toEqual([
      "2026-11-02T12:05:00.000Z",
      "2026-11-02T23:00:00.000Z",
      "2026-11-02T23:05:00.000Z",
      "2026-03-29T22:00:00.000Z",
      "2026-10-25T23:00:00.000Z",
    ]);
  });

  it("covers from today to the last day read, stepping over weekends", () => {
    const window = {
      start: ImportTesting.today,
      end: CivilTime.addDays(ImportTesting.today, 27),
    };

    const covered = (...weeks: ReadonlyArray<readonly [string, string]>) =>
      CivilTime.format(
        ImportRun.coveredFrom(
          {
            covers: weeks.map(([start, end]) => ({ rows: "lessons" as const, start, end })),
            unattributed: [],
          },
          window,
        ),
      );

    expect([
      covered(["2026-11-02", "2026-11-06"], ["2026-11-09", "2026-11-13"]),
      covered(["2026-11-03", "2026-11-06"]),
      covered(["2026-11-02", "2026-11-05"]),
    ]).toEqual(["2026-11-15", "2026-11-01", "2026-11-05"]);
  });
});
