import * as NodeV8 from "node:v8";
import * as NodeVM from "node:vm";

import { assert, it, vi } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";

import { EngineScope } from "./EngineScope.ts";
import { Kept } from "./Kept.ts";

/** The scope a real engine gives its account's writes. */
const engine = Layer.merge(Layer.effect(EngineScope.Service, Effect.scope), Reactivity.layer);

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

/** A memory store that asks `gate` before each write, and answers with its failure. */
const gated = (gate: (value: string) => Effect.Effect<void, KeyValueStore.KeyValueStoreError>) =>
  Layer.effect(
    KeyValueStore.KeyValueStore,
    Effect.map(KeyValueStore.KeyValueStore, (store) =>
      KeyValueStore.make({
        ...store,
        set: (key, value) => gate(String(value)).pipe(Effect.andThen(store.set(key, value))),
      }),
    ),
  ).pipe(Layer.provide(KeyValueStore.layerMemory));

const full = Effect.fail(
  new KeyValueStore.KeyValueStoreError({ message: "full", method: "set", key: "draft" }),
);

/** `Kept.atom`s on one store, a registry that reads them, and what the store holds. */
const drafts = Effect.fnUntraced(function* (
  store: Layer.Layer<KeyValueStore.KeyValueStore>,
  keys: ReadonlyArray<string>,
) {
  const registry = AtomRegistry.make();
  yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
  const runtime = store.pipe(Layer.merge(engine), Atom.runtime);
  const atoms = keys.map((key) => Kept.atom({ runtime, key, schema: Draft, empty: {} }));

  for (const each of atoms) {
    registry.mount(each);
    registry.mount(each.unkept);
    yield* AtomRegistry.getResult(registry, each);
  }

  const held = (key: string) =>
    AtomRegistry.getResult(
      registry,
      runtime.atom(Effect.flatMap(KeyValueStore.KeyValueStore, (each) => each.get(key))),
    );

  return { registry, atoms, held };
});

/** Collects all garbage now, as a phone does under a long pull. */
const collectGarbage = Effect.sync(() => {
  NodeV8.setFlagsFromString("--expose-gc");
  NodeVM.runInNewContext("gc")();
});

const waitFor = (check: () => void) => Effect.promise(() => vi.waitFor(check));

it.effect("says of the draft the device can't keep, and of no other, until it can again", () =>
  Effect.gen(function* () {
    let fails = true;

    const { registry, atoms } = yield* drafts(
      gated((value) => (fails && value.includes("lang") ? full : Effect.void)),
      ["long", "short"],
    );

    const [long, short] = atoms;

    if (long === undefined || short === undefined) return assert.fail("Two drafts");

    registry.set(long, { title: "lang" });
    yield* waitFor(() =>
      assert.deepStrictEqual(registry.get(long.unkept), Option.some("SqlError")),
    );
    registry.set(short, { title: "kurz" });
    yield* waitFor(() => assert.isFalse(AsyncResult.isWaiting(registry.get(short))));

    assert.deepStrictEqual(registry.get(short.unkept), Option.none());
    assert.deepStrictEqual(registry.get(long.unkept), Option.some("SqlError"));
    assert.deepStrictEqual(AsyncResult.getOrThrow(registry.get(long)), { title: "lang" });

    fails = false;
    registry.set(long, { title: "lang genug" });
    yield* waitFor(() => assert.deepStrictEqual(registry.get(long.unkept), Option.none()));
  }).pipe(Effect.scoped),
);

// The store answers the first write last, as one that takes several at once may.
it.effect.each([
  { what: "typed on", next: { title: "Zweiter" }, left: Option.some("Zweiter") },
  { what: "dropped", next: {}, left: Option.none() },
])("a slow first write never replaces the draft $what after it", ({ next, left }) =>
  Effect.gen(function* () {
    const reached = yield* Deferred.make<void>();
    const open = yield* Deferred.make<void>();

    const { registry, atoms, held } = yield* drafts(
      gated((value) =>
        value.includes("Erster")
          ? Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(open))
          : Effect.void,
      ),
      ["draft"],
    );

    const [draft] = atoms;

    if (draft === undefined) return assert.fail("A draft");

    registry.set(draft, { title: "Erster" });
    yield* Deferred.await(reached);
    registry.set(draft, next);
    yield* Deferred.succeed(open, undefined);

    for (let turn = 0; turn < 20; turn++) yield* Effect.yieldNow;

    const stored = Option.fromUndefinedOr(yield* held("draft"));

    assert.deepStrictEqual(
      Option.map(stored, (text) => text.includes("Zweiter")),
      Option.map(left, () => true),
    );
  }).pipe(Effect.scoped),
);

it.effect(
  "a write from outside the form lands without one, and fails when the device is full",
  () =>
    Effect.gen(function* () {
      const registry = AtomRegistry.make();
      yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
      const store = gated((value) => (value.includes("lang") ? full : Effect.void));
      const services = yield* Layer.build(Layer.merge(store, Reactivity.layer));
      const runtime = services.pipe(Layer.succeedContext, Layer.merge(engine), Atom.runtime);
      const draft = Kept.atom({ runtime, key: "draft", schema: Draft, empty: {} });

      const held = Effect.flatMap(KeyValueStore.KeyValueStore, (each) => each.get("draft")).pipe(
        Effect.map((text) => text?.includes("kurz")),
        Effect.provide(services),
      );

      const put = (value: typeof Draft.Type) =>
        draft.put(registry, value).pipe(Effect.provide(services));

      registry.mount(draft.unkept);
      yield* put({ title: "kurz" });
      assert.isTrue(yield* held);

      assert.strictEqual((yield* Effect.flip(put({ title: "lang" })))._tag, "KeyValueStoreError");
      assert.isTrue(yield* held);
      assert.deepStrictEqual(registry.get(draft.unkept), Option.some("SqlError"));

      yield* put({});
      assert.isUndefined(yield* held);
      assert.deepStrictEqual(registry.get(draft.unkept), Option.none());
    }).pipe(Effect.scoped),
);

