import { describe, expect, it } from "@effect/vitest";
import { Sync, Tx } from "@stu/sync";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Course } from "../school/Course.ts";
import { CourseOffering } from "../school/CourseOffering.ts";
import { ImportStatus } from "../school/ImportStatus.ts";
import { SchoolClass } from "../school/SchoolClass.ts";
import { SchoolYear } from "../school/SchoolYear.ts";
import { Term } from "../school/Term.ts";
import { Fixture } from "../testing/Fixture.ts";
import type { MemoryTx } from "../testing/MemoryTx.ts";
import { Enrollment } from "./Enrollment.ts";
import { Notebook } from "./Notebook.ts";

const { notebook, term } = Fixture;

const choice = {
  notebook,
  termId: term,
  gradeLevel: 11,
  classId: Fixture.class112,
  courseIds: [Fixture.mathE, Fixture.german],
};

const stored = (db: MemoryTx.Database) =>
  Option.getOrUndefined(db.stored(notebook, Enrollment.Row.name, term));

// The app's own save, which may reach the server days after the student answered on another device.
describe("enrollment.carry", () => {
  it.effect.each(["client", "server"] as const)(
    "saves where the term has no choice, and leaves an answer as it is, on the %s",
    (location) =>
      Effect.gen(function* () {
        const db = yield* Fixture.make;
        const answer = { ...choice, courseIds: [Fixture.mathG, Fixture.german] };

        yield* Fixture.run(db, Enrollment.carry, choice, location);
        const saved = stored(db);

        yield* Fixture.run(db, Enrollment.set, answer, location);
        const answered = stored(db);

        yield* Fixture.run(db, Enrollment.carry, choice, location);
        // Not even a choice that `set` would refuse is, once there is an answer.
        yield* Fixture.run(db, Enrollment.carry, { ...choice, courseIds: [Fixture.art] }, location);

        expect(saved).toMatchObject({ courseIds: ["demo-de-11.2", "demo-ma-e"] });
        expect(answered).toMatchObject({ courseIds: ["demo-de-11.2", "demo-ma-g"] });
        expect(stored(db)).toEqual(answered);
      }),
  );
});

/** The Course spaces the import created. Kunst has none, so no rule may grant it. */
const courseSpaces = new Set<string>([Fixture.mathE, Fixture.mathG, Fixture.german]);

const granted = (db: MemoryTx.Database) =>
  db.transaction(
    { actor: "server", writes: [], location: "server" },
    Sync.grants(Enrollment.courseMembership, notebook, (_kind, spaces) =>
      Effect.succeed(spaces.filter((space) => courseSpaces.has(space))),
    ),
  );

