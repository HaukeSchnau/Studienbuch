import { assert, describe, it } from "@effect/vitest";

import { lets, pull } from "./pulling.ts";

describe("a sheet under the finger", () => {
  it.each([
    ["a short pull", 60, 0, false],
    ["a long one", 200, 0, true],
    ["a short one with speed", 60, 1200, true],
    ["a long one that goes back up", 200, -500, false],
  ])("%s", (_, by, speed, closes) => {
    assert.strictEqual(lets(by, speed, 450), closes);
  });

  it("follows down, and hardly up", () => {
    assert.deepStrictEqual([pull(100), pull(-100)], [100, -12]);
  });
});