// `Atom.family` holds its atoms weakly, and a long pull leaves the collector plenty of time.
it.effect("a form opened again while two writes wait has the later one", () =>
  Effect.gen(function* () {
    const reached = yield* Deferred.make<void>();
    const open = yield* Deferred.make<void>();
    const registry = AtomRegistry.make();
    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));

    const runtime = gated((value) =>
      value.includes("Erster")
        ? Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(open))
        : Effect.void,
    ).pipe(Layer.merge(engine), Atom.runtime);

    const draft = Atom.family((key: string) =>
      Kept.atom({ runtime, key, schema: Draft, empty: {} }),
    );

    yield* AtomRegistry.getResult(registry, runtime);
    registry.mount(runtime);
    const without = registry.getNodes().size;

    // In a function of its own, so nothing here holds the first sheet's atom afterwards.
    const typeAndClose = Effect.fnUntraced(function* (key: string) {
      const close = registry.mount(draft(key));

      yield* AtomRegistry.getResult(registry, draft(key));
      registry.set(draft(key), { title: "Erster" });
      yield* Deferred.await(reached);
      registry.set(draft(key), { title: "Zweiter" });
      close();
    });

    yield* typeAndClose("draft");
    yield* waitFor(() => assert.strictEqual(registry.getNodes().size, without));
    yield* collectGarbage;

    registry.mount(draft("draft"));
    yield* Effect.yieldNow;
    yield* Deferred.succeed(open, undefined);

    assert.deepStrictEqual(yield* AtomRegistry.getResult(registry, draft("draft")), {
      title: "Zweiter",
    });
  }).pipe(Effect.scoped),
);

const typedIn = { title: "Aufsatz" };

// Letting the atom go and letting its read go are two steps. A sheet opened between them reads anew.
it.effect("a form opened while its last read is on its way out has what was typed", () =>
  Effect.gen(function* () {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setImmediate", "Date"] });
    yield* Effect.addFinalizer(() => Effect.sync(() => vi.useRealTimers()));

    const registry = AtomRegistry.make({ defaultIdleTTL: 400 });
    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));

    const runtime = KeyValueStore.layerMemory.pipe(Layer.merge(engine), Atom.runtime);
    const draft = Kept.atom({ runtime, key: "draft", schema: Draft, empty: {} });
    const settle = Effect.promise(() => vi.advanceTimersByTimeAsync(20));

    registry.mount(runtime);
    const close = registry.mount(draft);
    yield* settle;
    registry.set(draft, typedIn);
    yield* settle;
    close();

    while (registry.getNodes().has(draft)) vi.advanceTimersToNextTimer();

    registry.mount(draft);
    yield* settle;

    assert.deepStrictEqual(AsyncResult.getOrThrow(registry.get(draft)), typedIn);
  }).pipe(Effect.scoped),
);

/** A memory store that holds `text` and answers no read before `open` completes. */
const holding = (text: string, open: Deferred.Deferred<void>) =>
  Layer.effect(
    KeyValueStore.KeyValueStore,
    Effect.gen(function* () {
      const store = yield* KeyValueStore.KeyValueStore;
      yield* store.set("draft", text);

      return KeyValueStore.make({
        ...store,
        get: (key) => Deferred.await(open).pipe(Effect.andThen(store.get(key))),
      });
    }),
  ).pipe(Layer.provide(KeyValueStore.layerMemory));

it.effect("a read that comes late doesn't bring back a draft dropped meanwhile", () =>
  Effect.gen(function* () {
    const registry = AtomRegistry.make();
    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));

    const open = yield* Deferred.make<void>();
    const runtime = holding('{"title":"Alt"}', open).pipe(Layer.merge(engine), Atom.runtime);
    const draft = Kept.atom({ runtime, key: "draft", schema: Draft, empty: {} });
    const seen: Array<unknown> = [];

    registry.mount(draft);
    registry.subscribe(draft, (now) => seen.push(AsyncResult.getOrElse(now, () => "reading")));
    registry.set(draft, {});
    yield* Deferred.succeed(open, undefined);
    yield* Effect.promise(() => vi.waitFor(() => assert.isAbove(seen.length, 0)));
    // A second draft on the same store is read only after the first.
    const second = Kept.atom({ runtime, key: "draft", schema: Draft, empty: {} });
    yield* AtomRegistry.getResult(registry, second);

    assert.deepStrictEqual(seen, [{}]);
  }).pipe(Effect.scoped),
);

// A build with another form of the draft kept it. The sheet would offer nothing but "Schließen".
it.effect("a draft this build can't read counts as none", () =>
  Effect.gen(function* () {
    const registry = AtomRegistry.make();
    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));

    const open = yield* Deferred.make<void>();
    yield* Deferred.succeed(open, undefined);

    const runtime = holding('{"title":7}', open).pipe(Layer.merge(engine), Atom.runtime);
    const draft = Kept.atom({ runtime, key: "draft", schema: Draft, empty: {} });

    registry.mount(draft);

    assert.deepStrictEqual(yield* AtomRegistry.getResult(registry, draft), {});
  }).pipe(Effect.scoped),
);
