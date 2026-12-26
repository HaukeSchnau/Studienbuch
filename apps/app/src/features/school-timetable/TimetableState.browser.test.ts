import { expect, it } from "@effect/vitest";
import { CivilTime, Timetable } from "@stu/core";
import { SyncClient } from "@stu/sync/client";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Redacted from "effect/Redacted";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import type * as SqlError from "effect/sql/SqlError";

import { SessionStore } from "../../infra/auth/SessionStore.ts";
import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { AccountEngineTesting } from "../../infra/runtime/AccountEngineTesting.ts";
import { TimetableState } from "./TimetableState.ts";

// Browser tests only because the engine's imports need a browser: what they test isn't tied to one.

const lesson = (courseId: string, date: string, start = 8) =>
  JSON.stringify({
    courseId,
    date,
    start: start * 3_600_000,
    end: (start + 1.5) * 3_600_000,
    teacherIds: [],
    roomIds: [],
    status: "Regular",
  });

/**
 * Lena chose Mathematik and Spanisch for the winter and dropped Spanisch for the summer, and the
 * device still holds Spanisch's Course space with its summer lessons, as `courseMembership` keeps it.
 */
const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    insert into sync_space (id, kind, role, version) values
      ('nb-lena', 'notebook', 'owner', 1), ('demo', 'school', 'reader', 1),
      ('c-ma', 'course', 'reader', 1), ('c-sp', 'course', 'reader', 1)
  `;

  yield* sql`
    insert into base_row (space, tbl, id, version, data) values
      ('nb-lena', 'Notebook', 'nb-lena', 1, '{"schoolId":"demo"}'),
      ('demo', 'School', 'demo', 1, '{"name":"Demo-Gymnasium","timeZone":"Europe/Berlin"}'),
      ('demo', 'Term', 'winter', 1, '{"schoolYearId":"y","name":"Winter","dates":{"start":"2026-08-01","end":"2027-01-31"}}'),
      ('demo', 'WeekLabel', '2027-W05', 1, '{"label":"A"}'),
      ('demo', 'Term', 'summer', 1, '{"schoolYearId":"y","name":"Sommer","dates":{"start":"2027-02-01","end":"2027-07-31"}}'),
      ('nb-lena', 'Enrollment', 'winter', 1, '{"termId":"winter","gradeLevel":11,"courseIds":["c-ma","c-sp"]}'),
      ('nb-lena', 'Enrollment', 'summer', 1, '{"termId":"summer","gradeLevel":11,"courseIds":["c-ma"]}'),
      ('c-sp', 'Lesson', 'sp-winter', 1, ${lesson("c-sp", "2027-01-29")}),
      ('c-sp', 'Lesson', 'sp-summer', 1, ${lesson("c-sp", "2027-02-01")}),
      ('c-ma', 'Lesson', 'ma-summer', 1, ${lesson("c-ma", "2027-02-01")}),
      ('c-ma', 'Lesson', 'ma-summer-2', 1, ${lesson("c-ma", "2027-02-01", 9.5)})
  `;
});

/** An account's engine that stays offline, on a public computer, so it keeps its data in memory. */
const device = Effect.fnUntraced(function* (account: string) {
  const registry = AtomRegistry.make();
  yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));

  yield* AtomRegistry.getResult(
    registry,
    Atom.runtime(AccountEngine.device).atom(
      Effect.flatMap(SessionStore.Service, (store) =>
        store.signedIn({ accountId: account, token: Redacted.make("token"), demo: false }, true),
      ),
    ),
  );

  const runtime = Atom.runtime(AccountEngine.app(account));
  registry.mount(runtime);

  const onEngine = <A, E>(effect: Effect.Effect<A, E, SyncClient.Service | SqlClient.SqlClient>) =>
    AtomRegistry.getResult(registry, runtime.atom(effect), { suspendOnWaiting: true });

  yield* onEngine(Effect.flatMap(SyncClient.Service, (sync) => sync.setOffline(true)));

  return onEngine;
});

it.effect(
  "reads the lessons of the courses chosen for each lesson's term, the week labels, and one lesson whole",
  () =>
    Effect.gen(function* () {
      const onEngine = yield* device("timetable-lena");

      const [held, opened, dropped] = yield* onEngine(
        Effect.andThen(
          seed,
          Effect.all(
            [
              TimetableState.query.run("2027-01-25"),
              TimetableState.lessonQuery.run("ma-summer"),
              TimetableState.lessonQuery.run("sp-summer"),
            ],
            { concurrency: 1 },
          ),
        ),
      );

      expect(
        Option.map(held, (reading) => ({
          lessons: Arr.sort(
            reading.plan.lessons.map(({ id }) => id),
            Order.String,
          ),
          weekLabels: [...reading.weekLabels],
        })),
      ).toEqual(
        Option.some({
          lessons: ["ma-summer", "ma-summer-2", "sp-winter"],
          weekLabels: [["2027-W05", "A"]],
        }),
      );

      // The sheet opens a double period whole, and a dropped course's lesson not at all.
      expect(Option.map(opened, ({ lesson }) => [lesson.id, lesson.end / 3_600_000])).toEqual(
        Option.some(["ma-summer", 11]),
      );
      expect(dropped).toEqual(Option.none());
    }).pipe(Effect.scoped),
);

/**
 * The device in January: the school's plan reaches into February, whose first two days are off, and
 * Lena chose Mathematik and Spanisch for the winter only. The summer offers no Spanisch any more, and
 * the next school year begins with Mathematik again.
 */
const january = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    insert into sync_space (id, kind, role, version, synced_at, first_synced_at) values
      ('nb-lena', 'notebook', 'owner', 1, 0, 0), ('demo', 'school', 'reader', 1, 0, 0),
      ('c-ma', 'course', 'reader', 1, 0, 0), ('c-sp', 'course', 'reader', 1, 0, 0)
  `;

  yield* sql`
    insert into base_row (space, tbl, id, version, data) values
      ('nb-lena', 'Notebook', 'nb-lena', 1, '{"schoolId":"demo"}'),
      ('demo', 'School', 'demo', 1, '{"name":"Demo-Gymnasium","timeZone":"Europe/Berlin"}'),
      ('demo', 'ImportStatus', 'demo', 1, '{"observedAt":"2027-01-29T06:00:00.000Z","coveredUntil":"2027-02-26"}'),
      ('demo', 'Closure', 'ferien', 1, '{"name":"Halbjahresferien","dates":[{"start":"2027-02-01","end":"2027-02-02"}]}'),
      ('demo', 'Term', 'winter', 1, '{"schoolYearId":"y","name":"Winter","dates":{"start":"2026-08-01","end":"2027-01-31"}}'),
      ('demo', 'Term', 'summer', 1, '{"schoolYearId":"y","name":"Sommer","dates":{"start":"2027-02-01","end":"2027-07-31"}}'),
      ('demo', 'Term', 'next-winter', 1, '{"schoolYearId":"y2","name":"Winter","dates":{"start":"2027-08-01","end":"2028-01-31"}}'),
      ('demo', 'CourseOffering', 'c-ma@summer', 1, '{"courseId":"c-ma","termId":"summer","gradeLevels":[11],"classIds":[],"groupKey":"ma"}'),
      ('demo', 'CourseOffering', 'c-ma@next-winter', 1, '{"courseId":"c-ma","termId":"next-winter","gradeLevels":[11,12],"classIds":[],"groupKey":"ma"}'),
      ('nb-lena', 'Enrollment', 'winter', 1, '{"termId":"winter","gradeLevel":11,"courseIds":["c-ma","c-sp"]}'),
      ('c-ma', 'Lesson', 'ma-january', 1, ${lesson("c-ma", "2027-01-29")}),
      ('c-ma', 'Lesson', 'ma-february', 1, ${lesson("c-ma", "2027-02-03")}),
      ('c-sp', 'Lesson', 'sp-february', 1, ${lesson("c-sp", "2027-02-03", 10)}),
      ('c-ma', 'Lesson', 'ma-august', 1, ${lesson("c-ma", "2027-08-25")})
  `;
});

