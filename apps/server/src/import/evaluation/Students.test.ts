import { assert, describe, it } from "@effect/vitest";
import { Course, type School, SchoolClass, SchoolYear, Term } from "@stu/core";
import * as Option from "effect/Option";
import { IgsLilienthal } from "../profiles/IgsLilienthal.ts";
import { SchoolImport } from "../SchoolImport.ts";
import { Metrics } from "./Metrics.ts";
import { Students } from "./Students.ts";
import type { Truth } from "./Truth.ts";

const lesson = (
  courseId: string,
  date: string,
  start = 0,
  claims: ReadonlyArray<number> = [],
): Metrics.Lesson => ({
  id: `${courseId} ${date} ${start}`,
  courseId,
  date,
  start,
  end: start + 1,
  status: "Regular",
  teachers: [],
  rooms: [],
  previousTeachers: [],
  previousRooms: [],
  kind: undefined,
  entries: claims.map((id) => ({ date, ids: [id] })),
});

const entry = (id: number, start: number): Metrics.TruthEntry => ({
  date: "2026-11-02",
  ids: [id],
  start,
  end: start + 1,
  status: "Regular",
  teachers: [],
  rooms: [],
  previousTeachers: [],
  plannedTeachers: [],
  plannedTeacherNames: [],
  previousRooms: [],
  subjects: ["MA"],
  classes: ["12"],
});

describe("Students.isExact", () => {
  // Two simultaneous rows, such as one course taught as two groups, in one lesson.
  const both = lesson("ma", "2026-11-02", 8, [1, 2]);

  it.each([
    { name: "one lesson for two simultaneous entries", lessons: [both], exact: true },
    {
      // It claims an entry of 08:00 at 10:00, which no entry matches.
      name: "a lesson at another time beside it",
      lessons: [both, lesson("ph", "2026-11-02", 10, [1])],
      exact: false,
    },
    {
      name: "two lessons for one entry",
      lessons: [both, lesson("inf", "2026-11-02", 8, [2])],
      exact: false,
    },
  ])("$name: $exact", ({ lessons, exact }) => {
    const chosen = new Set(lessons.map(({ courseId }) => courseId));

    assert.strictEqual(Students.isExact([entry(1, 8), entry(2, 8)], lessons, chosen), exact);
  });
});

const year = SchoolYear.Id.make("2026");
const term = Term.Id.make("2026-1");

const offering = (
  course: string,
  classIds: ReadonlyArray<string>,
  chosen: boolean,
  gradeLevels: ReadonlyArray<School.GradeLevel> = [11, 12],
) => {
  const courseId = Course.Id.make(course);

  const row = {
    id: `${course}@${term}`,
    courseId,
    termId: term,
    gradeLevels,
    classIds: classIds.map((id) => SchoolClass.Id.make(id)),
  };

  return chosen ? { ...row, groupKey: SchoolImport.ownGroup(courseId) } : row;
};

const offered: Students.Offered = {
  terms: [
    { id: term, schoolYearId: year, name: "1. Halbjahr", start: "2026-08-13", end: "2027-01-29" },
    {
      id: Term.Id.make("2026-2"),
      schoolYearId: year,
      name: "2. Halbjahr",
      start: "2027-02-01",
      end: "2027-07-07",
    },
  ],
  classes: [
    { id: SchoolClass.Id.make("c-11.1"), schoolYearId: year, name: "11.1", gradeLevel: 11 },
    { id: SchoolClass.Id.make("c-11.2"), schoolYearId: year, name: "11.2", gradeLevel: 11 },
  ],
  offerings: [
    offering("project-week-11.1", ["c-11.1"], false),
    offering("project-week-11.2", ["c-11.2"], false),
    offering("ma-11.1", ["c-11.1"], true),
    offering("ph-11.2", ["c-11.2"], true),
    offering("school-day", [], false),
    offering("ma-12", [], true, [12]),
    offering("ma-13", [], true, [13]),
  ],
};

const allYear = (names: ReadonlyArray<string>) =>
  names.map((name) => ({ name, start: "2026-08-13", end: "2027-07-07" }));

