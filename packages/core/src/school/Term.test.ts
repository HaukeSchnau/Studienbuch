import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import { Fixture } from "../testing/Fixture.ts";
import { SchoolYear } from "./SchoolYear.ts";
import { Term } from "./Term.ts";

const { date } = Fixture;

const terms = [
  {
    id: "winter",
    row: {
      schoolYearId: Fixture.schoolYear,
      name: "Winter",
      dates: { start: date("2026-08-01"), end: date("2027-01-31") },
    },
  },
  {
    id: "summer",
    row: {
      schoolYearId: Fixture.schoolYear,
      name: "Sommer",
      dates: { start: date("2027-02-01"), end: date("2027-07-31") },
    },
  },
];

describe("Term.containing", () => {
  it.each([
    { day: "2026-08-01", term: "winter" },
    { day: "2027-01-31", term: "winter" },
    { day: "2027-02-01", term: "summer" },
    { day: "2027-08-01", term: undefined },
  ])("puts $day in $term, counting both ends of a term", ({ day, term }) => {
    expect(Option.getOrUndefined(Term.containing(terms, date(day)))?.id).toBe(term);
  });
});

describe("Term.shown", () => {
  const books = terms.map(({ id, row }) => ({ id, dates: row.dates }));

  const shown = (today: string, wanted?: string) =>
    Option.map(Term.shown(books, date(today), wanted), (each) => each.id);

  it.each([
    { rule: "the term the address names", today: "2026-11-16", wanted: "summer", is: "summer" },
    { rule: "the term that holds today", today: "2027-03-01", wanted: "nope", is: "summer" },
    { rule: "the latest that began, in the holidays", today: "2027-08-10", is: "summer" },
    { rule: "the first, before any began", today: "2026-07-01", is: "winter" },
  ])("$rule", ({ today, wanted, is }) => {
    expect(shown(today, wanted)).toEqual(Option.some(is));
  });
});

describe("Term.previous", () => {
  const nextYear = {
    id: "next-winter",
    row: {
      schoolYearId: SchoolYear.Id.make("demo-school-2027-28"),
      name: "Winter",
      dates: { start: date("2027-08-01"), end: date("2028-01-31") },
    },
  };

  it("finds the term before one in its school year, and none before a year's first term", () => {
    const all = [...terms].reverse().concat(nextYear);

    expect(all.map((term) => Option.getOrUndefined(Term.previous(all, term))?.id)).toEqual([
      "winter",
      undefined,
      undefined,
    ]);
  });
});