const decodeDate = Schema.decodeSync(CivilTime.PlainDate);

/** What the Übersicht and Meine Woche take from a reading around the change of Halbjahr. */
const around = (held: Option.Option<TimetableState.Reading>) => {
  const { plan, carried } = Option.getOrThrow(held);

  const on = (date: string) =>
    Timetable.Shown.$match(Timetable.shown(plan, { date: decodeDate(date), time: 0 }), {
      Day: ({ date: day, rows }) => [
        CivilTime.format(day),
        ...rows.map((row) => (row._tag === "Lesson" ? row.lesson.id : "free")),
      ],
      Closed: ({ name, resumes, first }) => [
        name,
        CivilTime.format(resumes),
        ...Option.toArray(Option.map(first, ({ id }) => id)),
      ],
      Unpublished: ({ date: day }) => ["unpublished", CivilTime.format(day)],
      None: () => [],
      Unsure: () => ["unsure"],
    });

  const { columns } = Timetable.week(plan, decodeDate("2027-02-01"), decodeDate("2027-01-30"));

  return {
    lastWeekend: on("2027-01-30"),
    holidays: on("2027-02-01"),
    firstWeek: columns.map((column) =>
      column._tag === "Open" ? column.lessons.map(({ lesson: { id } }) => id) : column._tag,
    ),
    carried: carried.map(({ termId, dates, hasMore }) => [
      termId,
      CivilTime.format(dates.start),
      hasMore,
    ]),
    august: plan.lessons.some(({ id }) => id === "ma-august"),
  };
};

