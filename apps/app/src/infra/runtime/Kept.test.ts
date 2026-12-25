import { assert, it, vi } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { EngineScope } from "./EngineScope.ts";
import { Kept } from "./Kept.ts";

/** The scope a real engine gives its account's writes. */
const engine = Layer.effect(EngineScope.Service, Effect.scope);

const Draft = Schema.Struct({ title: Schema.optionalKey(Schema.String) });

// The app's registry lets an atom go 400 ms after its last reader, and what that atom read another
// 400 ms later. A sheet closed by mistake is often opened again in between.
it.effect.each([0, 300, 500, 700, 900, 1500])(
  "a form opened again after %i ms has what was typed in it",
  (gap) =>
    Effect.gen(function* () {
      vi.useFakeTimers();
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.useRealTimers()));

      const registry = AtomRegistry.make({ defaultIdleTTL: 400 });
      yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));

      const runtime = Atom.runtime(Layer.merge(KeyValueStore.layerMemory, engine));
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

/** A store that takes no write before `open` completes, as a database busy with a pull. */
const busy = (open: Deferred.Deferred<void>) =>
  Layer.effect(
    KeyValueStore.KeyValueStore,
    Effect.map(KeyValueStore.KeyValueStore, (store) =>
      KeyValueStore.make({
        ...store,
        set: (key, value) => Deferred.await(open).pipe(Effect.andThen(store.set(key, value))),
      }),
    ),
  ).pipe(Layer.provide(KeyValueStore.layerMemory));

it.effect("a write the database is slow to take outlives the form", () =>
  Effect.gen(function* () {
    vi.useFakeTimers();
    yield* Effect.addFinalizer(() => Effect.sync(() => vi.useRealTimers()));

    const registry = AtomRegistry.make({ defaultIdleTTL: 400 });
    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));

    const open = yield* Deferred.make<void>();
    const runtime = busy(open).pipe(Layer.merge(engine), Atom.runtime);
    const draft = Kept.atom({ runtime, key: "draft", schema: Draft, empty: {} });
    const pass = (ms: number) => Effect.promise(() => vi.advanceTimersByTimeAsync(ms));

    registry.mount(runtime);
    const close = registry.mount(draft);
    yield* pass(20);
    registry.set(draft, { title: "Aufsatz" });
    yield* pass(20);
    close();
    // The form and its atom are gone by the time the database takes the write.
    yield* pass(3_000);
    yield* Deferred.succeed(open, undefined);
    yield* pass(20);

    registry.mount(draft);
    yield* pass(20);

    assert.deepStrictEqual(AsyncResult.getOrThrow(registry.get(draft)), { title: "Aufsatz" });
  }).pipe(Effect.scoped),
);

it.effect("says when the device can't keep what was typed, until it can again", () =>
  Effect.gen(function* () {
    const registry = AtomRegistry.make();
    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));

    let full = true;

    const store = Layer.effect(
      KeyValueStore.KeyValueStore,
      Effect.map(KeyValueStore.KeyValueStore, (each) =>
        KeyValueStore.make({
          ...each,
          set: (key, value) =>
            full
              ? Effect.fail(
                  new KeyValueStore.KeyValueStoreError({ message: "full", method: "set", key }),
                )
              : each.set(key, value),
        }),
      ),
    ).pipe(Layer.provide(KeyValueStore.layerMemory));

    const runtime = store.pipe(Layer.merge(engine), Atom.runtime);
    const draft = Kept.atom({ runtime, key: "draft", schema: Draft, empty: {} });
    const title = { title: "Aufsatz" };

    const reasons = (kept: Option.Option<string>) =>
      AtomRegistry.toStream(registry, Kept.unkept).pipe(
        Stream.filter((now) => Option.isSome(now) === Option.isSome(kept)),
        Stream.runHead,
      );

    registry.mount(draft);
    yield* AtomRegistry.getResult(registry, draft);
    registry.set(draft, title);

    assert.deepStrictEqual(yield* reasons(Option.some("")), Option.some(Option.some("SqlError")));
    assert.deepStrictEqual(AsyncResult.getOrThrow(registry.get(draft)), title);

    full = false;
    registry.set(draft, { title: "Aufsatz 2" });
    yield* reasons(Option.none());
  }).pipe(Effect.scoped),
);
