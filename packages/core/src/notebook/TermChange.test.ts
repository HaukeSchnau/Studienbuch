import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import { CivilTime } from "../civil-time/CivilTime.ts";
import { Course } from "../school/Course.ts";
import type { CourseOffering } from "../school/CourseOffering.ts";
import { SchoolYear } from "../school/SchoolYear.ts";
import { Subject } from "../school/Subject.ts";
import { Term } from "../school/Term.ts";
import { Fixture } from "../testing/Fixture.ts";
import { Timetable } from "../timetable/Timetable.ts";
import type { Enrollment } from "./Enrollment.ts";
import { TermChange } from "./TermChange.ts";

const { date } = Fixture;

const term = (id: string, year: string, start: string, end: string) => ({
  id,
  row: {
    schoolYearId: SchoolYear.Id.make(year),
    name: id,
    dates: { start: date(start), end: date(end) },
  },
});

/** Subjects numbered by course as at IGS, so only their letters say that two are the same. */
const subjectOf = new Map([
  ["ma", "MA1"],
  ["ma-a", "MA2"],
  ["ma-b", "MA3"],
  ["ma-c", "MA4"],
  ["de", "DE1"],
  ["ku", "KU1"],
  ["bi", "BI1"],
  ["sf", "SF1"],
  ["wn", "WN1"],
  ["de-a", "DE2"],
  ["ku-a", "KU2"],
]);

const chosen = (termId: string, ...courses: ReadonlyArray<string>): Enrollment.Row => ({
  termId: Term.Id.make(termId),
  gradeLevel: 11,
  courseIds: courses.map((id) => Course.Id.make(id)),
});

const offered = (termId: string, ...courses: ReadonlyArray<string>) =>
  courses.map((id): CourseOffering.Row => ({
    courseId: Course.Id.make(id),
    termId: Term.Id.make(termId),
    gradeLevels: [11],
    classIds: [],
    groupKey: id,
  }));

/** A group of the summer that everybody takes one of the courses from. */
const compulsory = (groupKey: string, ...courses: ReadonlyArray<string>) =>
  offered("summer", ...courses).map((each) => ({ ...each, groupKey, choiceRequired: true }));

/** The weekday each course has its lesson on. */
const weekday = new Map([
  ["bi", 1],
  ["de", 2],
  ["ku", 3],
  ["ma", 4],
  ["ma-a", 4],
  ["ma-b", 4],
  ["ma-c", 5],
  ["sf", 4],
  ["wn", 4],
]);

/** The courses that meet every other week: the first on 4 February, the second on the 11th. */
const fortnightly = ["sf", "wn"];

const isItsWeek = (id: string, day: CivilTime.PlainDate) => {
  const weeks = Math.floor(CivilTime.daysUntil(date("2027-02-01"), day) / 7);

  return !fortnightly.includes(id) || Math.abs(weeks) % 2 === fortnightly.indexOf(id);
};

type Runs = Readonly<Record<string, readonly [from: string, to: string]>>;

/** What the school does on a day: when each course has lessons, and which the summer offers. */
interface School {
  readonly runs: Runs;
  readonly offers: ReadonlyArray<string>;
  /** Days on which the whole school does something else. */
  readonly events?: ReadonlyArray<string>;
}

const allYear = ["2026-08-01", "2027-07-07"] as const;
const last = ["bi", "de", "ku", "ma"];
const same: School = { runs: { bi: allYear, de: allYear, ku: allYear, ma: allYear }, offers: last };

/** `school` until the day before `day`, and `then` from it on. */
const from =
  (day: string, then: School, school = same) =>
  (today: string) =>
    today < day ? school : then;

/** `school` with a course's lessons from one day to another. */
const running = (runs: Runs, ...added: ReadonlyArray<string>): School => ({
  runs: { ...same.runs, ...runs },
  offers: [...last, ...added],
});

/** Lower Saxony's days without school in the summer Halbjahr of 2027. */
const closures = [
  ["Halbjahresferien", "2027-02-01", "2027-02-02"],
  ["Osterferien", "2027-03-22", "2027-04-03"],
  ["Himmelfahrt", "2027-05-06", "2027-05-07"],
  ["Pfingsten", "2027-05-17", "2027-05-18"],
].map(([name = "", start = "", end = ""]) => ({
  name,
  dates: [{ start: date(start), end: date(end) }],
}));

/** WebUntis's school year ends with the lessons, and the import reads no further. */
const lastDay = date("2027-07-07");

/**
 * What a device holds on `today`: the import reads 27 days ahead, changes no lesson before today, and
 * takes one away 28 days after its day. An offering stays once the summer had it.
 */