it.effect("reads a Halbjahr without a Kurswahl with the last one of its school year", () =>
  Effect.gen(function* () {
    const onEngine = yield* device("timetable-january");

    yield* onEngine(january);

    /** The timetable from the last week of January on, after `change`. */
    const after = (
      change: (sql: SqlClient.SqlClient) => Effect.Effect<unknown, SqlError.SqlError>,
    ) =>
      onEngine(
        SqlClient.SqlClient.pipe(
          Effect.flatMap(change),
          Effect.andThen(TimetableState.query.run("2027-01-25")),
          Effect.map(around),
        ),
      );

    const february = {
      lastWeekend: ["2027-02-03", "ma-february"],
      holidays: ["Halbjahresferien", "2027-02-03", "ma-february"],
      firstWeek: ["Closed", "Closed", ["ma-february"], [], []],
      carried: [["summer", "2027-02-01", false]],
      august: false,
    };

    expect(yield* after(() => Effect.void)).toEqual(february);

    expect(
      yield* after(
        (sql) => sql`
          insert into base_row (space, tbl, id, version, data) values
            ('demo', 'CourseOffering', 'c-projekt@summer', 1, '{"courseId":"c-projekt","termId":"summer","gradeLevels":[11],"classIds":[]}')
        `,
      ),
      "with project days for the whole Jahrgang",
    ).toEqual({ ...february, carried: [["summer", "2027-02-01", true]] });

    // The app started before the school's offerings for the Halbjahr arrived.
    expect(
      yield* after((sql) => sql`delete from base_row where id = 'c-ma@summer'`),
      "without offerings",
    ).toEqual({
      lastWeekend: ["unpublished", "2027-03-01"],
      holidays: ["Halbjahresferien", "2027-02-03"],
      firstWeek: ["Closed", "Closed", [], [], []],
      carried: [],
      august: false,
    });

    expect(
      yield* after(
        (sql) => sql`
          insert into base_row (space, tbl, id, version, data) values
            ('nb-lena', 'Enrollment', 'summer', 1, '{"termId":"summer","gradeLevel":11,"courseIds":["c-sp"]}')
        `,
      ),
      "with a Kurswahl of its own",
    ).toEqual({
      lastWeekend: ["2027-02-03", "sp-february"],
      holidays: ["Halbjahresferien", "2027-02-03", "sp-february"],
      firstWeek: ["Closed", "Closed", ["sp-february"], [], []],
      carried: [],
      august: false,
    });
  }).pipe(Effect.scoped),
);

