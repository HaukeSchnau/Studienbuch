import { describe, expect, it } from "@effect/vitest";
import { School } from "../school/School.ts";
import { Fixture } from "../testing/Fixture.ts";
import { DateText } from "./DateText.ts";

const { date } = Fixture;

describe("DateText", () => {
  it.each([
    {
      day: "2027-01-01",
      numeric: "01.01.2027",
      dayMonthYear: "1.1.2027",
      formal: "1. Januar 2027",
    },
    {
      day: "2028-02-29",
      numeric: "29.02.2028",
      dayMonthYear: "29.2.2028",
      formal: "29. Februar 2028",
    },
    { day: "2026-03-09", numeric: "09.03.2026", dayMonthYear: "9.3.2026", formal: "9. März 2026" },
    {
      day: "2026-12-31",
      numeric: "31.12.2026",
      dayMonthYear: "31.12.2026",
      formal: "31. Dezember 2026",
    },
  ])("writes $day as $numeric", ({ day, ...expected }) => {
    const each = date(day);

    expect({
      numeric: DateText.numeric(each),
      dayMonthYear: DateText.dayMonthYear(each),
      formal: DateText.formal(each),
    }).toEqual(expected);
  });

  it.each([
    { millis: 0, time: "00:00" },
    { millis: 28_800_000, time: "08:00" },
    { millis: 86_399_999, time: "23:59" },
  ])("writes $millis ms after midnight as $time", ({ millis, time }) => {
    expect(DateText.time(millis)).toBe(time);
  });

  // How every caller writes an instant: `School.now` first, in Germany's zone without a school row.
  it.each([
    {
      name: "the last minute before midnight",
      at: "2026-11-18T22:59:59.999Z",
      shown: "18.11.2026 23:59",
    },
    { name: "midnight", at: "2026-11-18T23:00:00Z", shown: "19.11.2026 00:00" },
    { name: "1 January from midnight", at: "2026-12-31T23:00:00Z", shown: "01.01.2027 00:00" },
    { name: "29 February", at: "2028-02-29T11:00:00Z", shown: "29.02.2028 12:00" },
    {
      name: "the last minute before the clocks go forward",
      at: "2026-03-29T00:59:00Z",
      shown: "29.03.2026 01:59",
    },
    {
      name: "the first minute after the clocks go forward",
      at: "2026-03-29T01:00:00Z",
      shown: "29.03.2026 03:00",
    },
    {
      name: "the first 02:30 when the clocks go back",
      at: "2026-10-25T00:30:00Z",
      shown: "25.10.2026 02:30",
    },
    {
      name: "the second 02:30 when the clocks go back",
      at: "2026-10-25T01:30:00Z",
      shown: "25.10.2026 02:30",
    },
  ])("writes $name as $shown", ({ at, shown }) => {
    const now = School.now(undefined, Date.parse(at));

    expect(`${DateText.numeric(now.date)} ${DateText.time(now.time)}`).toBe(shown);
  });
});
