import { describe, expect, it } from "@effect/vitest";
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
    { millis: 0, time: "0:00" },
    { millis: 28_800_000, time: "8:00" },
    { millis: 86_399_999, time: "23:59" },
  ])("writes $millis ms after midnight as $time", ({ millis, time }) => {
    expect(DateText.time(millis)).toBe(time);
  });

  it("keeps a short weekday, its day and its month on one line", () => {
    const day = date("2027-01-09");

    expect([DateText.short(day, day), DateText.medium(day), DateText.long(day)]).toEqual([
      "Sa,\u00A09.1.",
      "Sa,\u00A09.\u00A0Januar",
      "Samstag, 9.\u00A0Januar",
    ]);

    expect(DateText.range(28_800_000, 34_200_000)).toBe("8:00 bis 9:30");
  });

  it.each([
    ["2026-07-31", "Fr,\u00A031.7.2026"],
    ["2026-08-01", "Sa,\u00A01.8."],
    ["2027-07-31", "Sa,\u00A031.7."],
    ["2027-08-01", "So,\u00A01.8.2027"],
  ])("writes %s on a page of 2026/27 as %s", (day, shown) => {
    const year = { start: date("2026-08-01"), end: date("2027-07-31") };

    expect(DateText.shortIn(date(day), year)).toBe(shown);
  });

  // An account instant reads in Germany's zone, across midnight, the new year and clock changes.
  it.each([
    {
      name: "the last minute before midnight",
      at: "2026-11-18T22:59:59.999Z",
      shown: "18.11.2026 um 23:59",
    },
    { name: "midnight", at: "2026-11-18T23:00:00Z", shown: "19.11.2026 um 0:00" },
    { name: "1 January from midnight", at: "2026-12-31T23:00:00Z", shown: "01.01.2027 um 0:00" },
    { name: "29 February", at: "2028-02-29T11:00:00Z", shown: "29.02.2028 um 12:00" },
    {
      name: "the last minute before the clocks go forward",
      at: "2026-03-29T00:59:00Z",
      shown: "29.03.2026 um 1:59",
    },
    {
      name: "the first minute after the clocks go forward",
      at: "2026-03-29T01:00:00Z",
      shown: "29.03.2026 um 3:00",
    },
    {
      name: "the first 02:30 when the clocks go back",
      at: "2026-10-25T00:30:00Z",
      shown: "25.10.2026 um 2:30",
    },
    {
      name: "the second 02:30 when the clocks go back",
      at: "2026-10-25T01:30:00Z",
      shown: "25.10.2026 um 2:30",
    },
  ])("writes $name as $shown", ({ at, shown }) => {
    expect(DateText.dayAtTime(Date.parse(at))).toBe(shown);
  });
});