// In April the lessons of a Jahrgang may be over, and only the project days are still to come.
it.effect(
  "reads a Halbjahr without a lesson left with the last courses, as far as the plan reaches",
  () =>
    Effect.gen(function* () {
      const onEngine = yield* device("timetable-april");

      yield* onEngine(january);

      const from = (day: string, coveredUntil: string) =>
        onEngine(
          SqlClient.SqlClient.pipe(
            Effect.flatMap((sql) =>
              Effect.andThen(
                sql`delete from base_row where tbl = 'Lesson'`,
                sql`
                update base_row set data = ${JSON.stringify({ observedAt: "2027-01-29T06:00:00.000Z", coveredUntil })}
                where tbl = 'ImportStatus'
              `,
              ),
            ),
            Effect.andThen(TimetableState.query.run(day)),
            Effect.map((held) => Option.getOrThrow(held).carried.map(({ termId }) => termId)),
          ),
        );

      expect([
        yield* from("2027-04-12", "2027-05-09"),
        yield* from("2026-11-16", "2026-12-13"),
        yield* from("2027-08-09", "2027-09-05"),
      ]).toEqual([["summer"], [], []]);
    }).pipe(Effect.scoped),
);

it.effect("names a subject chosen offline until the server confirmed the choice", () =>
  Effect.gen(function* () {
    const onEngine = yield* device("timetable-ungranted");

    yield* onEngine(january);

    const ungranted = (
      statement: (sql: SqlClient.SqlClient) => Effect.Effect<unknown, SqlError.SqlError>,
    ) =>
      onEngine(
        SqlClient.SqlClient.pipe(
          Effect.flatMap(statement),
          Effect.andThen(TimetableState.query.run("2027-01-25")),
          Effect.map((held) =>
            Option.getOrThrow(held).ungranted.map(({ dates, subjects }) => [
              CivilTime.format(dates.start),
              ...subjects,
            ]),
          ),
        ),
      );

    const chosen = '{"termId":"summer","gradeLevel":11,"courseIds":["c-ma","c-mu"]}';

    const offline = yield* ungranted((sql) =>
      Effect.andThen(
        sql`
          insert into base_row (space, tbl, id, version, data) values
            ('demo', 'Subject', 'mu', 1, '{"name":"Musik","shortName":"MU"}'),
            ('demo', 'Course', 'c-mu', 1, '{"name":"MU-1","subjectId":"mu"}')
        `,
        sql`
          insert into pending_row (space, tbl, id, data)
          values ('nb-lena', 'Enrollment', 'summer', ${chosen})
        `,
      ),
    );

    const confirmed = yield* ungranted((sql) =>
      Effect.andThen(
        sql`delete from pending_row`,
        sql`
          insert into base_row (space, tbl, id, version, data)
          values ('nb-lena', 'Enrollment', 'summer', 2, ${chosen})
        `,
      ),
    );

    const project = yield* ungranted((sql) =>
      Effect.andThen(
        sql`insert into base_row (space, tbl, id, version, data) values ('demo', 'Course', 'c-pj', 1, '{"name":"Projekttage"}')`,
        sql`
          insert into pending_row (space, tbl, id, data)
          values ('nb-lena', 'Enrollment', 'summer', '{"termId":"summer","gradeLevel":11,"courseIds":["c-ma","c-mu","c-pj"]}')
        `,
      ),
    );

    // The last courses' lessons are on the device already, so only the new one is named.
    expect(offline).toEqual([["2027-02-01", "Musik"]]);
    expect(confirmed).toEqual([]);
    // Project days have no subject to name, and their lessons are missing all the same.
    expect(project).toEqual([["2027-02-01"]]);
  }).pipe(Effect.scoped),
);

