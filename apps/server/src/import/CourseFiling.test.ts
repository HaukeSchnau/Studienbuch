import { assert, describe, it } from "@effect/vitest";
import { Course, CourseOffering, Subject, SchoolYear, Term } from "@stu/core";
import * as Arbitrary from "effect/Arbitrary";
import * as Arr from "effect/Array";
import * as Schema from "effect/Schema";
import { CourseFiling } from "./CourseFiling.ts";
import { SchoolImport } from "./SchoolImport.ts";

const year = SchoolYear.Id.make("2026");
const first = Term.Id.make("2026-1");
const second = Term.Id.make("2026-2");
const idOf = (key: string) => Course.Id.make(key);
const numberOf = (date: string) => Number(date.replaceAll("-", ""));

/** The lesson of `teacher`'s group of `MA` in `12` on `date` in the third block, by default. */
const row = (
  teacher: string,
  date: string,
  more: Partial<CourseFiling.Row> = {},
): CourseFiling.Row => ({
  term: date < "2027-02-01" ? first : second,
  family: "MA/12",
  subject: "MA",
  classes: [112],
  teachers: teacher === "" ? [] : [teacher],
  date,
  start: 41_400_000,
  week: date,
  status: "Regular",
  ids: [numberOf(date)],
  ...more,
});

const mondays = ["2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23"];
const february = ["2027-02-01", "2027-02-08"];

const weekly = (teacher: string, dates = mondays, more: Partial<CourseFiling.Row> = {}) =>
  dates.map((date) => row(teacher, date, more));

/** Another group's lessons at the same times, which WebUntis numbers apart. */
const beside = (teacher: string, dates = mondays, more: Partial<CourseFiling.Row> = {}) =>
  dates.map((date) => row(teacher, date, { ids: [numberOf(date) + 1], ...more }));

/** Lessons as a new plan numbers them. */
const renumbered = (rows: ReadonlyArray<CourseFiling.Row>) =>
  rows.map((each) => ({ ...each, ids: each.ids.map((id) => id + 500) }));

/** The store after a night's `rows`, which it read completely. */
const night = (
  previous: SchoolImport.ImportResult,
  rows: ReadonlyArray<CourseFiling.Row>,
): SchoolImport.ImportResult => {
  const filed = CourseFiling.file({
    rows,
    before: CourseFiling.before(previous, [first, second]),
    nightly: true,
    idOf,
  });

  const lessons = new Map<
    string,
    { courseId: Course.Id; row: CourseFiling.Row; ids: Array<ReadonlyArray<number>> }
  >();

  for (const each of rows) {
    for (const courseId of filed.of(each)) {
      const id = `${courseId} ${each.date} ${String(each.start)}`;
      const lesson = lessons.get(id) ?? { courseId, row: each, ids: [] };

      lesson.ids.push(each.ids);
      lessons.set(id, lesson);
    }
  }

  const courseIds = Arr.dedupe([
    ...previous.courses.map(({ id }) => id),
    ...[...lessons.values()].map(({ courseId }) => courseId),
  ]);

  return {
    ...SchoolImport.empty,
    terms: [first, second].map((id) => ({ id, schoolYearId: year, name: id, start: "", end: "" })),
    courses: courseIds.map((id) => ({ id, name: "MA", subjectId: Subject.Id.make("ma") })),
    offerings: SchoolImport.apply(previous, {
      ...SchoolImport.empty,
      offerings: rows.flatMap((each) =>
        each.term === undefined
          ? []
          : [
              {
                id: CourseOffering.idFor(filed.of(each)[0], each.term),
                courseId: filed.of(each)[0],
                termId: each.term,
                gradeLevels: [12 as const],
                classIds: [],
              },
            ],
      ),
    }).offerings,
    filings: filed.filings,
    lessons: [...lessons].map(
      ([
        id,
        {
          courseId,
          row: { date, start },
        },
      ]) => ({
        id,
        courseId,
        date,
        start,
        end: start + 1,
        teacherIds: [],
        roomIds: [],
        status: "Regular",
      }),
    ),
    links: [
      ...[...lessons].map(
        ([
          id,
          {
            row: { date },
            ids,
          },
        ]) => ({
          id,
          refs: ids.map((each) => SchoolImport.ProviderRef.cases.Entry.make({ date, ids: each })),
        }),
      ),
      ...courseIds.map((id) => ({
        id,
        refs: [SchoolImport.ProviderRef.cases.Resource.make({ type: "CLASS", id: 112 })],
      })),
    ],
  };
};