const device = (
  today: string,
  enrollments: ReadonlyArray<Enrollment.Row>,
  school: (day: string) => School,
): TermChange.Held => {
  const now = date(today);
  const day = (offset: number) => CivilTime.addDays(now, offset);
  const taken = new Set<string>(enrollments.flatMap(({ courseIds }) => courseIds));

  const lessons = Array.from({ length: Timetable.keptDays * 2 }, (_, index) => {
    const on = day(index - Timetable.keptDays);
    const iso = CivilTime.format(on);
    // A past lesson is the one the plan had on its day.
    const { runs, events = [] } = school(iso < today ? iso : today);

    return Object.entries(runs).flatMap(([id, [start, end]]) =>
      taken.has(id) &&
      CivilTime.dayOfWeek(on) === weekday.get(id) &&
      isItsWeek(id, on) &&
      start <= iso &&
      iso <= end &&
      !events.includes(iso) &&
      !closures.some(({ dates }) => dates.some((range) => CivilTime.contains(range, on)))
        ? [{ courseId: Course.Id.make(id), date: on, status: "Regular" as const }]
        : [],
    );
  }).flat();

  return {
    enrollments,
    terms: [
      term("summer", "2026", "2027-02-01", "2027-07-31"),
      term("winter", "2026", "2026-08-01", "2027-01-31"),
      term("next", "2027", "2027-08-01", "2028-01-31"),
    ],
    offerings: [
      ...offered("winter", ...last, "ma-c", ...fortnightly),
      ...offered("summer", ...school(today).offers),
    ],
    courses: new Map([...subjectOf.keys()].map((id) => [id, { subjectId: Subject.Id.make(id) }])),
    subjects: new Map([...subjectOf].map(([id, name]) => [id, { name, shortName: name }])),
    plan: {
      lessons,
      closures,
      coveredUntil: Order.min(CivilTime.order)(day(27), lastDay),
    },
  };
};

/** The change in a line: what goes on, and each missing course with those that may stand for it. */
const line = (change: TermChange.Change) =>
  TermChange.Change.$match(change, {
    None: () => "nothing",
    Same: ({ row }) => `same ${row.courseIds.join(" ")}`,
    Named: ({ row, missing }) =>
      `${row.courseIds.join(" ")}, missing ${missing
        .map(({ courseId, instead }) => [courseId, ...instead].join(" > "))
        .join(", ")}`,
    Choose: ({ row }) => `choose, with ${row.courseIds.join(" ")}`,
  });

const winter = chosen("winter", ...last);
const answered = [winter, chosen("summer", ...last)];

/** Each day from 7 January to the last lesson's on which `say` finds something else. */
const asked = (
  enrollments: ReadonlyArray<Enrollment.Row>,
  school: (day: string) => School,
  say = line,
): ReadonlyArray<string> => {
  const said: Array<string> = [];
  let before = "nothing";

  for (
    let day = date("2027-01-07");
    CivilTime.order(day, lastDay) <= 0;
    day = CivilTime.addDays(day, 1)
  ) {
    const today = CivilTime.format(day);
    const now = say(TermChange.on(device(today, enrollments, school), day));

    if (now !== before) said.push(`${today} ${now}`);

    before = now;
  }

  return said;
};

const groups = ["ma-a", "ma-b"];
const until = (day: string) => ["2026-08-01", day] as const;
const since = (day: string, end = "2027-07-07") => [day, end] as const;

const beforeAbitur = (runs: Runs): School => ({
  ...running(
    {
      ...Object.fromEntries([...last, "sf"].map((id) => [id, until("2027-03-12")])),
      de: until("2027-04-30"),
      ...runs,
    },
    ...groups,
    "sf",
  ),
  // The Seminarfach's last lesson is on 18 February.
  events: ["2027-03-04"],
});

