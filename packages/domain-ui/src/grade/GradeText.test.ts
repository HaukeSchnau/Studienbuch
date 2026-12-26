import { describe, expect, it } from "@effect/vitest";
import { CivilTime } from "@stu/core";
import * as Schema from "effect/Schema";

import { GradeText } from "./GradeText.ts";

const date = Schema.decodeSync(CivilTime.PlainDate);

describe("GradeText.axis", () => {
  it.each([
    ["Points", [], { from: 0, to: 15, ticks: [0, 5, 10, 15] }],
    ["Points", [8, 9.5, 14], { from: 7, to: 15, ticks: [7, 8, 9, 10, 11, 12, 13, 14, 15] }],
    ["Points", [0.5, 3], { from: 0, to: 4, ticks: [0, 1, 2, 3, 4] }],
    ["Points", [2, 14], { from: 1, to: 15, ticks: [5, 10, 15] }],
    ["Marks", [], { from: 6, to: 1, ticks: [6, 5, 4, 3, 2, 1] }],
    ["Marks", [2.3, 3], { from: 4, to: 1, ticks: [4, 3, 2, 1] }],
    ["Marks", [5.5], { from: 6, to: 4, ticks: [6, 5, 4] }],
    ["Marks", [7], { from: 6, to: 5, ticks: [6, 5] }],
  ] as const)("spans %s %j as %j", (scale, values, axis) => {
    expect(GradeText.axis(scale, values)).toStrictEqual(axis);
  });
});

describe("GradeText.sameDay", () => {
  const christmas = date("2026-12-25");
  const year = { start: date("2026-08-01"), end: date("2027-07-31") };
  const long = "Referat über die Entwicklung der Bevölkerung in Niedersachsen";
  const plain = (value: number) => ({ value, note: undefined });

  it.each([
    ["Points", [{ value: 7, note: "Referat Oktober" }], "stehen schon 7 Punkte (Referat Oktober)."],
    ["Points", [plain(7)], "stehen schon 7 Punkte."],
    ["Points", [plain(1)], "steht schon 1 Punkt."],
    [
      "Points",
      [{ value: 7, note: "Referat Oktober" }, plain(9.5)],
      "stehen schon 7 Punkte (Referat Oktober) und 9,5 Punkte.",
    ],
    ["Points", [plain(7), plain(9), plain(11)], "stehen schon 7 Punkte, 9 Punkte und 11 Punkte."],
    [
      "Points",
      [{ value: 7, note: long }],
      "stehen schon 7 Punkte (Referat über die Entwicklung der Bevölk…).",
    ],
    // An emoji is two code units, and half of one shows as a replacement character.
    [
      "Points",
      [{ value: 7, note: "Lied mit Klavier und Gitarre gesungen 🎵 und getanzt" }],
      "stehen schon 7 Punkte (Lied mit Klavier und Gitarre gesungen 🎵…).",
    ],
    ["Marks", [{ value: 2, note: "Vokabeln" }], "steht schon die Note 2 (Vokabeln)."],
    ["Marks", [plain(2), plain(3)], "stehen schon die Noten 2 und 3."],
  ] as const)("on the scale %s, %j", (scale, grades, sentence) => {
    expect(GradeText.sameDay(scale, christmas, year, grades)).toBe(`Am 25.12. ${sentence}`);
  });
});

it.each([
  ["Written", false, "Klausur"],
  ["Oral", false, "Mündlich"],
  ["Overall", true, "Zeugnis"],
  ["Overall", false, "Zwischenstand"],
] as const)("names %s, at the end of the term: %s, %s", (kind, endOfTerm, title) => {
  expect(GradeText.title({ kind, endOfTerm })).toBe(title);
});
