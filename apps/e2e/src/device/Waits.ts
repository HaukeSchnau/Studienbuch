/**
 * How long a run waits for the browser. CI waits longer: on srv-2, beside the orchestrators, headless
 * Chromium once sent nothing for 18 s at load 84, and CI's agents are shared too. Local runs keep
 * short waits, so a slow screen still fails where it's built.
 */
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

export * as Waits from "./Waits.ts";

/** Whether this is a CI run: Calder sets `CI` in every step. */
export const ci = Effect.runSync(
  Effect.gen(function* () {
    return Option.isSome(yield* Config.option(Config.String("CI")));
  }),
);

/** One step, `expect`'s default. */
export const step = ci ? 60_000 : 15_000;

/** The app asks a busy server again for about 30 seconds before it says so (`ServerCall`). */
export const patience = 30_000 + step;

/** Keeping the release for an offline start fetches all of it, so it gets two steps. */
export const keepRelease = 2 * step;

/**
 * A whole scenario, which signs up through the app. On a busy srv-2 the two-device one took over
 * 90 s with every step in time.
 */
export const scenario = ci ? 420_000 : 180_000;

/**
 * Every scenario together in CI, under the `e2e` step's limit in `.calder/ci.ts`, so a slow run
 * ends with Playwright's report rather than Calder stopping it mid-scenario. 0 is no limit.
 */
export const suite = ci ? 25 * 60_000 : 0;
