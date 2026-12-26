import { expect, it } from "@effect/vitest";

import { follow, settle, step } from "./dialing.ts";

it.each([
  ["one step to the left", 5, -step, 6],
  ["half a step to the right", 5, step / 2, 4.5],
  ["past the first value", 0, step, -0.3],
  ["past the last value", 15, -step, 15.3],
])("the dial follows the finger %s", (_, from, by, at) => {
  expect(follow(from, by, 16)).toBeCloseTo(at);
});

it.each([
  ["rests on the nearest value", 7.4, 0, 7],
  ["runs on with a flick", 7.4, -460, 9],
  ["stops at the first value", 1.2, 2000, 0],
  ["stops at the last value", 14.2, -2000, 15],
])("a dial let go %s", (_, at, speed, value) => {
  expect(settle(at, speed, 16)).toBe(value);
});
