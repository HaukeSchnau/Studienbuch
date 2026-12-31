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
  readonly byDay?: boolean;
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
const december = ["2026-11-30", "2026-12-07"];
const january = ["2027-01-18", "2027-01-25"];
const joined = { family: "MA/12+13", classes: [112, 113] };

/** One added lesson on 5 November. */
const added = (teacher: string) => row(teacher, "2026-11-05", { status: "Added", ids: [900] });

/** A double lesson of `LC`'s, two entries as one. */
const double = row("LC", "2026-11-09", { start: 28_800_000, ids: [1001, 1002] });

/** `LC`'s lessons with the first one cancelled, and `LB`'s in its slot. */
const stoodIn = [
  ...weekly("LC", mondays.slice(0, 1), { status: "Cancelled" }),
  ...weekly("LC", mondays.slice(1)),
  ...beside("LB", mondays.slice(0, 1)),
];

/** The same once `LC`'s lesson is back and `LB`'s is called off. */
const calledOff = [...weekly("LC"), ...beside("LB", mondays.slice(0, 1), { status: "Cancelled" })];

/** The same when `LB`'s has another room. */
const inAnotherRoom = stoodIn.map((each) =>
  each.teachers.includes("LB") ? { ...each, status: "Changed" as const } : each,
);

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
      name: "keeps a course whose teacher comes later, also when a second group starts with them",
      rows: [weekly(""), parallel],
      held: { "MA/12": 4, "MA/12/LB": 4, "MA/12/LC": 4 },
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
      name: "takes a group over beside the other one's cancelled lesson",
      rows: [
        parallel,
        [
          ...weekly("LC", mondays.slice(0, 3)),
          ...weekly("LC", mondays.slice(3), { status: "Cancelled" }),
          ...beside("LB", mondays.slice(0, 3)),
          ...beside("LD", mondays.slice(3)),
        ],
        [
          ...weekly("LC", [...mondays.slice(3), "2026-11-30"]),
          ...beside("LD", [...mondays.slice(3), "2026-11-30"]),
        ],
      ],
      held: { "MA/12/LB": 2, "MA/12/LC": 2 },
    },
    {
      name: "keeps a group's course whose teacher left, also in weeks the plan shows later",
      rows: [
        parallel,
        [...weekly(""), ...beside("LB")],
        [...weekly("", december), ...beside("LB", december)],
      ],
      held: { "MA/12/LB": 2, "MA/12/LC": 2 },
    },
    {
      name: "gives another group in a cancelled lesson's slot its day, though its teacher adds one",
      rows: [weekly("LC"), [...stoodIn, added("LB")]],
      held: { "MA/12": 5, "MA/12/LB@2026-11-02": 1 },
    },
    {
      name: "leaves that day's course its lesson when it is called off",
      rows: [stoodIn, calledOff],
      held: { "MA/12": 4, "MA/12/LB@2026-11-02": 1 },
    },
    {
      name: "leaves it that by day too",
      rows: [stoodIn, { rows: calledOff, byDay: true }],
      held: { "MA/12": 4, "MA/12/LB@2026-11-02": 1 },
    },
    {
      name: "leaves it that when its room changes",
      rows: [stoodIn, inAnotherRoom],
      held: { "MA/12": 4, "MA/12/LB@2026-11-02": 1 },
    },
    {
      name: "keeps a lesson that a teacher with a course of that day takes over in another room",
      rows: [
        [...stoodIn, row("LC", "2026-11-02", { start: 28_800_000, ids: [10] })],
        [row("LB", "2026-11-02", { start: 28_800_000, ids: [10], status: "Changed" })],
      ],
      held: { "MA/12": 1 },
    },
    {
      name: "files a moved lesson with its group's new teacher by day",
      rows: [
        parallel,
        {
          rows: [
            row("LD", "2026-11-03", { ids: [numberOf("2026-11-02")] }),
            ...weekly("LD", mondays.slice(1)),
            ...beside("LB"),
          ],
          byDay: true,
        },
      ],
      held: { "MA/12/LB": 4, "MA/12/LC": 4 },
    },
    {
      name: "keeps an added lesson of a split course under another teacher",
      rows: [weekly("LC"), [...parallel, added("LD")], [...parallel, added("LE")]],
      held: { "MA/12": 5, "MA/12/LB": 4, "MA/12/LC": 4, "MA/12/LE": 1 },
    },
    {
      // LD's course comes from one substituted lesson. Once LD teaches as planned, the old course goes on.
      name: "keeps a split course a lesson whose group has had a course of its own since a substitution",
      rows: [
        weekly("LC"),
        [
          ...weekly("LC", mondays.slice(0, 2)),
          ...beside("LB", mondays.slice(0, 2)),
          row("LD", "2026-11-16", { status: "Changed" }),
        ],
        renumbered([
          ...weekly("LC", mondays.slice(0, 2)),
          ...beside("LB", mondays.slice(0, 2)),
          row("LD", "2026-11-16"),
        ]),
      ],
      held: { "MA/12": 3, "MA/12/LB": 2, "MA/12/LC": 2, "MA/12/LD": 1 },
    },
    {
      name: "names no course after a group when another one has the name",
      rows: [
        parallel,
        [...weekly("LD"), ...beside("LB")],
        [...weekly("LD", february), ...beside("LB", february)],
        renumbered(weekly("LC", february)),
      ],
      held: { "MA/12/LB": 2, "MA/12/LC": 2, "MA/12/LC+": 2 },
    },
    {
      name: "keeps a course that another class joins week by week in a new plan",
      rows: [
        weekly("LC"),
        renumbered([...weekly("LC", mondays.slice(0, 2), joined), ...weekly("LC", lastTwo)]),
        renumbered(weekly("LC", mondays, joined)),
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

  it.each([
    {
      name: "spans two Halbjahre",
      rows: [...weekly("LC", [...january, ...february]), ...beside("LB", february)],
      before: weekly("LC", january),
    },
    {
      name: "has a course of one day",
      rows: stoodIn,
      before: weekly("LC"),
    },
  ])("changes nothing on a checkpoint without filings that $name", ({ rows, before }) => {
    const state = runs([{ rows: before }, { rows }]);

    assert.deepStrictEqual(store({ ...state, filings: [] }, { rows }), state);
  });

  it("keeps a group's course on a checkpoint without filings when all its lessons change", () => {
    const state = store(SchoolImport.empty, { rows: parallel });
    const rows = [...weekly("LC", mondays, { status: "Changed" }), ...beside("LB")];

    assert.deepStrictEqual(held(store({ ...state, filings: [] }, { rows })), {
      "MA/12/LB": 4,
      "MA/12/LC": 4,
    });
  });

  /** An entry of a slot: its teacher, `""` for none, and what else the plan says of it. */
  const entry = Arbitrary.all({
    teacher: Arbitrary.schema(Schema.Literals(["LA", "LB", "LC", "LD", ""])),
    status: Arbitrary.schema(
      Schema.Literals(["Regular", "Regular", "Cancelled", "Added", "Changed"]),
    ),
    isJoined: Arbitrary.schema(Schema.Boolean),
    isDouble: Arbitrary.schema(Schema.Boolean),
  });

  /** A run's eight slots over two Halbjahre, each with up to two entries at once. */
  const plan = Arbitrary.all({
    slots: Arbitrary.array(Arbitrary.array(entry, { maxLength: 2 }), {
      minLength: 8,
      maxLength: 8,
    }),
    /** The run numbers every entry anew. */
    anew: Arbitrary.schema(Schema.Boolean),
    byDay: Arbitrary.schema(Schema.Boolean),
  });

  const dates = [...january, ...february];

  interface Plan {
    readonly slots: ReadonlyArray<
      ReadonlyArray<{
        readonly teacher: string;
        readonly status: CourseFiling.Row["status"];
        readonly isJoined: boolean;
        readonly isDouble: boolean;
      }>
    >;
    readonly anew: boolean;
  }

  const rowsOf = ({ slots, anew }: Plan, index: number) =>
    slots.flatMap((entries, at) =>
      entries.map(({ teacher, status, isJoined, isDouble }, which) => {
        const id = (anew ? (index + 1) * 1_000 : 0) + at * 10 + which;

        const more = {
          start: at < 4 ? 28_800_000 : 41_400_000,
          status,
          ids: isDouble ? [id, id + 5] : [id],
        };

        return row(teacher, dates[at % 4] ?? "", isJoined ? { ...more, ...joined } : more);
      }),
    );

  // By an entry's number. A new plan with new numbers leaves only the slot, and there only groups
  // of the course's family that the Halbjahr doesn't know may be the one that was there before.
  it.prop(
    "never takes an offered course's lesson away while its entry, or only a stranger, is there",
    { plans: Arbitrary.array(plan, { minLength: 2, maxLength: 5 }) },
    ({ plans }) => {
      let state = SchoolImport.empty;

      for (const [index, each] of plans.entries()) {
        const rows = rowsOf(each, index);
        const byDay = each.byDay && index > 0;
        const next = store(state, { rows, byDay });
        const now = new Set(next.lessons.map(({ id }) => id));
        const offered = new Set<string>(state.offerings.map(({ id }) => id));
        const refs = new Map(state.links.map((link) => [link.id, link.refs]));

        for (const { id, courseId, date, start } of state.lessons) {
          const term = date < "2027-02-01" ? first : second;

          // Its own group's filing, else one of the groups it shows.
          const naming = state.filings.filter(
            (each) => each.termId === term && [each.courseId, ...each.also].includes(courseId),
          );

          const filing = naming.find((each) => each.courseId === courseId) ?? naming[0];

          // A course the Halbjahr doesn't offer can't be chosen, and one that only an added lesson
          // made isn't remembered: its teacher could otherwise take no group over later.
          if (!offered.has(CourseOffering.idFor(courseId, term)) || filing === undefined) continue;

          const numbers = new Set(
            (refs.get(id) ?? []).flatMap((ref) => (ref._tag === "Entry" ? ref.ids : [])),
          );

          for (const { ids, start: at } of rows.filter((each) => each.date === date)) {
            if (!ids.some((each) => numbers.has(each))) continue;

            assert.isTrue(now.has(`${courseId} ${date} ${String(at)}`), id);
          }

          const there = rows.filter((each) => each.date === date && each.start === start);

          const isStrange = there.every(
            ({ family, teachers }) =>
              family === filing.family &&
              !state.filings.some(
                (each) => each.termId === term && each.group === `${family}/${teachers.join("+")}`,
              ),
          );

          assert.isTrue(!each.anew || there.length === 0 || !isStrange || now.has(id), id);
        }

        assert.deepStrictEqual(
          store(state, { rows: rows.toReversed(), byDay }).filings,
          next.filings,
        );

        state = next;
      }
    },
    // The same plans every time: about one in a hundred thousand meets a gap ADR 0057 leaves, which would fail
    // a change that has nothing to do with it. Another seed or more runs look further.
    { arbitrary: { runs: 2_000, seed: 1 } },
  );
});