describe("Students.joined", () => {
  // Moved from 11.1 to 11.2 on 1 October.
  const moved = [
    { name: "11.1", start: "2026-08-13", end: "2026-09-30" },
    { name: "11.2", start: "2026-10-01", end: "2027-07-07" },
  ];

  it.each([
    {
      name: "a class's required courses, and the whole grade's",
      classes: allYear(["11.1"]),
      date: "2026-11-02",
      joined: ["project-week-11.1", "school-day"],
    },
    {
      name: "the class a student is in on the day, not one they left",
      classes: moved,
      date: "2026-11-02",
      joined: ["project-week-11.2", "school-day"],
    },
    {
      name: "a cohort without classes",
      classes: allYear(["12"]),
      date: "2026-11-02",
      joined: ["school-day"],
    },
    {
      name: "a day outside every term",
      classes: allYear(["11.1"]),
      date: "2027-08-01",
      joined: [],
    },
    {
      name: "a resource that is no class",
      classes: allYear(["8"]),
      date: "2026-11-02",
      joined: [],
    },
  ])("$name", ({ classes, date, joined }) => {
    assert.deepStrictEqual(
      [...Students.joined(offered, IgsLilienthal.classify, { classes }, date)].toSorted(),
      joined,
    );
  });
});

describe("Students.chooser", () => {
  it.each([
    {
      name: "the class the directory dates to the day",
      classes: allYear(["11.1"]),
      wanted: ["ma-11.1"],
      chooser: { gradeLevel: 11, classId: "c-11.1" },
    },
    {
      // corpus v1: the directory dated three grade-11 students' classes from February on.
      name: "a class the directory dates only from later in the school year",
      classes: [{ name: "11.2", start: "2027-02-10", end: "2027-07-07" }],
      wanted: ["ph-11.2"],
      chooser: { gradeLevel: 11, classId: "c-11.2" },
    },
    {
      // corpus v1: two students who stepped back from 13 took grade 12's courses all term.
      name: "the grade whose courses the student takes, not the one dated to the day",
      classes: [
        { name: "13", start: "2026-08-13", end: "2027-01-15" },
        { name: "12", start: "2027-01-16", end: "2027-07-07" },
      ],
      wanted: ["ma-12"],
      chooser: { gradeLevel: 12, classId: undefined },
    },
    {
      name: "the class dated to the day, when both take as many",
      classes: [{ name: "11.1", start: "2027-02-01", end: "2027-07-07" }, ...allYear(["11.2"])],
      wanted: [],
      chooser: { gradeLevel: 11, classId: "c-11.2" },
    },
    {
      name: "none without a class in the school year",
      classes: [{ name: "11.1", start: "2025-08-14", end: "2026-07-01" }],
      wanted: ["ma-11.1"],
      chooser: undefined,
    },
  ])("$name", ({ classes, wanted, chooser }) => {
    const chosen = Students.chooser(
      offered,
      IgsLilienthal.classify,
      { classes },
      "2026-11-02",
      new Set(wanted.map((id) => Course.Id.make(id))),
    );

    assert.deepStrictEqual(
      Option.getOrUndefined(chosen),
      chooser === undefined ? undefined : { termId: term, ...chooser },
    );
  });
});

describe("Students.choose", () => {
  // The school day, maths and grade 13's maths in the opening week, all shown to the student.
  const lessons = [
    lesson("school-day", "2026-11-02", 8, [1]),
    lesson("ma-12", "2026-11-02", 10, [2]),
    lesson("ma-13", "2026-11-02", 12, [3]),
  ];

  const store = { lessons, index: Metrics.byEntry(lessons) };

  const student = (ids: ReadonlyArray<number>, classes = allYear(["12"])) => ({
    entries: ids.map((id) => entry(id, 6 + 2 * id)),
    hidden: new Set<string>(),
    classes,
  });

  it.each([
    {
      name: "leaves a required course out of the choice when the student's class joins them to it",
      ids: [1, 2],
      joined: ["school-day"],
      courses: ["ma-12"],
      exact: true,
    },
    {
      name: "leaves a required course out of the choice when it is another class's",
      ids: [1, 2],
      joined: [],
      courses: ["ma-12"],
      exact: false,
    },
    {
      // Enrollment.courses refuses it, as the app's course step does.
      name: "leaves out a course offered to another grade",
      ids: [1, 2, 3],
      joined: ["school-day"],
      courses: ["ma-12"],
      exact: false,
    },
    {
      name: "keeps every course of a student the directory gives no class that school year",
      ids: [1, 2, 3],
      classes: [],
      joined: ["school-day"],
      courses: ["ma-12", "ma-13"],
      exact: true,
    },
  ])("$name", ({ ids, classes, joined, courses, exact }) => {
    const choice = Students.choose(student(ids, classes), () => true, store, {
      required: Students.required(offered, "2026-11-02"),
      accepts: Students.accepts(
        offered,
        IgsLilienthal.classify,
        student(ids, classes),
        "2026-11-02",
      ),
      joinedOn: () => new Set(joined),
    });

    assert.deepStrictEqual(
      { courses: [...choice.courses], exact: choice.exact },
      { courses, exact },
    );
  });
});

