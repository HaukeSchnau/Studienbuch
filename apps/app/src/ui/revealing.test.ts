import { expect, it } from "@effect/vitest";

import { grew, revealed } from "./revealing.ts";

it.each([
  ["nothing to scroll", { top: 150, height: 80 }, 330, 400, 0],
  ["the end, with the field in view", { top: 150, height: 80 }, 330, 200, 130],
  ["the field, where the end would push it out", { top: 150, height: 80 }, 460, 200, 142],
  ["the last line of a field taller than the room", { top: 150, height: 300 }, 520, 200, 258],
])("a sheet shows %s", (_, field, content, room, y) => {
  expect(revealed({ field, content, room })).toBe(y);
});

it.each([
  { what: "the first content of an empty sheet", before: 0, now: 150, is: false },
  { what: "a height that a phone rounded anew", before: 600.0000001, now: 600.00008, is: false },
  { what: "a line of text", before: 600, now: 620, is: true },
  { what: "something that closed", before: 600, now: 310, is: false },
])("$what: $is", ({ before, now, is }) => {
  expect(grew(before, now)).toBe(is);
});
