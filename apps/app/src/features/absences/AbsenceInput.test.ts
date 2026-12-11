import { describe, expect, it } from "@effect/vitest";
import { Absence, CivilTime, Course, SchoolYear, Term, type Timetable } from "@stu/core";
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
    { termId: winter.id, courseIds: ["ma-1", "de-1", "ku-1"] },
    { termId: summer.id, courseIds: ["ma-1"] },
  ],
  courses: new Map([
    ["ma-1", "Mathematik"],
    ["de-1", "Deutsch"],
    ["ku-1", "Kunst"],
    ["bi-1", "Biologie"],
  ]),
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

/** Monday's and Tuesday's lessons, with Biologie, which Lena didn't choose. */
const plan: Timetable.Plan<Timetable.Timed> = {
  lessons: [
    lesson("2026-11-16", "ma-1"),
    lesson("2026-11-16", "ma-1"),
    lesson("2026-11-16", "de-1"),
    lesson("2026-11-16", "bi-1"),
    lesson("2026-11-17", "ku-1"),
    lesson("2026-11-17", "ma-1"),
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

describe("AbsenceInput.values", () => {
  const values = (today: string, touched: AbsenceInput.Draft = {}) => {
    const { start, end } = AbsenceInput.values(touched, date(today), books, days);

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

  it("ends a range in the first day's term", () => {
    const summerDays = Option.getOrThrow(
      AbsenceInput.startDays(books, { ...plan, coveredUntil: undefined }),
    );

    const { end } = AbsenceInput.values(
      { start: date("2027-01-29"), end: date("2027-02-02") },
      date("2027-01-29"),
      books,
      summerDays,
    );

    expect(CivilTime.format(end)).toBe("2027-01-29");
  });
});

describe("AbsenceInput.offered and decode", () => {
  const sheet = (range: string, touched: AbsenceInput.Draft = {}) => {
    const [start = "", end = start] = range.split(" ");
    const values = { start: date(start), end: date(end), reason: touched.reason ?? "" };
    const term = AbsenceInput.termOf(books, values);
    const courses = AbsenceInput.offered(plan, Option.getOrThrow(term), values, touched, names);

    return {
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
    expect(sheet("2026-11-17", { reason: "krank" })).toEqual({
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
});
