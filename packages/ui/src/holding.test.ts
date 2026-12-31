import { expect, it } from "@effect/vitest";

import { isDone, next, rest, taken, takes, type Hold } from "./holding.ts";

/** `hold` after frames that each come `gaps` ms after the one before. */
const after = (hold: Hold, gaps: ReadonlyArray<number>) => gaps.reduce(next, hold);

const frames = (count: number, gap = 16) => Array.from({ length: count }, () => gap);

it("is done only once it was held to the end", () => {
  // The first frame only sees the finger.
  expect(isDone(after(taken, frames(100)))).toBe(false);
  expect(isDone(after(taken, frames(101)))).toBe(true);
});

it("runs back in 400 ms once let go, and is never done on the way", () => {
  const almost = { ...after(taken, frames(100)), down: false };

  expect(isDone(next({ down: false, held: takes, seen: true }, 0))).toBe(false);
  expect(after(almost, frames(10)).held).toBeGreaterThan(0);
  expect(after(almost, frames(25))).toEqual(rest);
});

// The frames go on while the last hold runs back, so the time since the last one isn't this finger's.
it("counts nothing from before the finger went down", () => {
  expect(next(taken, 40).held).toBe(0);
});

// A finger that lifts while the app is stuck is heard only afterwards, and by then the clock alone
// would say that it was held long enough.
it("doesn't count the time the app was stuck", () => {
  expect(isDone(after(taken, [...frames(81), 450]))).toBe(false);
});

it("ends where nobody watched the finger for long", () => {
  expect(after(taken, [...frames(99), 501, ...frames(100)]).down).toBe(false);
});
