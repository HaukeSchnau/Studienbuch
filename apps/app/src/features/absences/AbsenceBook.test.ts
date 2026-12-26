import { describe, expect, it } from "@effect/vitest";
import { Absence, CivilTime, Course, SchoolYear, Signature, Term } from "@stu/core";
import { AbsenceText } from "@stu/domain-ui/absence/AbsenceText";
import { SubjectMark } from "@stu/domain-ui/subject/SubjectMark";
import * as Arr from "effect/Array";
import * as Schema from "effect/Schema";

import { AbsenceBook } from "./AbsenceBook.ts";

const date = Schema.decodeSync(CivilTime.PlainDate);

const term = (id: string, start: string, end: string) => ({
  id: Term.Id.make(id),
  row: {
    schoolYearId: SchoolYear.Id.make("2026"),
    name: id,
    dates: { start: date(start), end: date(end) },
  },
});

/** An absence from `start` to `end` with Mathematik on `lessons`. */
const absence = (
  id: string,
  termId: string,
  start: string,
  end: string,
  lessons: readonly [string, ...Array<string>],
) => ({
  id,
  termId: Term.Id.make(termId),
  days: { start: date(start), end: date(end) },
  reason: Absence.Reason.make("krank"),
  courses: [
    { courseId: Course.Id.make("ma-1"), lessons: Arr.map(lessons, (day) => date(day)) },
  ] as const,
  waiting: false,
});

const signature = (digit: number) => ({
  id: Signature.Id.make(`5c0d9f3e-1b2a-4c4d-8e5f-60718293a4b${String(digit)}`),
  strokes: Signature.Strokes.make("M120 210l3 -2"),
  signedOn: date("2026-09-08"),
});

describe("AbsenceBook.terms", () => {
  it("lists each term with a course choice in order, its absences newest first, counted", () => {
    const books = AbsenceBook.terms({
      terms: [
        term("2026-2", "2027-02-01", "2027-07-31"),
        term("2026-1", "2026-08-01", "2027-01-31"),
      ],
      enrollments: [
        { termId: "2026-1", courseIds: ["ma-1"], gradeLevel: 12 },
        { termId: "2026-2", courseIds: ["ma-1"], gradeLevel: 12 },
      ],
      courses: new Map(),
      ofAge: false,
      codes: new Map(),
      school: {},
      absences: [
        {
          ...absence("a", "2026-1", "2026-09-07", "2026-09-07", ["2026-09-07", "2026-09-07"]),
          parentSignature: signature(1),
          teacherSignatures: {
            [Course.Id.make("ma-1")]: { ...signature(2), follows: signature(1).id },
          },
        },
        absence("b", "2026-1", "2026-11-16", "2026-11-20", [
          "2026-11-16",
          "2026-11-17",
          "2026-11-19",
        ]),
        absence("c", "2026-2", "2027-03-01", "2027-03-01", ["2027-03-01"]),
      ],
    });

    expect(
      books.map((book) => ({
        id: book.id,
        absences: book.absences.map(({ id }) => id),
        counted: book.counted,
      })),
    ).toEqual([
      {
        id: "2026-1",
        absences: ["b", "a"],
        counted: { absences: 2, days: 4, lessons: 5, open: 1 },
      },
      { id: "2026-2", absences: ["c"], counted: { absences: 1, days: 1, lessons: 1, open: 1 } },
    ]);
  });

  it("leaves out a term whose courses were removed, unless an absence was filed in it", () => {
    const books = AbsenceBook.terms({
      terms: [
        term("2025-1", "2025-08-01", "2026-01-31"),
        term("2025-2", "2026-02-01", "2026-07-31"),
      ],
      enrollments: [
        { termId: "2025-1", courseIds: [], gradeLevel: 12 },
        { termId: "2025-2", courseIds: [], gradeLevel: 12 },
      ],
      courses: new Map(),
      ofAge: false,
      codes: new Map(),
      school: {},
      absences: [absence("a", "2025-2", "2026-03-02", "2026-03-02", ["2026-03-02"])],
    });

    expect(books.map(({ id, courseIds }) => ({ id, courseIds }))).toEqual([
      { id: "2025-2", courseIds: [] },
    ]);
  });

  it("keeps a term's absences when the device holds no course choice for it any more", () => {
    const books = AbsenceBook.terms({
      terms: [
        term("2025-1", "2025-08-01", "2026-01-31"),
        term("2025-2", "2026-02-01", "2026-07-31"),
      ],
      enrollments: [],
      courses: new Map(),
      ofAge: false,
      codes: new Map(),
      school: {},
      absences: [absence("a", "2025-2", "2026-03-02", "2026-03-02", ["2026-03-02"])],
    });

    expect(books.map(({ id, courseIds, counted }) => ({ id, courseIds, counted }))).toEqual([
      { id: "2025-2", courseIds: [], counted: { absences: 1, days: 1, lessons: 1, open: 1 } },
    ]);
  });
});

