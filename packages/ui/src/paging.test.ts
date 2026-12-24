import { describe, expect, it } from "@effect/vitest";

import { follow, turn } from "./paging.ts";

const middle = { before: true, after: true };
const first = { before: false, after: true };
const last = { before: true, after: false };

describe("follow", () => {
  it.each([
    { at: "between pages", dx: -120, ends: middle, moved: -120 },
    { at: "back past the first", dx: 120, ends: first, moved: 30 },
    { at: "on from the first", dx: -120, ends: first, moved: -120 },
    { at: "on past the last", dx: -120, ends: last, moved: -30 },
  ])("moves the pages $moved for $dx $at", ({ dx, ends, moved }) => {
    expect(follow(dx, ends)).toBe(moved);
  });
});

describe("turn", () => {
  it.each([
    { what: "a slow drag short of 24 %", dx: -95, speed: 0, ends: middle, to: 0 },
    { what: "a slow drag past 24 %", dx: -97, speed: 0, ends: middle, to: 1 },
    { what: "the same drag back", dx: 97, speed: 0, ends: middle, to: -1 },
    { what: "a short flick", dx: -20, speed: -500, ends: middle, to: 1 },
    { what: "a long drag thrown back", dx: -150, speed: 400, ends: middle, to: 0 },
    { what: "a flick past the last page", dx: -200, speed: -900, ends: last, to: 0 },
    { what: "a flick before the first page", dx: 200, speed: 900, ends: first, to: 0 },
  ] as const)("$what turns by $to", ({ dx, speed, ends, to }) => {
    expect(turn(dx, speed, 400, ends)).toBe(to);
  });
});
