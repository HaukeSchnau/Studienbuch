import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { TabOwner } from "./TabOwner.ts";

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