describe("Students.rechoices", () => {
  // A term of six captured weeks, W44 to W49, whose opening weeks are W44 and W45. W47 is short.
  const weeks = ["2026-W44", "2026-W45", "2026-W46", "2026-W47", "2026-W48", "2026-W49"];

  const mondays = [
    "2026-10-26",
    "2026-11-02",
    "2026-11-09",
    "2026-11-16",
    "2026-11-23",
    "2026-11-30",
  ];

  const calendar = {
    termOf: () => "winter",
    opening: () => new Set(["2026-W44", "2026-W45"]),
    fullWeeks: (_: string | undefined, from: string) =>
      weeks.filter((week, index) => week !== "2026-W47" && from <= (mondays[index] ?? "")),
  };

  const assigned = (...starts: ReadonlyArray<string>) => ({
    classes: starts.map((start) => ({ name: `12.${start}`, start, end: "2027-01-31" })),
  });

  it.each([
    { name: "a class from the term's start", starts: ["2026-08-13"], again: [] },
    { name: "a class from inside the opening weeks", starts: ["2026-11-04"], again: [] },
    {
      name: "a class from after them, from the next two full weeks",
      starts: ["2026-08-13", "2026-11-11"],
      again: [
        { term: "winter", from: "2026-11-11", week: "2026-W46", weeks: ["2026-W48", "2026-W49"] },
      ],
    },
    {
      name: "a class from a Saturday after them",
      starts: ["2026-11-14"],
      again: [
        { term: "winter", from: "2026-11-14", week: "2026-W46", weeks: ["2026-W48", "2026-W49"] },
      ],
    },
    { name: "a class too late for two full weeks", starts: ["2026-11-24"], again: [] },
  ])("chooses again for $name", ({ starts, again }) => {
    assert.deepStrictEqual(Students.rechoices(assigned(...starts), calendar), again);
  });
});

describe("Students.ghosts", () => {
  const always = (courses: ReadonlyArray<string>) => () => new Set(courses);

  it.each([
    {
      name: "a course nobody chose in a term, even when someone chose it in another",
      terms: [
        { lessons: [lesson("ma", "2026-11-02")], takenOn: always(["ma"]) },
        {
          lessons: [lesson("ma", "2027-02-01"), lesson("de", "2027-02-01")],
          takenOn: always(["de"]),
        },
      ],
    },
    {
      // A student joins the event's class the day after it.
      name: "a course students take only on days it has no lesson",
      terms: [
        {
          lessons: [lesson("event", "2026-11-02"), lesson("de", "2026-11-02")],
          takenOn: (date: string) => new Set(date > "2026-11-02" ? ["event", "de"] : ["de"]),
        },
      ],
    },
  ])("counts $name", ({ terms }) => {
    assert.strictEqual(Students.ghosts(terms), 1);
  });
});