describe("enrollment.set", () => {
  it.effect.each(["client", "server"] as const)(
    "chooses a term's courses and replaces the whole choice later, alike on the %s",
    (location) =>
      Effect.gen(function* () {
        const db = yield* Fixture.make;

        const twelfth = {
          ...choice,
          gradeLevel: 12,
          classId: undefined,
          courseIds: [Fixture.art],
        };

        const twelfthStored = {
          termId: "demo-2026-27-winter",
          gradeLevel: 12,
          courseIds: ["demo-ku"],
        };

        yield* Fixture.run(db, Enrollment.set, twelfth, location);
        expect(stored(db)).toEqual(twelfthStored);

        yield* Fixture.run(
          db,
          Enrollment.set,
          { ...choice, courseIds: [Fixture.mathE, Fixture.german, Fixture.mathE] },
          location,
        );

        expect(stored(db)).toEqual({
          termId: "demo-2026-27-winter",
          gradeLevel: 11,
          classId: "demo-11.2",
          courseIds: ["demo-de-11.2", "demo-ma-e"],
        });

        yield* Fixture.run(db, Enrollment.set, twelfth, location);
        expect(stored(db)).toEqual(twelfthStored);
      }),
  );

  it.effect.each([
    {
      name: "a term the school doesn't have",
      args: { ...choice, termId: Term.Id.make("demo-2025-26-winter") },
      refusal: Enrollment.UnknownTerm,
    },
    {
      name: "another school's term",
      args: { ...choice, termId: Fixture.otherTerm, courseIds: [Fixture.otherMath] },
      refusal: Enrollment.UnknownTerm,
    },
    {
      name: "a notebook the server never admitted",
      args: { ...choice, notebook: Notebook.Id.make("notebook-forged") },
      refusal: Enrollment.UnknownTerm,
    },
    {
      name: "no class, where the grade level has classes",
      args: { ...choice, classId: undefined, courseIds: [Fixture.mathE] },
      refusal: Enrollment.ClassRequired,
    },
    {
      name: "a class of another grade level",
      args: { ...choice, gradeLevel: 12, courseIds: [Fixture.art] },
      refusal: Enrollment.ClassRequired,
    },
    {
      name: "an unknown class",
      args: { ...choice, classId: SchoolClass.Id.make("demo-11.9") },
      refusal: Enrollment.ClassRequired,
    },
    {
      name: "a course for another class",
      args: { ...choice, classId: Fixture.class111 },
      refusal: Enrollment.CourseNotOffered,
    },
    {
      name: "a course for other grade levels",
      args: { ...choice, courseIds: [Fixture.mathE, Fixture.art] },
      refusal: Enrollment.CourseNotOffered,
    },
    {
      name: "a course offered in another term",
      args: { ...choice, termId: Fixture.nextTerm, courseIds: [Fixture.mathE] },
      refusal: Enrollment.CourseNotOffered,
    },
    {
      name: "another school's course",
      args: { ...choice, courseIds: [Fixture.mathE, Fixture.otherMath] },
      refusal: Enrollment.CourseNotOffered,
    },
    {
      name: "a course the school doesn't have",
      args: { ...choice, courseIds: [Course.Id.make("demo-ph-e")] },
      refusal: Enrollment.CourseNotOffered,
    },
    {
      name: "two courses of one elective group",
      args: { ...choice, courseIds: [Fixture.mathE, Fixture.mathG] },
      refusal: Enrollment.TwoInOneGroup,
    },
    // A modified app's text in place of an id, which a refusal must not repeat.
    {
      name: "text as a course id",
      args: { ...choice, courseIds: [Fixture.mathE, Course.Id.make("Mathe bei Frau Berg")] },
      refusal: Enrollment.InvalidId,
    },
    {
      name: "text as a term id",
      args: { ...choice, termId: Term.Id.make("ich heiße lena") },
      refusal: Enrollment.InvalidId,
    },
    {
      name: "text as a class id",
      args: { ...choice, classId: SchoolClass.Id.make("Lena,11.2") },
      refusal: Enrollment.InvalidId,
    },
    {
      name: "text as a notebook id",
      args: { ...choice, notebook: Notebook.Id.make("Lena Berg") },
      refusal: Enrollment.InvalidId,
    },
    {
      name: "an id in capitals",
      args: { ...choice, courseIds: [Course.Id.make("DEMO-MA-E")] },
      refusal: Enrollment.InvalidId,
    },
    {
      name: "an id of another script",
      args: { ...choice, courseIds: [Course.Id.make("demo-mа-e")] },
      refusal: Enrollment.InvalidId,
    },
  ])("refuses $name on the server, and writes nothing", ({ args, refusal }) =>
    Effect.gen(function* () {
      const db = yield* Fixture.make;
      const error = yield* Effect.flip(Fixture.run(db, Enrollment.set, args, "server"));

      expect(error).toBeInstanceOf(refusal);
      expect(
        Option.getOrUndefined(db.stored(args.notebook, Enrollment.Row.name, args.termId)),
      ).toBeUndefined();
    }),
  );
});

/** The import's Stand after it last read WebUntis at the UTC instant `observedAt`. */
const stand = (db: MemoryTx.Database, observedAt: string) =>
  Fixture.write(db, ImportStatus.Row, Fixture.school, [
    [
      Fixture.school,
      { observedAt: DateTime.makeUnsafe(observedAt), coveredUntil: Fixture.date("2027-02-05") },
    ],
  ]);