describe("TermChange.on, day by day", () => {
  it.each<{
    readonly name: string;
    readonly enrollments: ReadonlyArray<Enrollment.Row>;
    readonly school: (day: string) => School;
    readonly said: ReadonlyArray<string>;
  }>([
    {
      name: "asks for a yes from the day ten school days of the Halbjahr are in the plan",
      enrollments: [winter],
      school: () => same,
      said: ["2027-01-20 same bi de ku ma"],
    },
    {
      name: "asks nothing of a student who said yes",
      enrollments: answered,
      school: () => same,
      said: [],
    },
    // A course that nothing new replaces is named once four weeks show no lesson. From 17 March a device
    // can't tell it from one that ended later, whose lessons have left it.
    {
      name: "names a course that ends with the winter, though it is still offered",
      enrollments: [winter],
      school: () => running({ ku: until("2027-01-31") }),
      said: ["2027-02-03 bi de ma, missing ku", "2027-03-17 nothing"],
    },
    {
      name: "names one that is only offered to others now, until the student answers",
      enrollments: [winter],
      school: () => ({ ...same, offers: ["bi", "de", "ma"] }),
      said: ["2027-02-03 bi de ma, missing ku"],
    },
    {
      name: "misses no course of every other week that lost its day to a whole-school one",
      enrollments: [chosen("winter", ...last, ...fortnightly)],
      school: () => ({
        ...running({ sf: allYear, wn: allYear }, ...fortnightly),
        events: ["2027-02-11"],
      }),
      // It can tell once the second one's next lesson is in the plan, on 25 February.
      said: ["2027-01-29 same bi de ku ma sf wn"],
    },
    {
      name: "misses no course during a Praktikum of three weeks",
      enrollments: [winter],
      school: () => ({
        ...same,
        events: Array.from({ length: 19 }, (_, index) =>
          CivilTime.format(CivilTime.addDays(date("2027-02-08"), index)),
        ),
      }),
      said: ["2027-02-03 same bi de ku ma"],
    },
    {
      name: "names both groups of a course that splits",
      enrollments: [winter],
      school: () => running({ ma: until("2027-01-31") }, ...groups),
      said: ["2027-01-20 bi de ku, missing ma > ma-a > ma-b"],
    },
    // The school copies the old plan into February and replaces it in the second week.
    {
      name: "names a replaced course the same day, though its last lesson is still on the device",
      enrollments: [winter],
      school: from("2027-02-08", running({ ma: until("2027-02-07") }, ...groups)),
      said: ["2027-01-20 same bi de ku ma", "2027-02-08 bi de ku, missing ma > ma-a > ma-b"],
    },
    {
      name: "names it until late March to a student who had said yes",
      enrollments: answered,
      school: from("2027-02-08", running({ ma: until("2027-02-07") }, ...groups)),
      said: ["2027-02-08 bi de ku, missing ma > ma-a > ma-b", "2027-03-24 nothing"],
    },
    {
      name: "names the group a student took, by what is left to take",
      enrollments: [winter, chosen("summer", "bi", "de", "ku", "ma-a")],
      school: from(
        "2027-02-08",
        running({ ma: until("2027-01-31"), "ma-a": until("2027-02-07") }, ...groups),
        running({ ma: until("2027-01-31"), "ma-a": since("2027-02-01") }, "ma-a"),
      ),
      said: ["2027-02-08 bi de ku, missing ma-a > ma-b", "2027-03-24 nothing"],
    },
    {
      name: "names every replaced one to a student who said yes, as the step would offer them again",
      enrollments: answered,
      school: from("2027-02-08", {
        runs: Object.fromEntries(last.map((id) => [id, until("2027-02-07")])),
        offers: [...last, "ma-a", "ku-a", "de-a"],
      }),
      said: ["2027-02-08 bi, missing de > de-a, ku > ku-a, ma > ma-a", "2027-03-24 nothing"],
    },
    // Its students join a course the winter had, which isn't theirs to guess.
    {
      name: "names a course that is merged into another one",
      enrollments: [winter],
      school: from("2027-02-08", running({ ma: until("2027-02-07") }, "ma-c")),
      said: [
        "2027-01-20 same bi de ku ma",
        "2027-02-08 bi de ku, missing ma",
        "2027-03-17 nothing",
      ],
    },
    {
      name: "does so for a student who had said yes",
      enrollments: answered,
      school: from("2027-02-08", running({ ma: until("2027-02-07") }, "ma-c")),
      said: ["2027-02-08 bi de ku, missing ma", "2027-03-17 nothing"],
    },
    {
      name: "names what is sure before it can tell of another course",
      enrollments: [winter],
      school: () => running({ ku: until("2027-01-31"), ma: until("2027-01-31") }, ...groups),
      said: [
        "2027-01-20 bi de ku, missing ma > ma-a > ma-b",
        "2027-02-03 bi de, missing ku, ma > ma-a > ma-b",
        "2027-03-17 bi de ku, missing ma > ma-a > ma-b",
      ],
    },
    // They have nothing to choose, and may keep it for its grades.
    {
      name: "doesn't name a confirmed course that ends without another one instead",
      enrollments: answered,
      school: from("2027-02-08", running({ ku: until("2027-02-07") })),
      said: [],
    },
    {
      name: "is done once the student took a group, also beside the dropped course",
      enrollments: [winter, chosen("summer", ...last, "ma-a")],
      school: () => running({ ma: until("2027-01-31"), "ma-a": since("2027-02-01") }, ...groups),
      said: [],
    },
    {
      name: "is not calmed by a second course of the subject the student had all along",
      enrollments: [chosen("winter", ...last, "ma-c")],
      school: () => running({ ma: until("2027-01-31"), "ma-c": allYear }, "ma-c", "ma-a"),
      said: ["2027-01-20 bi de ku ma-c, missing ma > ma-a"],
    },
    // Jahrgang 13: most lessons end before Easter, here on 12 March, those of the exam courses on 30 April.
    {
      name: "blames no course once the lessons before the Abitur run out",
      enrollments: [
        chosen("winter", ...last, "sf"),
        chosen("summer", "bi", "de", "ku", "ma-a", "sf"),
      ],
      school: () =>
        beforeAbitur({ ma: until("2027-01-31"), "ma-a": since("2027-02-01", "2027-03-12") }),
      said: [],
    },
    {
      // Four weeks after its last lesson an ended course looks like a replaced one, so the app asks.
      name: "goes on asking the same then",
      enrollments: [chosen("winter", ...last, "sf")],
      school: () => beforeAbitur({}),
      said: [
        "2027-01-20 same bi de ku ma sf",
        "2027-03-19 nothing",
        "2027-04-09 bi de ku sf, missing ma > ma-a > ma-b",
      ],
    },
    {
      name: "lets the student choose again when three are missing",
      enrollments: [winter],
      school: () =>
        running(Object.fromEntries(["bi", "de", "ku"].map((id) => [id, until("2027-01-31")]))),
      said: ["2027-02-03 choose, with ma", "2027-03-17 nothing"],
    },
    {
      name: "lets the student choose again when every course got a new one",
      enrollments: [chosen("winter", "ma")],
      school: () => running({ ma: until("2027-01-31") }, "ma-a"),
      said: ["2027-01-20 choose, with "],
    },
  ])("$name", ({ enrollments, school, said }) => {
    expect(asked(enrollments, school)).toEqual(said);
  });
});

