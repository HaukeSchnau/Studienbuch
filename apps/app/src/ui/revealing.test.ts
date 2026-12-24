import { expect, it } from "@effect/vitest";

import { revealed } from "./revealing.ts";

it.each([
  ["nothing to scroll", { top: 150, height: 80 }, 330, 400, 0],
  ["the end, with the field in view", { top: 150, height: 80 }, 330, 200, 130],
  ["the field, where the end would push it out", { top: 150, height: 80 }, 460, 200, 142],
  ["the last line of a field taller than the room", { top: 150, height: 300 }, 520, 200, 258],
])("a sheet shows %s", (_, field, content, room, y) => {
  expect(revealed({ field, content, room })).toBe(y);
});
