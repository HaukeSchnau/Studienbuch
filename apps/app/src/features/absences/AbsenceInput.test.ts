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

const lesson = (day: string, course: string, start = 0, end = start + 1): Timetable.Timed => ({
  courseId: Course.Id.make(course),
  date: date(day),
  start,
  end,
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
    lesson("2026-11-16", "ma-1", 0),
    lesson("2026-11-16", "ma-1", 1),
    lesson("2026-11-16", "de-1", 2),
    lesson("2026-11-16", "bi-1", 3),
    lesson("2026-11-17", "ku-1"),
    { ...lesson("2026-11-17", "ma-1"), exam: klausur },
    // An outing of the course, over one of its lessons.
    lesson("2026-11-18", "ku-1", 0, 5),
    lesson("2026-11-18", "ku-1", 2),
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

describe("AbsenceInput.change", () => {
  const shown = (start: string, end: string) => ({
    start: date(start),
    end: date(end),
    reason: "",
  });

  it.each([
    { what: "one day", from: ["2026-12-22", "2026-12-22"], to: ["2026-12-14", "2026-12-14"] },
    { what: "several days", from: ["2026-12-21", "2026-12-23"], to: ["2026-12-14", "2026-12-23"] },
  ] as const)("a new first day of $what", ({ from, to }) => {
    const [start, end] = from;
    const draft = { start: date(start), end: date(end), skipped: ["ma-1 480"], notWritten: ["x"] };

    expect(AbsenceInput.change(draft, shown(start, end), { start: date("2026-12-14") })).toEqual({
      start: date(to[0]),
      end: date(to[1]),
    });
  });

  it("a reason keeps the days as shown and what was put away", () => {
    expect(
      AbsenceInput.change({ skipped: ["ma-1 480"] }, shown("2026-12-22", "2026-12-22"), {
        reason: "Krank",
      }),
    ).toEqual({ start: date("2026-12-22"), skipped: ["ma-1 480"], reason: "Krank" });
  });
});

describe("AbsenceInput.offer and decode", () => {
  const source = { courses: names, looks: new Map() };

  const offered = (range: string, touched: AbsenceInput.Draft = {}) => {
    const [start = "", end = start] = range.split(" ");
    const values = { start: date(start), end: date(end), reason: touched.reason ?? "" };
    const term = book(winter.id);
    const offer = AbsenceInput.offer(plan, term, values, touched, source);

    return { offer, valid: AbsenceInput.decode(values, days, term, offer) };
  };

  const sheet = (range: string, touched: AbsenceInput.Draft = {}) => {
    const { offer, valid } = offered(range, touched);

    return {
      missable: offer.missable.map(
        ({ subject, lessons, recorded, picked }) =>
          `${subject} ${String(lessons)}${recorded ? " recorded" : ""}${picked ? " picked" : ""}`,
      ),
      exams: offer.exams.map(({ name, day, picked }) =>
        [name, ...(day === undefined ? [] : [day]), String(picked)].join(", "),
      ),
      valid: Option.getOrUndefined(
        Option.map(valid, ({ courses, exams, partDays, reason }) => ({
          courses: courses.map(
            (each) => `${each.courseId} ${each.lessons.map(CivilTime.format).join(" ")}`,
          ),
          exams: exams.map(AbsenceInput.examKey),
          partDays: partDays.map(CivilTime.format),
          reason,
        })),
      ),
    };
  };

  it("offers one day lesson by lesson, all of it missed, and keeps a given reason", () => {
    expect(sheet("2026-11-17", { reason: "krank" })).toEqual({
      missable: ["Kunst 1 picked", "Mathematik 1 picked"],
      exams: ["Klausur, true"],
      valid: {
        courses: ["ku-1 2026-11-17", "ma-1 2026-11-17"],
        exams: ["ma-1 2026-11-17"],
        partDays: [],
        reason: "krank",
      },
    });
  });

  it("needs no reason", () => {
    expect(sheet("2026-11-17", { reason: "   " }).valid?.reason).toBe(Absence.noReason);
    expect(Absence.statedReason({ reason: Absence.noReason })).toBeUndefined();
    // One that is too long isn't dropped without a word.
    expect(sheet("2026-11-17", { reason: "x".repeat(201) }).valid).toBeUndefined();
  });

  it("keeps a course put away that an older app's draft names without a time", () => {
    const old = { skipped: ["ma-1"] };
    const { offer } = offered("2026-11-17", old);
    const id = offer.missable.find(({ subject }) => subject === "Mathematik")?.id ?? "";

    expect(sheet("2026-11-17", old).missable).toEqual(["Kunst 1 picked", "Mathematik 1"]);
    expect(AbsenceInput.pick(old, offer, id, true)).toEqual({ skipped: [] });
  });

  it("offers several days by course, without the lessons another absence holds", () => {
    expect(sheet("2026-11-16 2026-11-17")).toMatchObject({
      missable: ["Deutsch 1 picked", "Kunst 1 picked", "Mathematik 1 picked"],
      // Several days say which one it was on.
      exams: ["Klausur, Di,\u00A017.\u00A0November, true"],
    });
    expect(sheet("2026-11-16").missable).toEqual(["Mathematik 2 recorded", "Deutsch 1 picked"]);
  });

  it("notes the days on which the student was at another lesson, and no exam of one they were in", () => {
    const attended = (range: string, subject: string) => {
      const { offer } = offered(range);
      const id = offer.missable.find((each) => each.subject === subject)?.id ?? "";

      return sheet(range, AbsenceInput.pick({}, offer, id, false)).valid;
    };

    expect(attended("2026-11-17", "Mathematik")).toMatchObject({
      courses: ["ku-1 2026-11-17"],
      exams: [],
      partDays: ["2026-11-17"],
    });
    // Monday's Mathematik is in another absence, so with Deutsch the whole day is missed.
    expect(attended("2026-11-16 2026-11-17", "Kunst")).toMatchObject({
      exams: ["ma-1 2026-11-17"],
      partDays: ["2026-11-17"],
    });
  });

  it("counts a lesson that lies within another one once", () => {
    expect(sheet("2026-11-18")).toMatchObject({
      missable: ["Kunst 1 picked", "Kunst 1 picked"],
      valid: { courses: ["ku-1 2026-11-18 2026-11-18"] },
    });
  });

  it("leaves the last lesson missed", () => {
    const { offer } = offered("2026-11-16");
    const id = offer.missable.find(({ picked }) => picked)?.id ?? "";

    expect(AbsenceInput.pick({}, offer, id, false)).toEqual({});
  });

  it("keeps an exam out that the student didn't have to write", () => {
    expect(sheet("2026-11-17", { notWritten: ["ma-1 2026-11-17"] })).toMatchObject({
      exams: ["Klausur, false"],
      valid: { exams: [], partDays: [] },
    });
  });

  it("takes no first day outside the term's days", () => {
    expect(sheet("2026-11-13 2026-11-17").valid).toBeUndefined();
  });
});