interface Case {
  readonly name: string;
  readonly rows: ReadonlyArray<ReadonlyArray<CourseFiling.Row>>;
  /** The lessons each course has after the last night. */
  readonly held: Readonly<Record<string, number>>;
}

const nights = (...all: ReadonlyArray<ReadonlyArray<CourseFiling.Row>>) =>
  all.reduce(night, SchoolImport.empty);

/** How many lessons each course has. */
const held = ({
  lessons,
}: Pick<SchoolImport.ImportResult, "lessons">): Readonly<Record<string, number>> =>
  Object.fromEntries(
    Object.entries(Arr.groupBy(lessons, ({ courseId }) => courseId)).map(([id, each]) => [
      id,
      each.length,
    ]),
  );

const parallel = [...weekly("LC"), ...beside("LB")];
const lastTwo = mondays.slice(2);

describe("CourseFiling over nights", () => {
  it.each<Case>([
    {
      name: "keeps a course whole beside a second group in one odd slot",
      rows: [weekly("LC"), [...weekly("LC"), ...beside("LB", ["2026-11-16"])]],
      held: { "MA/12": 4 },
    },
    {
      name: "starts groups that meet at once as a course each",
      rows: [parallel],
      held: { "MA/12/LB": 4, "MA/12/LC": 4 },
    },
    {
      name: "splits a course after two weeks at once, and the old one shows both groups",
      rows: [weekly("LC"), [...weekly("LC"), ...beside("LB", lastTwo)]],
      held: { "MA/12": 4, "MA/12/LC": 4, "MA/12/LB": 2 },
    },
    {
      name: "shows a third group of a split course in the old one too",
      rows: [
        weekly("LC"),
        parallel,
        [...parallel, ...beside("LE", mondays, { start: 60_000_000, ids: [7] })],
      ],
      held: { "MA/12": 8, "MA/12/LC": 4, "MA/12/LB": 4, "MA/12/LE": 4 },
    },
    {
      name: "keeps a group's course under a new teacher, by the entries' numbers",
      rows: [
        parallel,
        [...weekly("LC", mondays.slice(0, 2)), ...weekly("LD", lastTwo), ...beside("LB")],
      ],
      held: { "MA/12/LB": 4, "MA/12/LC": 4 },
    },
    {
      name: "keeps it by the slot when a new plan numbers them anew",
      rows: [
        parallel,
        [
          ...weekly("LC", mondays.slice(0, 2)),
          ...renumbered(weekly("LD", lastTwo)),
          ...beside("LB"),
        ],
      ],
      held: { "MA/12/LB": 4, "MA/12/LC": 4 },
    },
    {
      name: "shows each group's course both new ones when either could follow it",
      rows: [parallel, renumbered([...weekly("LD"), ...beside("LE")])],
      held: { "MA/12/LB": 4, "MA/12/LC": 4, "MA/12/LD": 4, "MA/12/LE": 4 },
    },
    {
      name: "keeps a lesson that the other group's teacher gives",
      rows: [
        [...parallel, ...weekly("LC", ["2026-11-09"], { start: 60_000_000, ids: [7] })],
        [...parallel, ...weekly("LB", ["2026-11-09"], { start: 60_000_000, ids: [7] })],
      ],
      held: { "MA/12/LB": 5, "MA/12/LC": 5 },
    },
    {
      name: "takes no course from a group whose lesson has a substitute",
      rows: [
        parallel,
        [
          ...weekly("LC", mondays.slice(1)),
          ...weekly("LC", ["2026-11-02"], { status: "Changed" }),
          ...beside("LB", mondays.slice(1)),
          ...beside("LD", ["2026-11-02"], { ids: [9] }),
        ],
      ],
      held: { "MA/12/LB": 4, "MA/12/LC": 4 },
    },
    {
      name: "keeps a course another class joins",
      rows: [weekly("LC"), weekly("LC", mondays, { family: "MA/12+13", classes: [112, 113] })],
      held: { "MA/12": 4 },
    },
    {
      name: "leaves a course of other classes alone while it goes on",
      rows: [
        weekly("LC"),
        [
          ...weekly("LC", mondays.slice(1)),
          ...renumbered(weekly("LB", ["2026-11-02"], { family: "MA/12+13", classes: [112, 113] })),
        ],
      ],
      held: { "MA/12": 3, "MA/12+13": 1 },
    },
    {
      name: "leaves the first Halbjahr as it is when the second brings a parallel group",
      rows: [
        weekly("LC", ["2027-01-18", "2027-01-25"]),
        [...weekly("LC", ["2027-01-18", "2027-01-25", ...february]), ...beside("LB", february)],
      ],
      held: { "MA/12": 2, "MA/12/LB": 2, "MA/12/LC": 2 },
    },
    {
      name: "carries a group's course into the second Halbjahr",
      rows: [
        parallel,
        [...weekly("LC", mondays.slice(0, 2)), ...weekly("LD", lastTwo), ...beside("LB")],
        [...weekly("LD", february), ...beside("LB", february)],
      ],
      held: { "MA/12/LB": 2, "MA/12/LC": 2 },
    },
    {
      name: "splits a course a new teacher took over, and both stay to choose",
      rows: [
        parallel,
        [...weekly("LD"), ...beside("LB")],
        [...weekly("LD"), ...beside("LB"), ...beside("LC", mondays, { ids: [9] })],
      ],
      held: { "MA/12/LB": 4, "MA/12/LC": 4, "MA/12/LC+": 4, "MA/12/LD": 4 },
    },
  ])("$name", ({ rows, held: expected }) => {
    const forward = nights(...rows);

    assert.deepStrictEqual(held(forward), expected);

    // The order of WebUntis's answers decides nothing.
    assert.deepStrictEqual(
      nights(...rows.map((each) => each.toReversed())).filings,
      forward.filings,
    );
  });

  // Beta's checkpoint before filings: a run split the course and left it without a lesson.
  it("fills a course again that an older import emptied", () => {
    const { courses, offerings } = nights(weekly("LC"));
    const split = nights(parallel);

    const emptied = {
      ...split,
      filings: [],
      courses: [...courses, ...split.courses],
      offerings: [...offerings, ...split.offerings],
    };

    assert.deepStrictEqual(held(night(emptied, parallel)), {
      "MA/12": 4,
      "MA/12/LB": 4,
      "MA/12/LC": 4,
    });
  });

  const teachers = ["LA", "LB", "LC", "LD"] as const;

  /** The slots of a night's four weeks, each with up to two teachers at once, and their numbers. */
  const plan = Arbitrary.all({
    slots: Arbitrary.array(
      Arbitrary.array(Arbitrary.schema(Schema.Literals(teachers)), { maxLength: 2 }),
      { minLength: 8, maxLength: 8 },
    ),
    anew: Arbitrary.schema(Schema.Boolean),
  });

  // By an entry's number. A new plan with new numbers leaves only the slot, and there only a group
  // nobody knew may be the one that was there before.
  it.prop(
    "never takes a course's lesson away while its entry, or only a stranger, stands in its slot",
    { plans: Arbitrary.array(plan, { minLength: 2, maxLength: 4 }) },
    ({ plans }) => {
      let state = SchoolImport.empty;

      for (const [index, { slots, anew }] of plans.entries()) {
        const rows = slots.flatMap((taught, at) =>
          Arr.dedupe(taught).map((teacher, which) =>
            row(teacher, mondays[at % 4] ?? "", {
              start: at < 4 ? 28_800_000 : 41_400_000,
              ids: [(anew ? (index + 1) * 1_000 : 0) + at * 10 + which],
            }),
          ),
        );

        const known = new Set(state.filings.map(({ group }) => group));
        const next = night(state, rows);
        const now = new Set(next.lessons.map(({ id }) => id));

        for (const { id, date, start } of state.lessons) {
          const there = rows.filter((each) => each.date === date && each.start === start);

          const strange = there.every(
            ({ family, teachers: of }) => !known.has(`${family}/${of.join("+")}`),
          );

          const numbers = new Set(
            state.links.flatMap((link) =>
              link.id === id
                ? link.refs.flatMap((ref) => (ref._tag === "Entry" ? ref.ids : []))
                : [],
            ),
          );

          const stands = there.some(({ ids }) => ids.some((each) => numbers.has(each)));
          const stays = stands || (anew && there.length > 0 && strange);

          assert.isTrue(!stays || now.has(id), id);
        }

        state = next;
      }
    },
    { arbitrary: { runs: 2_000 } },
  );
});