describe("Students.attended", () => {
  // Two weeks: Monday, Tuesday and Thursday of each.
  const weeks = [
    ["2026-11-02", "2026-11-09"],
    ["2026-11-03", "2026-11-10"],
    ["2026-11-05", "2026-11-12"],
  ];

  const [mondays = [], tuesdays = [], thursdays = []] = weeks;

  const meets = (dates: ReadonlyArray<string>, subject: string, teacher: number, start: number) =>
    dates.map((date, n) => ({
      ...entry(teacher * 100 + start * 10 + n, start),
      date,
      subjects: [subject],
      teachers: [teacher],
      plannedTeachers: [teacher],
    }));

  const view = (
    id: number,
    entries: ReadonlyArray<Metrics.TruthEntry>,
    hidden: ReadonlyArray<string> = [],
  ): Truth.View => ({
    type: "STUDENT",
    id,
    name: `student ${id}`,
    entries,
    weeks: new Set(["2026-W45", "2026-W46"]),
    hidden: new Set(hidden),
    classes: [],
  });

  // Latin meets on Tuesdays for its students, and WebUntis shows its Thursday lunch slot to the
  // whole cohort, next to Spanish's: 25/26's grade 12.
  const latin = meets(tuesdays, "la1", 1, 8);
  const spanish = meets(mondays, "sn1", 2, 8);
  const latinLunch = meets(thursdays, "la1", 1, 13);
  const spanishLunch = meets(thursdays, "sn1", 2, 13);

  const tutor = meets(mondays, "Tutorium", 4, 13);
  const tutorWide = meets(tuesdays, "Tutorium", 4, 8);
  const ownTutor = meets(tuesdays, "Tutorium", 5, 8);

  const cancelled = (entries: ReadonlyArray<Metrics.TruthEntry>) =>
    entries.map((each): Metrics.TruthEntry => ({ ...each, status: "Cancelled" }));

  const added = (entries: ReadonlyArray<Metrics.TruthEntry>) =>
    entries.map((each): Metrics.TruthEntry => ({ ...each, status: "Added" }));

  const coTaught = (entries: ReadonlyArray<Metrics.TruthEntry>) =>
    entries.map((each) => ({ ...each, teachers: [1, 7], plannedTeachers: [1, 7] }));

  // Teacher 9 stands in for teacher 1 on the first date.
  const substituted = (entries: ReadonlyArray<Metrics.TruthEntry>) =>
    entries.map((each, n): Metrics.TruthEntry =>
      n === 0 ? { ...each, status: "Changed", teachers: [9, 7], previousTeachers: [1] } : each,
    );

  it.each([
    {
      name: "a lunch slot shown to the cohort stays with its group's students only",
      views: [
        view(1, [...latin, ...latinLunch, ...spanishLunch]),
        view(2, [...spanish, ...latinLunch, ...spanishLunch]),
        view(3, [...latinLunch, ...spanishLunch]),
      ],
      kept: [[...latin, ...latinLunch], [...spanish, ...spanishLunch], []],
    },
    {
      name: "a slot shown to a student alone stays theirs",
      views: [view(1, [...latin, ...latinLunch]), view(3, latinLunch)],
      kept: [[...latin, ...latinLunch], latinLunch],
    },
    {
      // A group with one slot has no other slot to say who is in it.
      name: "a group meeting in one slot stays with everyone it is shown to",
      views: [view(1, [...latinLunch, ...spanishLunch]), view(2, [...latinLunch, ...spanishLunch])],
      kept: [
        [...latinLunch, ...spanishLunch],
        [...latinLunch, ...spanishLunch],
      ],
    },
    {
      // 25/26's Tutorium: one tutor's group meets on Mondays, and WebUntis shows its Tuesday slot
      // to another group meeting at the same time.
      name: "a slot shown to a parallel group stays with the tutor's own",
      views: [view(1, [...tutor, ...tutorWide]), view(2, [...tutorWide, ...ownTutor])],
      kept: [[...tutor, ...tutorWide], ownTutor],
    },
    {
      name: "a cancelled lesson at the same time says nothing",
      views: [
        view(1, [...latin, ...latinLunch]),
        view(3, [...latinLunch, ...cancelled(meets(thursdays, "MA", 6, 13))]),
      ],
      kept: [
        [...latin, ...latinLunch],
        [...latinLunch, ...cancelled(meets(thursdays, "MA", 6, 13))],
      ],
    },
    {
      name: "an added entry at the same time says nothing",
      views: [
        view(1, [...latin, ...latinLunch]),
        view(3, [...latinLunch, ...added(meets(thursdays, "MA", 6, 13))]),
      ],
      kept: [
        [...latin, ...latinLunch],
        [...latinLunch, ...added(meets(thursdays, "MA", 6, 13))],
      ],
    },
    {
      // Two teachers share Latin, and a substitute stands in for one of them on one Thursday.
      name: "a substituted entry belongs to the group the plan gives it",
      views: [
        view(1, [...coTaught(latin), ...coTaught(latinLunch), ...spanishLunch]),
        view(3, [...substituted(coTaught(latinLunch)), ...spanishLunch]),
      ],
      kept: [[...coTaught(latin), ...coTaught(latinLunch), ...spanishLunch], spanishLunch],
    },
    {
      // Latin's other slot was on days WebUntis hid from the student, Spanish's wasn't.
      name: "a slot on hidden days says nothing",
      views: [
        view(1, [...latin, ...latinLunch, ...spanishLunch]),
        view(2, [...spanish, ...latinLunch, ...spanishLunch]),
        view(3, [...latinLunch, ...spanishLunch], tuesdays),
      ],
      kept: [[...latin, ...latinLunch], [...spanish, ...spanishLunch], latinLunch],
    },
    {
      // Study time shown to all of grade 13 in every slot, at the time of their maths.
      name: "a group shown to the same students in every slot loses nothing",
      views: [
        view(1, [...meets(tuesdays, "st1", 3, 8), ...meets(thursdays, "st1", 3, 13), ...latin]),
        view(2, [...meets(tuesdays, "st1", 3, 8), ...meets(thursdays, "st1", 3, 13)]),
      ],
      kept: [
        [...meets(tuesdays, "st1", 3, 8), ...meets(thursdays, "st1", 3, 13), ...latin],
        [...meets(tuesdays, "st1", 3, 8), ...meets(thursdays, "st1", 3, 13)],
      ],
    },
  ])("$name", ({ views, kept }) => {
    assert.deepStrictEqual(
      Students.attended(views, () => "2026-1").map(({ entries }) => entries),
      kept,
    );
  });
});