it("names the teachers by course after the parent, with the code of two that share a subject", () => {
  const missed = (id: string) => ({
    courseId: Course.Id.make(id),
    lessons: [date("2026-09-07")] as const,
  });

  const { signers } = AbsenceBook.line(
    {
      ...absence("a", "2026-1", "2026-09-07", "2026-09-07", ["2026-09-07"]),
      courses: [missed("sp"), missed("de-2"), missed("de-1")],
    },
    {
      ofAge: false,
      school: { courseTeachersSignFrom: 11 },
      enrollments: [{ termId: "2026-1", courseIds: ["de-1", "de-2", "sp"], gradeLevel: 11 }],
      courses: new Map([
        ["de-1", "Deutsch"],
        ["de-2", "Deutsch"],
        ["sp", "Sport"],
      ]),
      codes: new Map([
        ["de-1", "DE-1"],
        ["de-2", "DE-2"],
        ["sp", "SP-1"],
      ]),
    },
  );

  expect(signers.map(({ whose }) => whose)).toEqual([
    "parent",
    { course: "Deutsch (DE-1)" },
    { course: "Deutsch (DE-2)" },
    { course: "Sport" },
  ]);
});

it("asks the class teacher by the Jahrgang of the absence's own Halbjahr", () => {
  const source = (gradeLevel: number) => ({
    ofAge: false,
    school: { courseTeachersSignFrom: 11 },
    enrollments: [
      { termId: "2025-2", courseIds: ["ma-1"], gradeLevel },
      { termId: "2026-1", courseIds: ["ma-1"], gradeLevel: 11 },
    ],
    courses: new Map([["ma-1", "Mathematik"]]),
    codes: new Map(),
  });

  const whose = (termId: string, gradeLevel: number) =>
    AbsenceBook.line(
      absence("a", termId, "2026-03-02", "2026-03-02", ["2026-03-02"]),
      source(gradeLevel),
    ).signers.map((signer) => signer.whose);

  expect(whose("2025-2", 10)).toEqual(["parent", "classTeacher"]);
  expect(whose("2026-1", 10)).toEqual(["parent", { course: "Mathematik" }]);
  // A Halbjahr whose Kurswahl the device doesn't hold.
  expect(whose("2024-1", 10)).toEqual(["parent", { course: "Mathematik" }]);
});

