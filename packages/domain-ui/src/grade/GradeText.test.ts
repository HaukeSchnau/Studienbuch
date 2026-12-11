import { describe, expect, it } from "@effect/vitest";

import { GradeText } from "./GradeText.ts";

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
