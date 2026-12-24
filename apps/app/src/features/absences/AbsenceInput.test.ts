import { describe, expect, it } from "@effect/vitest";
import { Absence, CivilTime, Course, SchoolYear, Term, type Timetable } from "@stu/core";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { AbsenceBook } from "./AbsenceBook.ts";
import { AbsenceInput } from "./AbsenceInput.ts";

const date = Schema.decodeSync(CivilTime.PlainDate);

const term = (id: string, start: string, end: string, name: string) => ({
  id: Term.Id.make(id),
  row: {
    schoolYearId: SchoolYear.Id.make("2026"),
    name,
    dates: { start: date(start), end: date(end) },
  },
});

const winter = term("2026-1", "2026-08-01", "2027-01-31", "1. Halbjahr 2026/27");

const summer = term("2026-2", "2027-02-01", "2027-07-31", "2. Halbjahr 2026/27");

/** Lena noted Mathematik on Monday 16 November; she chose Mathematik, Deutsch and Kunst. */
const books = AbsenceBook.terms({
  terms: [summer, winter],
  enrollments: [
    { termId: winter.id, courseIds: ["ma-1", "de-1", "ku-1"], gradeLevel: 12 },
    { termId: summer.id, courseIds: ["ma-1"], gradeLevel: 12 },
  ],
  courses: new Map([
    ["ma-1", "Mathematik"],
    ["de-1", "Deutsch"],
    ["ku-1", "Kunst"],
    ["bi-1", "Biologie"],
  ]),
  ofAge: false,
  codes: new Map(),
  school: {},
  absences: [
    {
      id: "a",
      termId: winter.id,
      days: { start: date("2026-11-16"), end: date("2026-11-16") },
      reason: Absence.Reason.make("krank"),
      courses: [
        { courseId: Course.Id.make("ma-1"), lessons: [date("2026-11-16"), date("2026-11-16")] },
      ],
      waiting: false,
    },
  ],
});

const lesson = (day: string, course: string): Timetable.Timed => ({
  courseId: Course.Id.make(course),
  date: date(day),
  start: 0,
  end: 1,
  teacherIds: [],
  roomIds: [],
  status: "Regular",
});

const klausur: Timetable.Written = {
  courseId: Course.Id.make("ma-1"),
  date: date("2026-11-17"),
  start: 0,
  end: 1,
  kind: "Klausur Sek2",
};

/** Monday's and Tuesday's lessons, with Biologie, which Lena didn't choose, and Tuesday's Klausur. */
const plan: Timetable.Plan<Timetable.Timed> = {
  lessons: [
    lesson("2026-11-16", "ma-1"),
    lesson("2026-11-16", "ma-1"),
    lesson("2026-11-16", "de-1"),
    lesson("2026-11-16", "bi-1"),
    lesson("2026-11-17", "ku-1"),
    { ...lesson("2026-11-17", "ma-1"), exam: klausur },
  ],
  closures: [],
  coveredUntil: date("2026-11-20"),
};

const names = new Map([
  ["ma-1", "Mathematik"],
  ["de-1", "Deutsch"],
  ["ku-1", "Kunst"],
]);

const days = Option.getOrThrow(AbsenceInput.startDays(books, plan));

const book = (id: string) => Option.getOrThrow(Arr.findFirst(books, (each) => each.id === id));

const open = (reach: AbsenceInput.Reach) =>
  Option.getOrThrow(
    AbsenceInput.Reach.$is("Open")(reach) ? Option.some(reach.days) : Option.none(),
  );

describe("AbsenceInput.startDays", () => {
  it("runs from the device's oldest lesson to the last day the school published", () => {
    expect(days.range).toEqual({ start: date("2026-11-16"), end: date("2026-11-20") });
    expect(AbsenceInput.startDays(books, { ...plan, coveredUntil: undefined })).toEqual(
      Option.some({ range: { start: date("2026-11-16"), end: date("2027-07-31") } }),
    );
    expect(AbsenceInput.startDays([], plan)).toEqual(Option.none());
    expect(AbsenceInput.startDays(books, { ...plan, lessons: [] })).toEqual(Option.none());
  });
});