/** From which Halbjahr a course may be missing, as the plan is too short to tell. */
const mayLack = (change: TermChange.Change) =>
  change._tag === "None" && change.tooShort !== undefined
    ? `from ${CivilTime.format(change.tooShort.start)}`
    : "nothing";

// The slip waits for four weeks without a lesson. Until then a day would call the course's time free.
describe("TermChange.on, while the plan is too short", () => {
  it.each<{
    readonly name: string;
    readonly enrollments: ReadonlyArray<Enrollment.Row>;
    readonly school: (day: string) => School;
    readonly said: ReadonlyArray<string>;
  }>([
    {
      name: "a course may be missing until each has a lesson, the last on 9 February",
      enrollments: [winter],
      school: () => same,
      said: ["2027-01-07 from 2027-02-01", "2027-01-13 nothing"],
    },
    // The slip names it from 3 February on. In March a device can't tell for good, and doesn't say so:
    // who never answers would read of no free day until July.
    {
      name: "a course that ends with the winter may be, until the slip names it",
      enrollments: [winter],
      school: () => running({ ku: until("2027-01-31") }),
      said: ["2027-01-07 from 2027-02-01", "2027-02-03 nothing"],
    },
    {
      name: "so may one of every other week until its first lesson, on 11 February",
      enrollments: [chosen("winter", ...last, ...fortnightly)],
      school: () => running({ sf: allYear, wn: allYear }, ...fortnightly),
      said: ["2027-01-07 from 2027-02-01", "2027-01-15 nothing"],
    },
    {
      name: "none of a student who said yes, as their courses have no other to choose",
      enrollments: answered,
      school: () => running({ ku: until("2027-01-31") }),
      said: [],
    },
  ])("$name", ({ enrollments, school, said }) => {
    expect(asked(enrollments, school, mayLack)).toEqual(said);
  });

  // The course step asks once ten school days are in the plan. Read on 13 January, it ends on 9 February.
  it("one of a compulsory group that is new may be, though every course goes on", () => {
    const held = device("2027-01-13", [winter], () => same);
    const offerings = [...held.offerings, ...compulsory("nt", "sf", "wn")];

    const on = (changes: Partial<TermChange.Held>) =>
      mayLack(TermChange.on({ ...held, ...changes }, date("2027-02-03")));

    expect([on({}), on({ offerings })]).toEqual(["nothing", "from 2027-02-01"]);
  });

  it("none that had a lesson, on a device that was offline for three weeks", () => {
    const today = "2027-02-19";
    const { plan, ...held } = device(today, [winter], () => same);
    const coveredUntil = date("2027-02-18");
    const lessons = plan.lessons.filter((each) => CivilTime.order(each.date, coveredUntil) <= 0);
    const offline = { ...held, plan: { ...plan, coveredUntil, lessons } };

    expect(TermChange.on(offline, date(today))).toEqual(
      TermChange.Change.None({ tooShort: undefined }),
    );
  });
});