describe("enrollment.set after the term ended", () => {
  // The winter term's last day is 31 January, and the school counts days in Berlin, an hour ahead
  // of UTC in winter.
  it.effect.each([
    { observedAt: "2027-01-31T22:59:59.999Z", accepted: true },
    { observedAt: "2027-01-31T23:00:00.000Z", accepted: false },
  ])(
    "takes the school's day at the import's last read $observedAt: accepted $accepted",
    ({ observedAt, accepted }) =>
      Effect.gen(function* () {
        const db = yield* Fixture.make;
        yield* stand(db, observedAt);

        for (const location of ["client", "server"] as const) {
          const outcome = yield* Effect.flip(
            Fixture.run(db, Enrollment.set, choice, location),
          ).pipe(
            Effect.map((error) => error._tag),
            Effect.orElseSucceed(() => "accepted"),
          );

          expect(outcome).toBe(accepted ? "accepted" : "Enrollment.TermEnded");
        }

        expect(stored(db) !== undefined).toBe(accepted);

        // The summer term hasn't ended, so a choice for it goes through either way.
        yield* Fixture.run(db, Enrollment.set, {
          ...choice,
          termId: Fixture.nextTerm,
          courseIds: [],
        });
      }),
  );

  it.effect("still writes an ended term's choice from the server's own history, as the seed", () =>
    Effect.gen(function* () {
      const db = yield* Fixture.make;

      yield* stand(db, "2027-02-01T05:00:00.000Z");

      const refused = yield* Effect.flip(Fixture.run(db, Enrollment.set, choice, "server"));

      yield* db.transaction(
        { actor: "server", writes: [Enrollment.Row], location: "server" },
        Enrollment.choose(choice, Enrollment.any),
      );

      expect(refused).toBeInstanceOf(Enrollment.TermEnded);
      expect(stored(db)).toEqual({
        termId: "demo-2026-27-winter",
        gradeLevel: 11,
        classId: "demo-11.2",
        courseIds: ["demo-de-11.2", "demo-ma-e"],
      });
    }),
  );

  it.effect("keeps a past term's choice and its Course spaces, and adds no class to it", () =>
    Effect.gen(function* () {
      const db = yield* Fixture.make;

      yield* Fixture.run(db, Enrollment.set, choice, "server");
      yield* stand(db, "2027-02-01T05:00:00.000Z");

      const error = yield* Effect.flip(
        Fixture.run(
          db,
          Enrollment.set,
          { ...choice, classId: Fixture.class111, courseIds: [] },
          "server",
        ),
      );

      expect(error).toBeInstanceOf(Enrollment.TermEnded);
      expect(stored(db)).toMatchObject({
        classId: "demo-11.2",
        courseIds: ["demo-de-11.2", "demo-ma-e"],
      });
      expect(yield* granted(db)).toEqual(["demo-de-11.2", "demo-ma-e"]);
    }),
  );
});

/** The offerings of the fixture's winter term. */
const offeringsOf = (db: MemoryTx.Database) =>
  db
    .transaction(
      { actor: "server", writes: [], location: "server" },
      Effect.flatMap(Tx.Service, (tx) =>
        tx.list(CourseOffering.Row, Fixture.school, { index: "termId", equals: term }),
      ),
    )
    .pipe(Effect.map((offerings) => offerings.map(({ row }) => row)));

const for112 = { termId: term, gradeLevel: 11, classId: Fixture.class112 };

describe("Enrollment.courses", () => {
  it.effect(
    "writes the required courses and one wanted elective per group, which set accepts",
    () =>
      Effect.gen(function* () {
        const db = yield* Fixture.make;
        const rows = yield* offeringsOf(db);
        const wanted = new Set([Fixture.mathG, Fixture.mathE, Fixture.art]);

        // Deutsch belongs to 11.2, and Kunst to grade levels 12 and 13.
        const courseIds = Enrollment.courses(rows, for112, wanted);

        expect(courseIds).toEqual([Fixture.german, Fixture.mathE]);
        expect(Enrollment.courses(rows, { ...for112, classId: Fixture.class111 }, wanted)).toEqual([
          Fixture.mathE,
        ]);

        yield* Fixture.run(db, Enrollment.set, { ...choice, courseIds }, "server");
        expect(stored(db)).toMatchObject({ courseIds: ["demo-de-11.2", "demo-ma-e"] });
      }),
  );
});