describe("AbsenceInput.reach", () => {
  const past = { dates: { start: date("2026-02-01"), end: date("2026-07-31") } };

  it("offers the term's days the device holds lessons of", () => {
    expect(open(AbsenceInput.reach(book(winter.id), Option.some(days))).range).toEqual({
      start: date("2026-11-16"),
      end: date("2026-11-20"),
    });
  });

  it("says why a term can take no day", () => {
    expect(AbsenceInput.reach(past, Option.some(days))._tag).toBe("Forgotten");
    expect(AbsenceInput.reach(book(summer.id), Option.some(days))._tag).toBe("Unpublished");
    expect(AbsenceInput.reach(book(winter.id), Option.none())._tag).toBe("NoLessons");
  });

  it("opens a term that ended on its last weekday the device still holds", () => {
    // Lessons from 25 January on, read on 3 February: the first Halbjahr ended on a Sunday.
    const late = { ...plan, lessons: [lesson("2027-01-25", "ma-1")], coveredUntil: undefined };

    const winterDays = open(
      AbsenceInput.reach(book(winter.id), AbsenceInput.startDays(books, late)),
    );

    expect(winterDays.range).toEqual({ start: date("2027-01-25"), end: date("2027-01-31") });
    expect(AbsenceInput.values({}, date("2027-02-03"), winterDays)).toEqual({
      start: date("2027-01-29"),
      end: date("2027-01-29"),
      reason: "",
    });
  });
});

describe("AbsenceInput.values", () => {
  const winterDays = open(AbsenceInput.reach(book(winter.id), Option.some(days)));

  const values = (today: string, touched: AbsenceInput.Draft = {}) => {
    const { start, end } = AbsenceInput.values(touched, date(today), winterDays);

    return `${CivilTime.format(start)} ${CivilTime.format(end)}`;
  };

  it.each([
    { rule: "today on a school day", today: "2026-11-18", is: "2026-11-18 2026-11-18" },
    { rule: "the Monday after on a Saturday", today: "2026-11-14", is: "2026-11-16 2026-11-16" },
    { rule: "the Monday after on a Sunday", today: "2026-11-15", is: "2026-11-16 2026-11-16" },
    { rule: "the last published day after it", today: "2026-12-01", is: "2026-11-20 2026-11-20" },
    {
      rule: "a later last day the student picked",
      today: "2026-11-18",
      touched: { start: date("2026-11-16"), end: date("2026-11-18") },
      is: "2026-11-16 2026-11-18",
    },
    {
      rule: "a picked day the device no longer holds lessons of",
      today: "2026-11-18",
      touched: { start: date("2026-11-09") },
      is: "2026-11-09 2026-11-09",
    },
    {
      rule: "the first day again for a last day before it",
      today: "2026-11-18",
      touched: { start: date("2026-11-17"), end: date("2026-11-16") },
      is: "2026-11-17 2026-11-17",
    },
  ])("starts on $rule", ({ today, touched, is }) => {
    expect(values(today, touched)).toEqual(is);
  });

  it("ends a range in the term", () => {
    const allDays = AbsenceInput.startDays(books, { ...plan, coveredUntil: undefined });

    const { end } = AbsenceInput.values(
      { start: date("2027-01-29"), end: date("2027-02-02") },
      date("2027-01-29"),
      open(AbsenceInput.reach(book(winter.id), allDays)),
    );

    expect(CivilTime.format(end)).toBe("2027-01-29");
  });
});

