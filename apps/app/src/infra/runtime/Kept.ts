import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as MutableRef from "effect/MutableRef";
import * as Option from "effect/Option";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { Drafts } from "./Drafts.ts";
import { EngineScope } from "./EngineScope.ts";

// What a form keeps across a restart, in the account's own store.

export * as Kept from "./Kept.ts";

/**
 * A value under `key`, `empty` until something is stored. Unlike `Atom.kvs`, its read goes with it:
 * there the read outlives the atom, and a form opened again in between took the old "nothing stored"
 * and wrote it over what was typed.
 */
export const atom = <A, I, E>(options: {
  readonly runtime: Atom.AtomRuntime<
    KeyValueStore.KeyValueStore | EngineScope.Service | Reactivity.Reactivity,
    E
  >;
  readonly key: string;
  readonly schema: Schema.Codec<A, I>;
  readonly empty: NoInfer<A>;
}) => {
  const { runtime, key, schema, empty } = options;
  // As `KeyValueStore.toSchemaStore` reads it.
  const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.toCodecJson(schema)));
  const lock = Semaphore.makeUnsafe(1);
  const latest = MutableRef.make(0);
  const holds = MutableRef.make(Option.none<boolean>());

  const unkept = Atom.make(Option.none<string>());

  /** Tells `Drafts.query` when the store starts to hold something entered here or no longer does. */
  const told = (now: boolean) =>
    Effect.suspend(() =>
      Option.contains(MutableRef.getAndSet(holds, Option.some(now)), now)
        ? Effect.void
        : Reactivity.invalidate([Drafts.changed]),
    );

  // One write after another, in the order they were asked for. One that a later write overtook
  // while it waited is left out, or an older text would come back.
  const keep = (registry: AtomRegistry.AtomRegistry, value: A) => {
    const turn = MutableRef.incrementAndGet(latest);

    return Effect.flatMap(KeyValueStore.KeyValueStore, (store) =>
      Equal.equals(value, empty)
        ? Effect.as(store.remove(key), false)
        : Effect.flatMap(encode(value), (stored) =>
            Effect.as(store.set(key, stored), Drafts.holds(stored)),
          ),
    ).pipe(
      Effect.tap(() => Effect.sync(() => registry.set(unkept, Option.none()))),
      Effect.tap(told),
      Effect.tapError(() => Effect.sync(() => registry.set(unkept, Option.some("SqlError")))),
      Effect.when(Effect.sync(() => turn === MutableRef.get(latest))),
      Semaphore.withPermit(lock),
      // `Atom.family` holds the atom weakly. A waiting write keeps it, or a form opened again would
      // get another atom, whose lock knows nothing of this write.
      Effect.ensuring(Effect.sync((): object => kept)),
      Effect.asVoid,
    );
  };

  const stored = runtime
    .atom(
      Effect.flatMap(KeyValueStore.KeyValueStore, (store) =>
        KeyValueStore.toSchemaStore(store, schema).get(key),
      ).pipe(
        // Kept by a build with another form of the value, which the form can't show.
        Effect.catchTags({ SchemaError: () => Effect.succeedNone }),
        // After the writes a form closed a moment ago still waits for.
        Semaphore.withPermit(lock),
      ),
    )
    .pipe(Atom.setIdleTTL(0));

  // A database busy with a pull may take the write only once the form has gone.
  const write = runtime.fn<A>()((value, { registry }) => EngineScope.run(keep(registry, value)));

  // What was last written counts, however late the store answers.
  const written = Atom.make(Option.none<A>());

  const kept = Atom.writable(
    (get) => {
      get.mount(write);

      return Option.match(get(written), {
        onNone: () => AsyncResult.map(get(stored), (held) => Option.getOrElse(held, () => empty)),
        onSome: (value) => AsyncResult.success(value),
      });
    },
    (context, value: A) => {
      context.set(write, value);
      context.set(written, Option.some(value));
    },
  );

  const put = (registry: AtomRegistry.AtomRegistry, value: A) =>
    Effect.suspend(() => {
      // Not through the form's own write, which would take a turn of its own.
      registry.set(written, Option.some(value));

      return keep(registry, value);
    });

  return Object.assign(kept, {
    /**
     * Why the device couldn't keep the last thing typed, as `RefusalText` names it: its storage is
     * full, say. The form still shows the text, and the next write that works clears this.
     */
    unkept,
    /**
     * Writes from outside the form: it shows `value` at once, and the store takes it also when the
     * form has gone.
     */
    put,
    /**
     * Empties the form, and the store with it, once a save or "Abbrechen" is done with the value. A
     * store that fails here leaves a stale draft rather than a save that looks refused.
     */
    drop: (registry: AtomRegistry.AtomRegistry) => Effect.ignore(put(registry, empty)),
  });
};