describe("Enrollment.groups and Enrollment.unanswered", () => {
  it.effect(
    "a required group open to the chooser needs one of its courses, and an optional one none",
    () =>
      Effect.gen(function* () {
        const db = yield* Fixture.make;
        const rows = yield* offeringsOf(db);
        const for12 = { termId: term, gradeLevel: 12 };

        expect(Enrollment.groups(rows, for112)).toEqual([
          { key: "MA", required: true, courseIds: [Fixture.mathE, Fixture.mathG] },
        ]);
        expect(Enrollment.groups(rows, for12)).toEqual([
          { key: "KU", required: false, courseIds: [Fixture.art] },
        ]);

        expect(Enrollment.unanswered(rows, for112, new Set())).toEqual(["MA"]);
        expect(Enrollment.unanswered(rows, for112, new Set([Fixture.german]))).toEqual(["MA"]);
        expect(Enrollment.unanswered(rows, for112, new Set([Fixture.mathG]))).toEqual([]);
        expect(Enrollment.unanswered(rows, for12, new Set())).toEqual([]);
      }),
  );

  it.effect(
    "a required group with one course open to the chooser is no choice: its course is required",
    () =>
      Effect.gen(function* () {
        const db = yield* Fixture.make;

        // Werken or Informatik, each for one class of grade 11.
        const crafts = Course.Id.make("demo-we");
        const computing = Course.Id.make("demo-if");

        const only = (courseId: Course.Id, classId: SchoolClass.Id) => ({
          courseId,
          termId: term,
          gradeLevels: [11],
          classIds: [classId],
          groupKey: "WE-IF",
          choiceRequired: true,
        });

        const rows = [
          ...(yield* offeringsOf(db)),
          only(crafts, Fixture.class111),
          only(computing, Fixture.class112),
        ];

        expect(Enrollment.groups(rows, for112).map(({ key }) => key)).toEqual(["MA"]);
        expect(Enrollment.unanswered(rows, for112, new Set([Fixture.mathE]))).toEqual([]);
        expect(Enrollment.courses(rows, for112, new Set([Fixture.mathE]))).toEqual([
          Fixture.german,
          computing,
          Fixture.mathE,
        ]);
      }),
  );
});

describe("Enrollment.chosenOn", () => {
  const term = (id: string, start: string, end: string) => ({
    id,
    row: {
      schoolYearId: Fixture.schoolYear,
      name: id,
      dates: { start: Fixture.date(start), end: Fixture.date(end) },
    } satisfies Term.Row,
  });

  const terms = [
    term("winter", "2026-08-01", "2027-01-31"),
    term("summer", "2027-02-01", "2027-07-31"),
  ];

  const enrollments = [
    { termId: "summer", courseIds: ["course-ch"] },
    { termId: "winter", courseIds: ["course-ma", "course-de"] },
  ];

  it("takes the courses chosen for the term a date falls in, and only those", () => {
    expect([
      Enrollment.chosenOn(enrollments, terms, Fixture.date("2026-11-16")),
      Enrollment.chosenOn(enrollments, terms, Fixture.date("2027-02-01")),
    ]).toEqual([["course-ma", "course-de"], ["course-ch"]]);
  });

  it("takes none while the date's term has no course choice, not another term's courses", () => {
    expect(
      Enrollment.chosenOn(
        [{ termId: "summer", courseIds: ["course-ch"] }],
        terms,
        Fixture.date("2026-11-16"),
      ),
    ).toEqual([]);
  });

  it("takes every chosen course on a date in no term", () => {
    expect(Enrollment.chosenOn(enrollments, terms, Fixture.date("2027-08-20"))).toEqual([
      "course-ch",
      "course-ma",
      "course-de",
    ]);
  });
});

describe("Enrollment.courseMembership", () => {
  it.effect("grants the Course spaces a notebook chose, and takes back the ones it dropped", () =>
    Effect.gen(function* () {
      const db = yield* Fixture.make;

      expect(yield* granted(db)).toEqual([]);

      yield* Fixture.run(db, Enrollment.set, choice);
      expect(yield* granted(db)).toEqual(["demo-de-11.2", "demo-ma-e"]);

      // Deutsch is required in 11.2, so a choice that leaves it out keeps it, as from the app one
      // release back or a device that hasn't pulled the course yet.
      yield* Fixture.run(db, Enrollment.set, { ...choice, courseIds: [Fixture.mathG] });
      expect(yield* granted(db)).toEqual(["demo-de-11.2", "demo-ma-g"]);

      // Another class takes it away.
      yield* Fixture.run(db, Enrollment.set, {
        ...choice,
        classId: Fixture.class111,
        courseIds: [],
      });
      expect(yield* granted(db)).toEqual([]);
    }),
  );
});

