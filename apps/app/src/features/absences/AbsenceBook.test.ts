import { describe, expect, it } from "@effect/vitest";
import { Absence, CivilTime, Course, SchoolYear, Signature, Term } from "@stu/core";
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
        { termId: "2026-1", courseIds: ["ma-1"] },
        { termId: "2026-2", courseIds: ["ma-1"] },
      ],
      courses: new Map(),
      ofAge: false,
      codes: new Map(),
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
        { termId: "2025-1", courseIds: [] },
        { termId: "2025-2", courseIds: [] },
      ],
      courses: new Map(),
      ofAge: false,
      codes: new Map(),
      absences: [absence("a", "2025-2", "2026-03-02", "2026-03-02", ["2026-03-02"])],
    });

    expect(books.map(({ id, courseIds }) => ({ id, courseIds }))).toEqual([
      { id: "2025-2", courseIds: [] },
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
