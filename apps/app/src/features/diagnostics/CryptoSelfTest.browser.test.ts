import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { CryptoSelfTest } from "./CryptoSelfTest.ts";

it.effect("a run nobody reads any more counts for nothing, and the next one is whole", () =>
  Effect.gen(function* () {
    const removals: Array<() => void> = [];

    // The registry removes what nobody reads any more in a task, which the test runs itself.
    const registry = yield* Effect.acquireRelease(
      Effect.sync(() =>
        AtomRegistry.make({
          scheduleTask: (task) => {
            removals.push(task);

            return () => {};
          },
        }),
      ),
      (made) => Effect.sync(() => made.dispose()),
    );

    const leave = registry.mount(CryptoSelfTest.outcomes);

    leave();

    for (const remove of removals.splice(0)) remove();

    assert.isFalse(registry.getNodes().has(CryptoSelfTest.outcomes));
    assert.deepStrictEqual(registry.get(CryptoSelfTest.finished), Option.none());

    const all = yield* AtomRegistry.getResult(registry, CryptoSelfTest.outcomes);

    assert.deepStrictEqual(
      all.filter(({ status }) => status !== "passed"),
      [],
    );
    assert.deepStrictEqual(registry.get(CryptoSelfTest.finished), Option.some(all));
    assert.isFalse(AsyncResult.isWaiting(registry.get(CryptoSelfTest.outcomes)));
  }).pipe(Effect.scoped),
);