describe("Enrollment.carried", () => {
  const term = (id: string, schoolYearId: string, start: string, end: string) => ({
    id,
    row: {
      schoolYearId: SchoolYear.Id.make(schoolYearId),
      name: id,
      dates: { start: Fixture.date(start), end: Fixture.date(end) },
    } satisfies Term.Row,
  });

  const terms = [
    term("winter", "2026-27", "2026-08-01", "2027-01-31"),
    term("summer", "2026-27", "2027-02-01", "2027-07-31"),
    term("next-winter", "2027-28", "2027-08-01", "2028-01-31"),
    term("next-summer", "2027-28", "2028-02-01", "2028-07-31"),
  ];

  /** `courses` offered in `termId`, each in a group of its own as the import files them. */
  const offered = (
    termId: string,
    courses: ReadonlyArray<string>,
    more: Partial<CourseOffering.Row> = {},
  ): ReadonlyArray<CourseOffering.Row> =>
    courses.map((course) => ({
      courseId: Course.Id.make(course),
      termId: Term.Id.make(termId),
      gradeLevels: [11],
      classIds: [],
      groupKey: course,
      ...more,
    }));

  const chosen = (termId: string, ...courses: ReadonlyArray<string>): Enrollment.Row => ({
    termId: Term.Id.make(termId),
    gradeLevel: 11,
    classId: Fixture.class112,
    courseIds: courses.map((course) => Course.Id.make(course)),
  });

  const everywhere = terms.flatMap(({ id }) => offered(id, ["ma", "ku"]));

  it.each([
    {
      name: "the second Halbjahr takes the first one's courses",
      enrollments: [chosen("winter", "ku", "ma")],
      offerings: everywhere,
      carried: [chosen("summer", "ku", "ma")],
    },
    {
      name: "a course that isn't offered any more goes, and a required one of the class joins",
      enrollments: [chosen("winter", "ku", "ma")],
      offerings: [
        ...offered("summer", ["ma"]),
        ...offered("summer", ["pw"], { classIds: [Fixture.class112], groupKey: undefined }),
        ...offered("summer", ["ge"], { classIds: [Fixture.class111], groupKey: undefined }),
      ],
      carried: [chosen("summer", "ma", "pw")],
    },
    {
      name: "a Halbjahr with a Kurswahl keeps it, also an empty one",
      enrollments: [chosen("winter", "ku", "ma"), chosen("summer")],
      offerings: everywhere,
      carried: [],
    },
    {
      name: "a new school year takes nothing from an old choice the device still holds",
      enrollments: [chosen("summer", "ku", "ma")],
      offerings: everywhere,
      carried: [],
    },
    {
      name: "a Halbjahr before the first Kurswahl takes nothing",
      enrollments: [chosen("next-summer", "ma")],
      offerings: everywhere,
      carried: [],
    },
    {
      name: "a Halbjahr whose offerings the device doesn't hold takes nothing",
      enrollments: [chosen("winter", "ku", "ma")],
      offerings: offered("winter", ["ma", "ku"]),
      carried: [],
    },
    {
      name: "a Halbjahr that offers none of the last courses takes nothing, not a new required one",
      enrollments: [chosen("winter", "ku", "ma")],
      offerings: [
        ...offered("summer", ["ma-2", "ku-2"]),
        ...offered("summer", ["pw"], { groupKey: undefined }),
      ],
      carried: [],
    },
  ])("$name", ({ enrollments, offerings, carried }) => {
    expect(Enrollment.carried(enrollments, terms, offerings)).toEqual(carried);
  });

  it("keeps every carried course for the note once the Halbjahr is over, and none before", () => {
    const toEnd = (day: string) =>
      Enrollment.carriedToEnd(
        [chosen("winter", "ku", "ma")],
        terms,
        everywhere,
        Option.some(Fixture.date(day)),
      );

    expect(toEnd("2027-07-31")).toEqual([]);
    expect(toEnd("2027-08-01")).toEqual([chosen("summer", "ku", "ma")]);
  });
});
