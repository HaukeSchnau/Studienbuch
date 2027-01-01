import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { TabOwner } from "./TabOwner.ts";

// The browser grants the lock while the page is busy, and the page hears of it only after its wait. This
// test comes first: in Chromium, one that has just waited for the browser would hear of it in time.
it.effect("a page that is busy for longer than it waits still owns a free device", () =>
  Effect.gen(function* () {
    const claimed = TabOwner.claim("busy");

    // oxlint-disable-next-line schnau/no-wall-clock-in-tests -- only a page that is really busy misses the grant
    for (const end = performance.now() + 1500; performance.now() < end;) continue;

    assert.strictEqual(yield* Effect.promise(() => claimed), "owner");
  }),
);

// A browser that blocks the site's storage refuses Web Locks. Such a tab must not count as the
// owner: another tab may hold the device's lock and its OPFS database.
it.effect("a tab whose lock the browser refuses owns nothing", () =>
  Effect.gen(function* () {
    const request = navigator.locks.request.bind(navigator.locks);

    const claimed = yield* Effect.acquireUseRelease(
      Effect.sync(() => {
        navigator.locks.request = () =>
          // oxlint-disable-next-line schnau/no-throwing-errors -- it plays a browser that refuses locks
          Promise.reject(new DOMException("request() is not allowed", "SecurityError"));
      }),
      () => Effect.promise(() => TabOwner.claim("locks-refused")),
      () => Effect.sync(() => void (navigator.locks.request = request)),
    );

    assert.strictEqual(claimed, "blocked");
  }),
);

/** Holds `device`'s lock as the page before does, until the answer is called. */
const heldBefore = (device: string) =>
  Effect.promise(
    () =>
      new Promise<() => void>((held) => {
        void navigator.locks.request(
          `studienbuch:${device}`,
          () => new Promise<void>((letGo) => held(letGo)),
        );
      }),
  );

// A reload starts the new page while the one before still holds the lock, most of all the second of
// two quick ones.
it.effect("a tab reloaded twice in a moment owns its device again", () =>
  Effect.gen(function* () {
    const letGo = yield* heldBefore("reloaded");
    const claimed = TabOwner.claim("reloaded");

    // The browser answers it after the claim's request, which then waits or was refused.
    yield* Effect.promise(() => navigator.locks.query());
    letGo();

    assert.strictEqual(yield* Effect.promise(() => claimed), "owner");
  }),
);

it.effect("a second tab learns that another one keeps the device", () =>
  Effect.gen(function* () {
    yield* heldBefore("elsewhere");

    assert.strictEqual(yield* Effect.promise(() => TabOwner.claim("elsewhere")), "parked");
  }),
);

it.effect("a second tab whose browser won't say who owns the device owns nothing", () =>
  Effect.gen(function* () {
    yield* heldBefore("unsaid");

    const query = navigator.locks.query.bind(navigator.locks);

    const claimed = yield* Effect.acquireUseRelease(
      Effect.sync(() => {
        // oxlint-disable-next-line schnau/no-throwing-errors -- it plays a browser that refuses to answer
        navigator.locks.query = () => Promise.reject(new DOMException("no", "SecurityError"));
      }),
      () => Effect.promise(() => TabOwner.claim("unsaid")),
      () => Effect.sync(() => void (navigator.locks.query = query)),
    );

    assert.strictEqual(claimed, "blocked");
  }),
);