describe("TermChange.on", () => {
  const january = device("2027-01-27", [winter], () => same);

  it.each<{
    readonly name: string;
    readonly changes: Partial<TermChange.Held>;
    readonly today?: string;
    readonly said: string;
  }>([
    {
      name: "asks nothing without a Stand",
      changes: { plan: { ...january.plan, coveredUntil: undefined } },
      said: "nothing",
    },
    {
      name: "takes no added lesson for a sign that the course goes on",
      changes: {
        plan: {
          ...january.plan,
          coveredUntil: date("2027-03-02"),
          lessons: january.plan.lessons.map((each) =>
            each.courseId === "ku" ? { ...each, status: "Added" as const } : each,
          ),
        },
      },
      said: "bi de ma, missing ku",
    },
    {
      name: "misses no project days, which have no subject",
      changes: {
        enrollments: [chosen("winter", ...last, "projekt")],
        courses: new Map([...january.courses, ["projekt", { subjectId: undefined }]]),
      },
      said: "same bi de ku ma",
    },
    {
      name: "lets the student choose when none of the last courses is offered any more",
      changes: { offerings: [...offered("winter", ...last), ...offered("summer", "ma-a")] },
      said: "choose, with ",
    },
    {
      // A school may use one id for the project days of both Halbjahre.
      name: "lets the student choose too when only the project days go on",
      changes: {
        enrollments: [chosen("winter", "ku", "ma", "projekt")],
        courses: new Map([...january.courses, ["projekt", { subjectId: undefined }]]),
        offerings: [
          ...offered("winter", "ku", "ma", "projekt"),
          ...offered("summer", "ma-a", "ku-a", "projekt"),
        ],
      },
      said: "choose, with projekt",
    },
    // "Stimmt so" and the app's own save would skip it, and the course step wouldn't.
    {
      name: "lets the student choose from a compulsory group that is new",
      changes: { offerings: [...january.offerings, ...compulsory("nt", "sf", "wn")] },
      said: "choose, with bi de ku ma",
    },
    {
      name: "and also when one of the courses is missing",
      changes: {
        offerings: [
          ...offered("winter", ...last),
          ...offered("summer", ...last, "ma-a"),
          ...compulsory("nt", "sf", "wn"),
        ],
        plan: {
          ...january.plan,
          lessons: january.plan.lessons.filter(({ courseId }) => courseId !== "ma"),
        },
      },
      said: "choose, with bi de ku",
    },
    {
      name: "asks nothing about one the last courses answer, or that the slip offers",
      changes: {
        offerings: [
          ...offered("winter", ...last),
          ...offered("summer", "bi", "de"),
          ...compulsory("ku-wn", "ku", "wn"),
          ...compulsory("ma", "ma-a", "ma-b"),
        ],
      },
      said: "bi de ku, missing ma > ma-a > ma-b",
    },
    {
      name: "nor about one with a single course, which joins by itself",
      changes: { offerings: [...january.offerings, ...compulsory("sf", "sf")] },
      said: "same bi de ku ma sf",
    },
    {
      name: "asks nothing before the new Halbjahr has courses on offer",
      changes: { offerings: offered("winter", ...last) },
      said: "nothing",
    },
    {
      name: "never asks across a school year",
      changes: { enrollments: [chosen("summer", ...last)], offerings: offered("next", ...last) },
      today: "2027-08-20",
      said: "nothing",
    },
  ])("$name", ({ changes, today = "2027-01-27", said }) => {
    expect(line(TermChange.on({ ...january, ...changes }, date(today)))).toBe(said);
  });
});

describe("TermChange.savesOn", () => {
  const saves = (shownOn: string) =>
    Option.getOrUndefined(
      Option.map(
        TermChange.savesOn(
          { closures },
          { start: date("2027-02-01"), end: date("2027-07-31") },
          date(shownOn),
        ),
        CivilTime.format,
      ),
    );

  it("waits two school weeks from the Halbjahr's first day, and from the day the slip was seen", () => {
    expect(saves("2027-01-20")).toBe("2027-02-17");
    // Lena opens the app again on 22 February: the slip gets its two weeks from then.
    expect(saves("2027-02-22")).toBe("2027-03-09");
    expect(saves("2027-07-28")).toBeUndefined();
  });
});
