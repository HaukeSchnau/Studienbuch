import { describe, expect, it } from "@effect/vitest";
import { CivilTime, type GradeRules, SchoolYear, Term } from "@stu/core";
import { SubjectMark } from "@stu/domain-ui/subject/SubjectMark";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { Gradebook } from "./Gradebook.ts";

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

const course = (id: string, name: string, shortName: string): Gradebook.Course => ({
  id,
  subjectId: shortName.toLowerCase(),
  ...SubjectMark.named(id, Option.some({ name, shortName })),
});

const grade = (
  id: string,
  courseId: string,
  kind: GradeRules.Kind,
  value: number,
  on: string,
): Gradebook.Stored => ({
  id,
  courseId,
  termId: winter.id,
  kind,
  value,
  date: date(on),
  note: undefined,
  endOfTerm: false,
  scale: undefined,
  waiting: false,
});

/** Lena in Jahrgang 11 at a school under Niedersachsen's rules, winter term only. */
const source: Gradebook.Source = {
  settings: { state: "DE-NI", firstGradedLevel: 8 },
  terms: [summer, winter],
  enrollments: [{ termId: winter.id, gradeLevel: 11, courseIds: ["ma-1", "de-1"] }],
  courses: new Map([
    ["ma-1", course("ma-1", "Mathematik", "MA")],
    ["de-1", course("de-1", "Deutsch", "DE")],
    ["ku-1", course("ku-1", "Kunst", "KU")],
  ]),
  grades: [
    grade("a", "ma-1", "Written", 12, "2026-09-18"),
    grade("b", "ma-1", "Oral", 9, "2026-10-21"),
    grade("c", "de-1", "Overall", 11, "2026-11-06"),
    // Kunst left the course choice after its Klausur.
    grade("d", "ku-1", "Written", 13, "2026-10-09"),
  ],
};

const lines = (book: Gradebook.TermBook) =>
  book.courses.map((each) => `${each.subject} ${each.standing._tag} ${String(each.grades)}`);

describe("Gradebook.terms", () => {
  it("gives the terms with a course choice, and each course's Stand by subject", () => {
    const books = Gradebook.terms(source);

    expect(books.map((each) => each.name)).toEqual(["1. Halbjahr 2026/27"]);
    expect(books.map(lines)).toEqual([
      ["Deutsch Entered 1", "Kunst Estimated 1", "Mathematik Estimated 2"],
    ]);

    // Kunst shows, but only chosen courses count in the Schnitt, until it is chosen again.
    const counts = (enrollments: Gradebook.Source["enrollments"]) =>
      Gradebook.terms({ ...source, enrollments }).map((each) =>
        Option.map(each.average, ({ counted, of }) => [counted, of]),
      );

    expect(counts(source.enrollments)).toEqual([Option.some([2, 2])]);
    expect(
      counts([{ termId: winter.id, gradeLevel: 11, courseIds: ["ma-1", "de-1", "ku-1"] }]),
    ).toEqual([Option.some([3, 3])]);
  });

  it("shows a grade on its own scale and leaves it out of the Stand after a Jahrgang change", () => {
    // Points entered in Jahrgang 11, then a mark after the student corrected it to 10.
    const [book] = Gradebook.terms({
      ...source,
      enrollments: [{ termId: winter.id, gradeLevel: 10, courseIds: ["ma-1"] }],
      grades: [
        { ...grade("a", "ma-1", "Written", 2, "2026-09-18"), scale: "Points" },
        grade("b", "ma-1", "Written", 12, "2026-09-25"),
        grade("c", "ma-1", "Written", 3, "2026-10-09"),
      ],
    });

    const [math] = book?.courses ?? [];

    expect(math?.entries.map(({ id, otherScale }) => [id, otherScale])).toEqual([
      ["c", undefined],
      ["b", "Points"],
      ["a", "Points"],
    ]);
    expect(Option.map(math?.parts.written ?? Option.none(), BigDecimal.format)).toEqual(
      Option.some("3"),
    );
  });

  it("shows grades without a Stand at a school whose state core doesn't know", () => {
    const [book] = Gradebook.terms({ ...source, settings: { state: "DE-BY" } });

    expect(book === undefined ? [] : lines(book)).toEqual([
      "Deutsch None 1",
      "Kunst None 1",
      "Mathematik None 2",
    ]);
    expect(book?.average).toEqual(Option.none());
  });
});

describe("Gradebook.shown", () => {
  const books = Gradebook.terms({
    ...source,
    enrollments: [
      ...source.enrollments,
      { termId: summer.id, gradeLevel: 11, courseIds: ["ma-1"] },
    ],
  });

  const shown = (today: string, wanted?: string) =>
    Option.map(Gradebook.shown(books, date(today), wanted), (each) => each.id);

  it.each([
    { rule: "the term the address names", today: "2026-11-16", wanted: "2026-2", is: "2026-2" },
    { rule: "the term that holds today", today: "2027-03-01", wanted: "nope", is: "2026-2" },
    { rule: "the latest that began, in the holidays", today: "2027-08-10", is: "2026-2" },
    { rule: "the first, before any began", today: "2026-07-01", is: "2026-1" },
  ])("$rule", ({ today, wanted, is }) => {
    expect(shown(today, wanted)).toEqual(Option.some(is));
  });
});

describe("Gradebook.days", () => {
  it.each([
    {
      rule: "the term so far",
      today: "2026-11-16",
      range: "2026-08-01 2026-11-16",
      first: "2026-11-16",
    },
    {
      rule: "a past term whole",
      today: "2027-03-01",
      range: "2026-08-01 2027-01-31",
      first: "2027-01-31",
    },
    {
      rule: "a term yet to come",
      today: "2026-07-01",
      range: "2026-08-01 2026-08-01",
      first: "2026-08-01",
    },
  ])("$rule", ({ today, range, first }) => {
    const { range: days } = Gradebook.days(winter.row, date(today));

    expect(`${CivilTime.format(days.start)} ${CivilTime.format(days.end)}`).toBe(range);
    expect(CivilTime.format(Gradebook.firstDay(winter.row, date(today)))).toBe(first);
  });
});
