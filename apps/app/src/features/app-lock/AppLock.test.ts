import { assert, describe, it } from "@effect/vitest";
import * as Option from "effect/Option";

import { AppLock } from "./AppLock.ts";

type Step = { readonly foreground: boolean; readonly at: number } | { readonly unlockedAt: number };

const run = (steps: ReadonlyArray<Step>) =>
  steps.reduce(
    (lock, step) =>
      "unlockedAt" in step
        ? AppLock.unlocked(lock, step.unlockedAt)
        : AppLock.moved(lock, step.foreground, step.at),
    AppLock.started,
  );

const on = Option.some(true);
const away = (at: number) => ({ foreground: false, at });
const back = (at: number) => ({ foreground: true, at });
const unlocked = (at: number) => ({ unlockedAt: at });
const minute = 60_000;

describe("AppLock", () => {
  it("every start is locked while the lock is on, and open while it's off", () => {
    const lock = run([back(0)]);

    assert.strictEqual(AppLock.view(on, lock), "locked");
    assert.strictEqual(AppLock.view(Option.some(false), lock), "open");
    assert.strictEqual(AppLock.view(Option.none(), lock), "loading");
    // Each return counts, so a leave and a return seen as one change still differ.
    assert.strictEqual(run([back(0), away(1), back(2)]).returns, lock.returns + 1);
  });

  it("locks again only after the app was away for the grace period", () => {
    const rows: ReadonlyArray<readonly [string, ReadonlyArray<Step>, AppLock.View]> = [
      ["away, then back in time", [away(minute), back(2 * minute - 1)], "open"],
      ["away for exactly the grace", [away(minute), back(2 * minute)], "locked"],
      [
        "inactive then background counts from the first",
        [away(0), away(50_000), back(minute)],
        "locked",
      ],
      ["the clock went back", [away(minute), back(minute - 1)], "locked"],
    ];

    for (const [name, steps, expected] of rows) {
      assert.strictEqual(AppLock.view(on, run([back(0), unlocked(0), ...steps])), expected, name);
    }
  });

  it("the system's sheet doesn't lock it again, however long it takes and whichever ends first", () => {
    const rows: ReadonlyArray<readonly [string, ReadonlyArray<Step>]> = [
      ["confirmed, then back", [away(0), unlocked(5 * minute), back(5 * minute + 10)]],
      ["back, then confirmed", [away(0), back(5 * minute), unlocked(5 * minute + 10)]],
    ];

    for (const [name, steps] of rows) {
      assert.strictEqual(AppLock.view(on, run([back(0), ...steps])), "open", name);
    }
  });

  it("time away after the sheet counts from the confirmation", () => {
    const lock = run([back(0), away(0), unlocked(10), back(10 + minute)]);

    assert.strictEqual(AppLock.view(on, lock), "locked");
  });

  // Without the lock, the app switcher showed a Notfallkarte's code to whoever held the phone.
  it.each([
    { lock: Option.some(false), secret: false, covered: Option.some(false) },
    { lock: Option.some(false), secret: true, covered: Option.some(true) },
    { lock: on, secret: false, covered: on },
    { lock: on, secret: true, covered: on },
    // While the setting is read, a secret covers at once, and nothing else changes the cover.
    { lock: Option.none<boolean>(), secret: true, covered: Option.some(true) },
    { lock: Option.none<boolean>(), secret: false, covered: Option.none<boolean>() },
  ])(
    "covers the app switcher's picture for the lock or a secret on screen (%#)",
    ({ lock, secret, covered }) => {
      assert.deepStrictEqual(AppLock.covered(lock, secret), covered);
    },
  );
});
