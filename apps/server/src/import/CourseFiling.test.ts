import { assert, describe, it } from "@effect/vitest";
import { Course, CourseOffering, Subject, Term } from "@stu/core";
import * as Arbitrary from "effect/Arbitrary";
import * as Arr from "effect/Array";
import * as Schema from "effect/Schema";
import { CourseFiling } from "./CourseFiling.ts";
import { SchoolImport } from "./SchoolImport.ts";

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

/** One run's window, at night unless `byDay`. */
interface Run {
  readonly rows: ReadonlyArray<CourseFiling.Row>;
  readonly byDay?: true;
}

/** The store after a run that read its window completely, as `NaiveImport` files its entries. */
const store = (previous: SchoolImport.ImportResult, { rows, byDay }: Run) => {
  const nightly = byDay !== true;
  const before = CourseFiling.before(previous, [first, second]);
  const filed = CourseFiling.file({ rows, before, nightly, idOf });
  const unattributed: Array<{ date: string; ids: ReadonlyArray<number> }> = [];

  const lessons = new Map<
    string,
    { courseId: Course.Id; row: CourseFiling.Row; ids: Array<ReadonlyArray<number>> }
  >();

  for (const each of rows) {
    const into = filed.of(each).filter((id) => nightly || before.known(id));

    assert.strictEqual(new Set(into).size, into.length);

    if (into.length === 0) unattributed.push({ date: each.date, ids: each.ids });

    for (const courseId of into) {
      const id = `${courseId} ${each.date} ${String(each.start)}`;
      const lesson = lessons.get(id) ?? { courseId, row: each, ids: [] };

      lesson.ids.push(each.ids);
      lessons.set(id, lesson);
    }
  }

  for (const { courseId, also } of filed.filings) assert.notInclude(also, courseId);

  const courseIds = Arr.dedupe([...lessons.values()].map(({ courseId }) => courseId));

  const offerings = rows.flatMap((each) => {
    const { term } = each;

    return term === undefined || !nightly
      ? []
      : filed.of(each).map((courseId) => ({
          id: CourseOffering.idFor(courseId, term),
          courseId,
          termId: term,
          gradeLevels: [12 as const],
          classIds: [],
        }));
  });

  return SchoolImport.apply(previous, {
    ...SchoolImport.empty,
    courses: courseIds.map((id) => ({ id, name: "MA", subjectId: Subject.Id.make("ma") })),
    offerings,
    filings: filed.filings,
    lessons: [...lessons].map(
      ([
        id,
        {
          courseId,
          row: { date, start, status },
        },
      ]) => ({
        id,
        courseId,
        date,
        start,
        end: start + 1,
        teacherIds: [],
        roomIds: [],
        status,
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
    covers: [{ rows: "lessons", start: "2026-08-01", end: "2027-07-31" }],
    unattributed,
  });
};

const runs = (all: ReadonlyArray<Run>) => all.reduce(store, SchoolImport.empty);

/** How many lessons each course has from `from` on. */
const held = (
  { lessons }: Pick<SchoolImport.ImportResult, "lessons">,
  from = "",
): Readonly<Record<string, number>> =>
  Object.fromEntries(
    Object.entries(
      Arr.groupBy(
        lessons.filter(({ date }) => from <= date),
        ({ courseId }) => courseId,
      ),
    ).map(([id, each]) => [id, each.length]),
  );

const parallel = [...weekly("LC"), ...beside("LB")];
const lastTwo = mondays.slice(2);
const january = ["2027-01-18", "2027-01-25"];
const joined = { family: "MA/12+13", classes: [112, 113] };

/** A double lesson of `LC`'s, two entries as one. */
const double = row("LC", "2026-11-09", { start: 28_800_000, ids: [1001, 1002] });

interface Case {
  readonly name: string;
  readonly rows: ReadonlyArray<ReadonlyArray<CourseFiling.Row> | Run>;
  /** The lessons each course has after the last run. */
  readonly held: Readonly<Record<string, number>>;
}

const asRun = (each: Case["rows"][number]): Run => ("rows" in each ? each : { rows: each });

describe("CourseFiling from run to run", () => {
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
        weekly("LC", january),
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
    {
      name: "keeps a lesson when a double one is split and the other group's teacher has half",
      rows: [
        [...parallel, double],
        [
          ...parallel,
          { ...double, ids: [1001] },
          row("LB", "2026-11-09", { start: 31_500_000, ids: [1002] }),
        ],
      ],
      held: { "MA/12/LB": 5, "MA/12/LC": 6 },
    },
    {
      name: "keeps a course that another class joins week by week",
      rows: [
        weekly("LC"),
        [...weekly("LC", mondays.slice(0, 3), joined), ...weekly("LC", mondays.slice(3))],
        weekly("LC", [...mondays, "2026-11-30"], joined),
      ],
      held: { "MA/12": 5 },
    },
    {
      name: "leaves an entry that becomes another subject to that subject's course",
      rows: [
        weekly("LC"),
        [
          ...weekly("LC", mondays.slice(1)),
          ...weekly("LC", ["2026-11-02"], { family: "PH/12", subject: "PH" }),
        ],
      ],
      held: { "MA/12": 3, "PH/12": 1 },
    },
    {
      name: "keeps the second Halbjahr's course under a teacher of the first, by day and after it",
      rows: [
        parallel,
        weekly("LC", february),
        { rows: weekly("LB", february), byDay: true },
        weekly("LB", february),
      ],
      held: { "MA/12/LC": 2 },
    },
    {
      name: "keeps the second Halbjahr's one course whole beside an odd slot, whoever teaches it",
      rows: [
        parallel,
        weekly("LC", february),
        weekly("LD", february),
        [...weekly("LD", february), ...beside("LE", february.slice(0, 1))],
      ],
      held: { "MA/12/LC": 2 },
    },
    {
      name: "gives each split a new course, also the second one",
      rows: [
        parallel,
        [...weekly("LD"), ...beside("LB")],
        [...weekly("LD"), ...beside("LB"), ...beside("LC", mondays, { ids: [9] })],
        [...weekly("LD"), ...beside("LB"), ...beside("LE", mondays, { ids: [9] })],
        [
          ...weekly("LD"),
          ...beside("LB"),
          ...beside("LE", mondays, { ids: [9] }),
          ...beside("LC", mondays, { ids: [10] }),
        ],
      ],
      held: {
        "MA/12/LB": 4,
        "MA/12/LC": 4,
        "MA/12/LC+": 4,
        "MA/12/LC++": 4,
        "MA/12/LD": 4,
        "MA/12/LE": 4,
      },
    },
    {
      name: "leaves a cancelled lesson's course alone by day, however often a group is beside it",
      rows: [
        weekly("LC"),
        {
          rows: [
            ...weekly("LC", mondays, { status: "Cancelled" }),
            ...beside("LB", mondays.slice(0, 2)),
          ],
          byDay: true,
        },
      ],
      held: { "MA/12": 4 },
    },
  ])("$name", ({ rows, held: expected }) => {
    const forward = runs(rows.map(asRun));

    assert.deepStrictEqual(held(forward), expected);

    // The order of WebUntis's answers decides nothing.
    const reversed = runs(
      rows.map(asRun).map((each) => ({ ...each, rows: each.rows.toReversed() })),
    );

    assert.deepStrictEqual([held(reversed), reversed.filings], [expected, forward.filings]);
  });

  // A checkpoint from before filings, whose run split the course and left it without a lesson.
  it("fills a course again that an older import emptied", () => {
    const whole = store(SchoolImport.empty, { rows: weekly("LC") });
    const split = store(SchoolImport.empty, { rows: parallel });

    const emptied = {
      ...split,
      filings: [],
      courses: [...whole.courses, ...split.courses],
      offerings: [...whole.offerings, ...split.offerings],
    };

    assert.deepStrictEqual(held(store(emptied, { rows: parallel })), {
      "MA/12": 4,
      "MA/12/LB": 4,
      "MA/12/LC": 4,
    });
  });

  it("changes nothing on a checkpoint without filings that spans two Halbjahre", () => {
    const rows = [...weekly("LC", [...january, ...february]), ...beside("LB", february)];
    const before = runs([{ rows: weekly("LC", january) }, { rows }]);

    assert.deepStrictEqual(store({ ...before, filings: [] }, { rows }), before);
  });

  const teachers = ["LA", "LB", "LC", "LD"] as const;

  /** A run's eight slots over two Halbjahre, each with up to two teachers at once. */
  const plan = Arbitrary.all({
    slots: Arbitrary.array(
      Arbitrary.array(Arbitrary.schema(Schema.Literals(teachers)), { maxLength: 2 }),
      { minLength: 8, maxLength: 8 },
    ),
    /** The run numbers every entry anew. */
    anew: Arbitrary.schema(Schema.Boolean),
    byDay: Arbitrary.schema(Schema.Boolean),
  });

  const dates = [...january, ...february];

  // By an entry's number. A new plan with new numbers leaves only the slot, and there only a group
  // the Halbjahr doesn't know may be the one that was there before.
  it.prop(
    "never takes a course's lesson away while its entry, or only a stranger, stands in its slot",
    { plans: Arbitrary.array(plan, { minLength: 2, maxLength: 5 }) },
    ({ plans }) => {
      let state = SchoolImport.empty;

      for (const [index, { slots, anew, byDay }] of plans.entries()) {
        const rows = slots.flatMap((taught, at) =>
          Arr.dedupe(taught).map((teacher, which) =>
            row(teacher, dates[at % 4] ?? "", {
              start: at < 4 ? 28_800_000 : 41_400_000,
              ids: [(anew ? (index + 1) * 1_000 : 0) + at * 10 + which],
            }),
          ),
        );

        const known = new Set(state.filings.map(({ termId, group }) => `${termId} ${group}`));
        const next = store(state, byDay && index > 0 ? { rows, byDay } : { rows });
        const now = new Set(next.lessons.map(({ id }) => id));

        for (const { id, date, start } of state.lessons) {
          const there = rows.filter((each) => each.date === date && each.start === start);

          const strange = there.every(
            ({ term, family, teachers: of }) =>
              !known.has(`${term ?? ""} ${family}/${of.join("+")}`),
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

        assert.deepStrictEqual(
          store(
            state,
            byDay && index > 0 ? { rows: rows.toReversed(), byDay } : { rows: rows.toReversed() },
          ).filings,
          next.filings,
        );

        state = next;
      }
    },
    { arbitrary: { runs: 2_000 } },
  );
});