describe("AbsenceBook.board", () => {
  const missed = (courseId: string, day: string) => ({
    courseId: Course.Id.make(courseId),
    lessons: [date(day)] as const,
  });

  const exam = (courseId: string, day: string, settled: boolean, kind?: string) => {
    const noted = { courseId: Course.Id.make(courseId), date: date(day), settled };

    return kind === undefined ? noted : { ...noted, kind };
  };

  const signed = {
    parentSignature: signature(1),
    teacherSignatures: { [Course.Id.make("ma-1")]: { ...signature(2), follows: signature(1).id } },
  };

  const lastYear = {
    ...term("2025-2", "2026-02-01", "2026-07-31"),
    row: {
      ...term("2025-2", "2026-02-01", "2026-07-31").row,
      schoolYearId: SchoolYear.Id.make("2025"),
    },
  };

  const source = {
    terms: [
      lastYear,
      term("2026-1", "2026-08-01", "2027-01-31"),
      term("2026-2", "2027-02-01", "2027-07-31"),
    ],
    enrollments: ["2025-2", "2026-1", "2026-2"].map((termId) => ({
      termId,
      courseIds: ["ma-1", "de-1"],
      gradeLevel: 12,
    })),
    courses: new Map([
      ["ma-1", "Mathematik"],
      ["de-1", "Deutsch"],
    ]),
    codes: new Map(),
    school: {},
    ofAge: false,
    looks: new Map([
      ["ma-1", { mark: SubjectMark.ofCourse("Mathematik"), brief: "Mathe" }],
      ["de-1", { mark: SubjectMark.ofCourse("Deutsch"), brief: "Deutsch" }],
    ]),
    teachers: new Map([["ma-1", "Brandt"]]),
  };

  it("puts what is open first, oldest first over the school year, and what is done below, newest first", () => {
    const board = AbsenceBook.board(
      {
        ...source,
        absences: [
          absence("last-year", "2025-2", "2026-03-02", "2026-03-02", ["2026-03-02"]),
          absence("newer", "2026-2", "2027-02-08", "2027-02-08", ["2027-02-08"]),
          absence("older", "2026-1", "2026-11-16", "2026-11-16", ["2026-11-16"]),
          {
            ...absence("excused", "2026-1", "2026-12-10", "2026-12-11", ["2026-12-10"]),
            ...signed,
            exams: [
              exam("ma-1", "2026-12-11", false, "Klausur Sek2"),
              exam("de-1", "2026-12-10", true, "Lernkontrolle"),
            ],
          },
        ],
      },
      date("2027-02-10"),
    );

    expect({
      exams: board.exams.map(({ name, subject, teacher }) => ({ name, subject, teacher })),
      unsigned: board.unsigned.map(({ id }) => id),
      done: board.done.map((each) =>
        each.kind === "exam" ? `${each.exam.name} ${each.exam.subject}` : each.slip.id,
      ),
    }).toEqual({
      exams: [{ name: "Klausur", subject: "Mathematik", teacher: "Brandt" }],
      unsigned: ["older", "newer"],
      done: ["excused", "Lernkontrolle Deutsch"],
    });
  });

  // The absence that notes the Klausur is signed by everyone.
  const withKlausur = (settled: boolean) => ({
    ...source,
    absences: [
      absence("unsigned", "2026-1", "2026-11-16", "2026-11-16", ["2026-11-16"]),
      {
        ...absence("excused", "2026-1", "2026-12-10", "2026-12-11", ["2026-12-10"]),
        ...signed,
        exams: [exam("ma-1", "2026-12-10", settled)] as const,
      },
    ],
  });

  it.each([
    { klausur: "a missed Klausur", settled: false, open: 2, on: "2026-12-10" },
    { klausur: "one that is sorted out", settled: true, open: 1, on: "2026-11-16" },
  ])("counts the same with $klausur on the Übersicht and in the Halbjahr", (row) => {
    const held = withKlausur(row.settled);
    const today = date("2026-12-16");
    const [book] = AbsenceBook.thisYear(AbsenceBook.terms(held), today);

    const opens = AbsenceBook.opensOn(
      AbsenceBook.calendar(
        { dates: { start: date("2026-08-01"), end: date("2027-01-31") }, absences: held.absences },
        held,
        [],
        today,
      ),
    );

    expect({
      overview: AbsenceText.openCount(AbsenceBook.board(held, today)),
      term: book?.counted.open,
      opens: opens === undefined ? undefined : CivilTime.format(opens),
      courses: AbsenceBook.openCourses({ ...held, absences: held.absences.slice(1) }).size,
    }).toEqual({
      overview: row.open,
      term: row.open,
      opens: row.on,
      courses: row.settled ? 0 : 1,
    });
  });

  it("names each line by the course, never by the teacher, with the code of two that share a subject", () => {
    const both = {
      ...absence("a", "2026-1", "2026-11-16", "2026-11-16", ["2026-11-16"]),
      courses: [missed("de-1", "2026-11-16"), missed("ma-1", "2026-11-16")] as const,
    };

    const teachers = new Map([
      ["ma-1", "Brandt"],
      ["de-1", "Klein"],
    ]);

    const names = (desk: Partial<AbsenceBook.Desk & AbsenceBook.Source>) =>
      AbsenceBook.slip(both, { ...source, teachers, ...desk }).signers.map(({ name }) => name);

    expect(names({})).toEqual(["Eltern", "Deutsch", "Mathe"]);
    expect(
      names({
        looks: new Map(),
        courses: new Map([
          ["ma-1", "Sport"],
          ["de-1", "Sport"],
        ]),
        codes: new Map([
          ["ma-1", "SP-1"],
          ["de-1", "SP-2"],
        ]),
      }),
    ).toEqual(["Eltern", "Sport (SP-1)", "Sport (SP-2)"]);
  });

  describe("AbsenceBook.calendar", () => {
    const open = {
      ...absence("open", "2026-1", "2026-11-30", "2026-11-30", ["2026-11-30"]),
      partDays: [date("2026-11-30")] as const,
    };

    const excused = {
      ...absence("excused", "2026-1", "2026-12-10", "2026-12-10", ["2026-12-10", "2026-12-10"]),
      ...signed,
      exams: [exam("ma-1", "2026-12-10", false)] as const,
    };

    const weeks = AbsenceBook.calendar(
      {
        dates: { start: date("2026-08-01"), end: date("2027-01-31") },
        absences: [excused, open],
      },
      source,
      [{ dates: [{ start: date("2026-12-23"), end: date("2027-01-09") }] }],
      date("2026-12-16"),
    );

    const on = (day: string) =>
      weeks
        .flatMap((week) => week.days)
        .find((each) => CivilTime.order(each.date, date(day)) === 0);

    it("holds the weeks with a school day of the term, from Monday to Friday", () => {
      // August 1 is a Saturday, and January 31 a Sunday.
      expect(weeks.map(({ monday }) => CivilTime.format(monday))).toEqual(
        Array.from({ length: 26 }, (_, week) =>
          CivilTime.format(CivilTime.addDays(date("2026-08-03"), 7 * week)),
        ),
      );
    });

    it.each([
      { rule: "a school day", day: "2026-12-16", is: { school: true, ahead: false } },
      { rule: "a day to come", day: "2026-12-17", is: { school: true, ahead: true } },
      { rule: "a day of the holidays", day: "2026-12-23", is: { school: false, ahead: true } },
      {
        rule: "a day missed in part that someone still has to sign",
        day: "2026-11-30",
        is: {
          missed: {
            inPart: true,
            open: true,
            exams: [],
            absences: [{ absence: "open", text: "Mathe. 2 Unterschriften fehlen." }],
          },
        },
      },
      {
        rule: "an excused day with a missed Klausur",
        day: "2026-12-10",
        is: {
          missed: {
            inPart: false,
            open: false,
            examOpen: true,
            exams: ["Klausur in Mathematik verpasst"],
            absences: [
              { absence: "excused", text: "2 Stunden. Entschuldigt, Klausur in Mathe verpasst." },
            ],
          },
        },
      },
    ])("shows $rule", ({ day, is }) => {
      expect(on(day)).toMatchObject(is);
    });

    it("keeps the way to each of two absences on one day", () => {
      const afternoon = {
        ...absence("afternoon", "2026-1", "2026-11-30", "2026-11-30", ["2026-11-30"]),
        courses: [missed("de-1", "2026-11-30")] as const,
        parentSignature: signature(1),
      };

      const [week] = AbsenceBook.calendar(
        {
          dates: { start: date("2026-11-30"), end: date("2026-12-04") },
          absences: [open, afternoon],
        },
        source,
        [],
        date("2026-12-16"),
      );

      expect(week?.days[0]?.missed).toMatchObject({
        lessons: 2,
        inPart: false,
        absences: [
          { absence: "open", text: "Mathe. 2 Unterschriften fehlen." },
          { absence: "afternoon", text: "Deutsch. Unterschrift der Lehrkraft für Deutsch fehlt." },
        ],
      });
    });

    it("names whose signature is missing once it is only one", () => {
      const one = AbsenceBook.calendar(
        {
          dates: { start: date("2026-11-30"), end: date("2026-12-04") },
          absences: [{ ...open, parentSignature: signature(1) }],
        },
        source,
        [],
        date("2026-12-16"),
      );

      expect(one[0]?.days[0]?.missed?.absences[0].text).toBe(
        "Mathe. Unterschrift der Lehrkraft für Mathematik fehlt.",
      );
    });
  });
});