describe("AbsenceInput.offered and decode", () => {
  const sheet = (range: string, touched: AbsenceInput.Draft = {}) => {
    const [start = "", end = start] = range.split(" ");
    const values = { start: date(start), end: date(end), reason: touched.reason ?? "" };
    const term = book(winter.id);
    const courses = AbsenceInput.offered(plan, term, values, touched, names);

    const exam = ({ courseId, date: on }: Absence.MissedExam) =>
      `${courseId} ${CivilTime.format(on)}`;

    return {
      exams: courses.flatMap((course) =>
        course.exams.map(
          (each) =>
            `${each.name}${each.day === undefined ? "" : `, ${each.day}`} ${String(each.picked)}`,
        ),
      ),
      notes: Option.map(AbsenceInput.decode(values, days, term, courses), (valid) => ({
        exams: valid.exams.map(exam),
        partDays: valid.partDays.map(CivilTime.format),
      })),
      courses: courses.map(
        (course) =>
          `${course.subject} ${String(course.lessons)}${course.recorded ? " recorded" : ""}${course.picked ? " picked" : ""}`,
      ),
      valid: Option.map(AbsenceInput.decode(values, days, term, courses), (valid) => ({
        termId: valid.termId,
        courses: valid.courses.map(
          (each) => `${each.courseId} ${each.lessons.map(CivilTime.format).join(" ")}`,
        ),
      })),
    };
  };

  it("offers the chosen courses with lessons on the days, all picked, by name", () => {
    expect(sheet("2026-11-17", { reason: "krank" })).toMatchObject({
      courses: ["Kunst 1 picked", "Mathematik 1 picked"],
      valid: Option.some({ termId: "2026-1", courses: ["ku-1 2026-11-17", "ma-1 2026-11-17"] }),
    });
  });

  it("offers only the lessons no other absence holds", () => {
    expect(sheet("2026-11-16 2026-11-17", { reason: "krank" }).courses).toEqual([
      "Deutsch 1 picked",
      "Kunst 1 picked",
      "Mathematik 1 picked",
    ]);
    expect(sheet("2026-11-16", { reason: "krank" }).courses).toEqual([
      "Deutsch 1 picked",
      "Mathematik 2 recorded",
    ]);
  });

  it("saves only the picked courses, and nothing without a reason or a course", () => {
    const skipped = { reason: "Arzttermin", skipped: ["ku-1"] };

    expect(sheet("2026-11-17", skipped).valid).toEqual(
      Option.some({ termId: "2026-1", courses: ["ma-1 2026-11-17"] }),
    );
    expect(sheet("2026-11-17", { reason: "   " }).valid).toEqual(Option.none());
    expect(sheet("2026-11-13 2026-11-17", { reason: "krank" }).valid).toEqual(Option.none());
    expect(sheet("2026-11-17", { ...skipped, skipped: ["ku-1", "ma-1"] }).valid).toEqual(
      Option.none(),
    );
    expect(sheet("2026-11-16", { reason: "krank" }).valid).toEqual(
      Option.some({ termId: "2026-1", courses: ["de-1 2026-11-16"] }),
    );
  });

  it("counts a missed course's exam as the student's until they say otherwise", () => {
    const note = { reason: "krank" };

    expect(sheet("2026-11-17", note)).toMatchObject({
      exams: ["Klausur true"],
      notes: Option.some({ exams: ["ma-1 2026-11-17"], partDays: [] }),
    });
    // Several days say which one it was on.
    expect(sheet("2026-11-16 2026-11-17", note).exams).toEqual(["Klausur, Di, 17. November true"]);
    expect(sheet("2026-11-17", { ...note, notWritten: ["ma-1 2026-11-17"] })).toMatchObject({
      exams: ["Klausur false"],
      notes: Option.some({ exams: [], partDays: [] }),
    });
  });

  it("notes the days on which the student was at another lesson, and no exam of a course they were in", () => {
    expect(sheet("2026-11-17", { reason: "krank", skipped: ["ma-1"] }).notes).toEqual(
      Option.some({ exams: [], partDays: ["2026-11-17"] }),
    );
    // Monday's Mathematik is in another absence, so with Deutsch the whole day is missed.
    expect(sheet("2026-11-16 2026-11-17", { reason: "krank", skipped: ["ku-1"] }).notes).toEqual(
      Option.some({ exams: ["ma-1 2026-11-17"], partDays: ["2026-11-17"] }),
    );
  });
});