// The wave names no start that lies after one, also where its lesson is off or there is none.
it.effect(
  "hands over the exams of the chosen courses that no lesson holds, each with its sheet",
  () =>
    Effect.gen(function* () {
      const onEngine = yield* device("timetable-exams");

      yield* onEngine(january);

      const held = yield* onEngine(
        SqlClient.SqlClient.pipe(
          Effect.flatMap(
            (sql) => sql`
            insert into base_row (space, tbl, id, version, data) values
              ('c-ma', 'Exam', 'e-ma', 1, '{"courseId":"c-ma","date":"2027-01-28","start":28800000,"end":34200000}'),
              ('c-ku', 'Exam', 'e-ku', 1, '{"courseId":"c-ku","date":"2027-01-28","start":28800000,"end":34200000}')
          `,
          ),
          Effect.andThen(TimetableState.query.run("2027-01-25")),
        ),
      );

      const { exams = [] } = Option.getOrThrow(held).plan;
      const sheet = Option.getOrThrow(yield* onEngine(TimetableState.lessonQuery.run("e-ma")));

      expect(
        [...exams, sheet.lesson].map((each) => [each.id, CivilTime.format(each.date)]),
      ).toEqual([
        ["e-ma", "2027-01-28"],
        ["e-ma", "2027-01-28"],
      ]);
    }).pipe(Effect.scoped),
);

// The server gives a course's space an id of its own, and the course is only its key there.
it.effect("is unsure of a Halbjahr until the lessons of every chosen course have arrived", () =>
  Effect.gen(function* () {
    const onEngine = yield* device("timetable-unsure");

    yield* onEngine(january);

    const unsure = (
      ...statements: ReadonlyArray<
        (sql: SqlClient.SqlClient) => Effect.Effect<unknown, SqlError.SqlError>
      >
    ) =>
      onEngine(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* Effect.forEach(statements, (each) => each(sql), { concurrency: 1 });
          const { plan } = Option.getOrThrow(yield* TimetableState.query.run("2027-01-25"));

          return plan.unsure === undefined
            ? undefined
            : [CivilTime.format(plan.unsure.start), CivilTime.format(plan.unsure.end)];
        }),
      );

    const all = yield* unsure(
      (sql) => sql`update sync_space set id = 'space-' || id where kind = 'course'`,
      (sql) => sql`update base_row set space = 'space-' || space where space in ('c-ma', 'c-sp')`,
    );

    const cut = yield* unsure(
      (sql) =>
        sql`update sync_space set synced_at = null, first_synced_at = null where id = 'space-c-sp'`,
    );

    const whole = yield* unsure(
      (sql) =>
        sql`update sync_space set synced_at = 0, first_synced_at = 0 where id = 'space-c-sp'`,
    );

    // The rows come again, as after a restore of the server, and the old ones stay so long.
    const again = yield* unsure(
      (sql) => sql`update sync_space set synced_at = null where id = 'space-c-sp'`,
    );

    // Chosen while the outbox waits: the lessons of Musik can't be here yet.
    const chosen = yield* unsure(
      (sql) => sql`
        insert into pending_row (space, tbl, id, data) values
          ('nb-lena', 'Enrollment', 'winter', '{"termId":"winter","gradeLevel":11,"courseIds":["c-ma","c-mu"]}')
      `,
    );

    // The summer has no choice of its own and goes on with the winter's, Musik included.
    const carried = yield* unsure(
      (sql) => sql`
        insert into base_row (space, tbl, id, version, data)
        values ('demo', 'CourseOffering', 'c-mu@summer', 1, '{"courseId":"c-mu","termId":"summer","gradeLevels":[11],"classIds":[],"groupKey":"mu"}')
      `,
    );

    // What the summer adds for everybody waits for an answer, which is no lesson on its way.
    const added = yield* unsure(
      (sql) => sql`delete from pending_row`,
      (sql) => sql`
        insert into base_row (space, tbl, id, version, data)
        values ('demo', 'CourseOffering', 'c-pj@summer', 1, '{"courseId":"c-pj","termId":"summer","gradeLevels":[11],"classIds":[]}')
      `,
    );

    const winter = ["2026-08-01", "2027-01-31"];
    // The summer goes on with the winter's courses.
    const year = ["2026-08-01", "2027-07-31"];

    expect({ all, cut, whole, again, chosen, carried, added }).toEqual({
      all: undefined,
      cut: year,
      whole: undefined,
      again: undefined,
      chosen: winter,
      carried: year,
      added: undefined,
    });
  }).pipe(Effect.scoped),
);

