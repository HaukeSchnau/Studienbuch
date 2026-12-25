import { assert, it } from "@effect/vitest";
import { Ports } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { vi } from "vite-plus/test";

import { AppLifecycle } from "./AppLifecycle.ts";

it.effect("tells that the app leaves and comes back where the network can't be read", () =>
  Effect.gen(function* () {
    const network = vi
      .spyOn(navigator, "onLine", "get")
      .mockImplementation(() => assert.fail("no network state"));

    const visibility = vi.spyOn(document, "visibilityState", "get");

    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        network.mockRestore();
        visibility.mockRestore();
      }),
    );

    const { changes } = yield* Ports.Lifecycle;
    const next = yield* Stream.toPull(changes);

    // The first state comes once the read has failed.
    assert.deepStrictEqual(yield* next, [{ foreground: true, online: true }]);

    for (const [shown, foreground] of [
      ["hidden", false],
      ["visible", true],
    ] as const) {
      visibility.mockReturnValue(shown);
      document.dispatchEvent(new Event("visibilitychange"));
      assert.deepStrictEqual(yield* next, [{ foreground, online: true }]);
    }
  }).pipe(Effect.scoped, Effect.provide(AppLifecycle.layer)),
);
