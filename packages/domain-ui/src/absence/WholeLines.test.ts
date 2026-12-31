import { expect, it } from "@effect/vitest";

import { WholeLines } from "./WholeLines.ts";

// The head at the largest text: the day, a title of three lines, a sentence of two, the lessons.
const rows = [
  { top: 8, height: 36, line: 36 },
  { top: 48, height: 120, line: 39 },
  { top: 168, height: 60, line: 30 },
  { top: 228, height: 108, line: 36 },
];

it.each([
  { room: 400, ends: 336, why: "everything fits" },
  { room: 190, ends: 168, why: "the sentence would be cut" },
  { room: 167.8, ends: 168, why: "a line that a pixel's rounding made too high fits" },
  { room: 145, ends: 128, why: "the title's last line would be cut" },
  { room: 47, ends: 44, why: "only the day fits" },
  { room: 30, ends: 30, why: "not even the day fits" },
])("ends at $ends of $room points: $why", ({ room, ends }) => {
  expect(WholeLines.fit(rows, room)).toBe(ends);
});

it.each([
  { was: {}, all: 120, is: { all: 120 }, why: "nothing is laid out yet" },
  { was: { room: 90 }, all: 120, is: { all: 120, room: 90 }, why: "its room came first" },
  { was: { all: 96, room: 96 }, all: 120, is: { all: 120 }, why: "a line came, and it had room" },
  { was: { all: 140, room: 90 }, all: 120, is: { all: 120, room: 90 }, why: "it had too little" },
])("a text that became $all high: $why", ({ was, all, is }) => {
  expect(WholeLines.became(was, all)).toEqual(is);
});