// A course's space can finish without a row that the timetable reads.
it.effect("is sure as soon as the last space has arrived, without another change", () =>
  Effect.gen(function* () {
    const account = "timetable-spaces";

    const { registry, arrived } = yield* AccountEngineTesting.offline(account, [
      ["demo", "School", "demo", { name: "Demo-Gymnasium", timeZone: "Europe/Berlin" }],
      [
        "demo",
        "Term",
        "winter",
        { schoolYearId: "y", name: "Winter", dates: { start: "2026-08-01", end: "2027-01-31" } },
      ],
      [
        "nb-lena",
        "Enrollment",
        "winter",
        { termId: "winter", gradeLevel: 11, courseIds: ["c-ma"] },
      ],
    ]);

    const runtime = Atom.runtime(AccountEngine.app(account));

    const run = <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient | Reactivity.Reactivity>) =>
      AtomRegistry.getResult(registry, runtime.atom(effect), { suspendOnWaiting: true });

    yield* run(
      Effect.flatMap(
        SqlClient.SqlClient,
        (sql) =>
          sql`insert into sync_space (id, kind, role, version) values ('space-ma', 'course', 'reader', 1)`,
      ),
    );

    const reading = TimetableState.reading({ accountId: account, from: "2027-01-25" });
    registry.mount(reading);

    const unsure = (wanted: boolean) =>
      AtomRegistry.toStreamResult(registry, reading).pipe(
        Stream.map((held) => Option.getOrThrow(held).plan.unsure !== undefined),
        Stream.filter((now) => now === wanted),
        Stream.runHead,
      );

    expect(yield* unsure(true)).toEqual(Option.some(true));
    yield* arrived;
    yield* run(Effect.flatMap(Reactivity.Reactivity, (each) => each.invalidate(["sync_space"])));
    expect(yield* unsure(false)).toEqual(Option.some(false));
  }).pipe(Effect.scoped),
);

it.effect("is unsure of every published day while it holds no lesson of the chosen courses", () =>
  Effect.gen(function* () {
    const onEngine = yield* device("timetable-no-lesson");

    yield* onEngine(january);

    const held = yield* onEngine(
      SqlClient.SqlClient.pipe(
        Effect.flatMap((sql) => sql`delete from base_row where tbl = 'Lesson'`),
        Effect.andThen(TimetableState.query.run("2027-01-25")),
      ),
    );

    // Beside a choice for the summer that waits, which alone would leave January sure.
    const waiting = yield* onEngine(
      SqlClient.SqlClient.pipe(
        Effect.flatMap(
          (sql) => sql`
            insert into pending_row (space, tbl, id, data) values
              ('nb-lena', 'Enrollment', 'summer', '{"termId":"summer","gradeLevel":11,"courseIds":["c-mu"]}')
          `,
        ),
        Effect.andThen(TimetableState.query.run("2027-01-25")),
      ),
    );

    const written = (reading: typeof held) => {
      const { unsure } = Option.getOrThrow(reading).plan;

      return unsure && [unsure.start, unsure.end].map(CivilTime.format);
    };

    expect([written(held), written(waiting)]).toEqual([
      ["2027-01-25", "2027-02-26"],
      ["2027-01-25", "2027-07-31"],
    ]);
  }).pipe(Effect.scoped),
);
