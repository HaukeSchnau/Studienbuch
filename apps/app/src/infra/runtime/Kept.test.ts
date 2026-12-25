import { assert, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";

import { Kept } from "./Kept.ts";

const Draft = Schema.Struct({ title: Schema.optionalKey(Schema.String) });

// The app's registry lets an atom go 400 ms after its last reader, and what that atom read another
// 400 ms later. A sheet closed by mistake is often opened again in between.
it.effect.each([0, 300, 500, 700, 900, 1500])(
  "a form opened again after %i ms has what was typed in it",
  (gap) =>
    Effect.gen(function* () {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.useRealTimers()));

      const registry = AtomRegistry.make({ defaultIdleTTL: 400 });
      yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));

      const runtime = Atom.runtime(KeyValueStore.layerMemory);
      const draft = Kept.atom({ runtime, key: "draft", schema: Draft, empty: {} });

      const settle = Effect.promise(() => vi.advanceTimersByTimeAsync(20));

      registry.mount(runtime);
      const close = registry.mount(draft);
      yield* settle;
      registry.set(draft, { title: "Aufsatz" });
      yield* settle;
      close();
      yield* Effect.promise(() => vi.advanceTimersByTimeAsync(gap));

      registry.mount(draft);
      yield* settle;

      assert.deepStrictEqual(AsyncResult.getOrThrow(registry.get(draft)), { title: "Aufsatz" });
    }).pipe(Effect.scoped),
);
