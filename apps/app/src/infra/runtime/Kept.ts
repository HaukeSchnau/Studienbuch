import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as MutableRef from "effect/MutableRef";
import * as Option from "effect/Option";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { EngineScope } from "./EngineScope.ts";

// What a form keeps across a restart, in the account's own store.

export * as Kept from "./Kept.ts";

/**
 * A value under `key`, `empty` until something is stored. Unlike `Atom.kvs`, its read goes with it:
 * there the read outlives the atom, and a form opened again in between took the old "nothing stored"
 * and wrote it over what was typed.
 */
export const atom = <A, I, E>(options: {
  readonly runtime: Atom.AtomRuntime<KeyValueStore.KeyValueStore | EngineScope.Service, E>;
  readonly key: string;
  readonly schema: Schema.Codec<A, I>;
  readonly empty: NoInfer<A>;
}) => {
  const { runtime, key, schema, empty } = options;
  const lock = Semaphore.makeUnsafe(1);
  const latest = MutableRef.make(0);

  // One write after another, in the order they were asked for. One that a later write overtook
  // while it waited is left out, or an older text would come back.
  const keep = (value: A) => {
    const turn = MutableRef.incrementAndGet(latest);

    return Effect.flatMap(KeyValueStore.KeyValueStore, (store) =>
      Equal.equals(value, empty)
        ? store.remove(key)
        : KeyValueStore.toSchemaStore(store, schema).set(key, value),
    ).pipe(
      Effect.when(Effect.sync(() => turn === MutableRef.get(latest))),
      Semaphore.withPermit(lock),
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
      ),
    )
    .pipe(Atom.setIdleTTL(0));

  // A database busy with a pull may take the write only once the form has gone.
  const write = runtime.fn<A>()((value) => EngineScope.run(keep(value)));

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

  return Object.assign(kept, {
    /**
     * Why the device couldn't keep the last thing typed, as `RefusalText` names it: its storage is
     * full, say. The form still shows the text, and the next write that works clears this.
     */
    unkept: Atom.make((get) =>
      AsyncResult.isFailure(get(write)) ? Option.some("SqlError") : Option.none<string>(),
    ),
    /**
     * Writes from outside the form, such as a save that empties it: the form shows `value` at once,
     * and the store takes it also when the form has gone.
     */
    put: (registry: AtomRegistry.AtomRegistry, value: A) =>
      Effect.suspend(() => {
        // Not through the form's own write, which would take a turn of its own.
        registry.set(written, Option.some(value));

        return keep(value);
      }),
  });
};
