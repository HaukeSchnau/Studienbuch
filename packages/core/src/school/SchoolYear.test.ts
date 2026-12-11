import { describe, expect, it } from "@effect/vitest";
import { CivilTime } from "../civil-time/CivilTime.ts";
import { Fixture } from "../testing/Fixture.ts";
import { SchoolYear } from "./SchoolYear.ts";

const { date } = Fixture;

/** A school whose timetable source starts the year on 27 July, splitting it on 15 February. */
const july: SchoolYear.Calendar = {
  start: { month: 7, day: 20 },
  secondHalf: { month: 2, day: 15 },
};

describe("SchoolYear.around", () => {
  it.each([
    { day: "2026-08-01", year: "2026", half: 1 },
    { day: "2027-01-31", year: "2026", half: 1 },
    { day: "2027-02-01", year: "2026", half: 2 },
    { day: "2027-07-31", year: "2026", half: 2 },
    { day: "2027-08-01", year: "2027", half: 1 },
    { day: "2026-07-27", year: "2026", half: 1, calendar: july },
    { day: "2027-02-14", year: "2026", half: 1, calendar: july },
    { day: "2027-02-15", year: "2026", half: 2, calendar: july },
    { day: "2027-07-19", year: "2026", half: 2, calendar: july },
    { day: "2027-07-20", year: "2027", half: 1, calendar: july },
  ])("puts $day in half $half of $year", ({ day, year, half, calendar }) => {
    const around = SchoolYear.around(date(day), calendar);

    expect([around.id, around.current.number]).toEqual([year, half]);
    expect(CivilTime.contains(around.row.dates, date(day))).toBe(true);
    expect(CivilTime.contains(around.current.dates, date(day))).toBe(true);
  });
});
