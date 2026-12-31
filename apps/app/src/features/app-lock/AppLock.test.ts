import { assert, describe, it } from "@effect/vitest";
import * as Option from "effect/Option";

import { AppLock } from "./AppLock.ts";

type Step =
  | { readonly foreground: boolean; readonly at: number }
  | { readonly unlockedAt: number }
  | { readonly confirmedAt: number }
  | "opened";

const run = (steps: ReadonlyArray<Step>) =>
  steps.reduce(
    (lock, step) =>
      step === "opened"
        ? AppLock.opened(lock)
        : "unlockedAt" in step
          ? AppLock.confirmed(lock, step.unlockedAt, "open")
          : "confirmedAt" in step
            ? AppLock.confirmed(lock, step.confirmedAt, "opening")
            : AppLock.moved(lock, step.foreground, step.at),
    AppLock.started,
  );

const on = Option.some(true);
const away = (at: number) => ({ foreground: false, at });
const back = (at: number) => ({ foreground: true, at });
const unlocked = (at: number) => ({ unlockedAt: at });

/** Confirmed on the lock screen, whose notebook then opens. */
const confirmed = (at: number) => ({ confirmedAt: at });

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

  // `opens` starts the notebook's animation, and each new locking asks again with a closed notebook.
  it("the notebook opens in front of the owner, and locks again after a minute away", () => {
    const rows: ReadonlyArray<
      readonly [string, ReadonlyArray<Step>, AppLock.View, opens: boolean, lockings: number]
    > = [
      ["never confirmed", ["opened"], "locked", false, 1],
      ["confirmed", [confirmed(1)], "opening", true, 1],
      ["confirmed behind the sheet", [away(1), confirmed(2)], "opening", false, 1],
      ["and back", [away(1), confirmed(2), back(3)], "opening", true, 1],
      ["the cover is open", [confirmed(1), "opened"], "open", false, 1],
      ["away as it opens", [confirmed(1), away(2), back(2 + minute)], "locked", false, 2],
      [
        "its end comes after it locked",
        [confirmed(1), away(2), back(2 + minute), "opened"],
        "locked",
        false,
        2,
      ],
      ["away while locked", [away(1), back(1 + minute)], "locked", false, 1],
    ];

    for (const [name, steps, view, opens, lockings] of rows) {
      const lock = run([back(0), ...steps]);

      assert.deepStrictEqual(
        { view: AppLock.view(on, lock), opens: AppLock.opens(lock), lockings: lock.lockings },
        { view, opens, lockings },
        name,
      );
    }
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
