import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as Schema from "effect/Schema";

import { EngineScope } from "./EngineScope.ts";

// What a form keeps across a restart, in the account's own store.

export * as Kept from "./Kept.ts";

/**
 * Why the device couldn't keep the last thing typed in a form, as `RefusalText` names it: its
 * storage is full, say. The form still shows the text, and the next write that works clears this.
 */
export const unkept = Atom.make(Option.none<string>()).pipe(Atom.keepAlive);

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

  const store = Effect.map(KeyValueStore.KeyValueStore, (each) =>
    KeyValueStore.toSchemaStore(each, schema),
  );

  const stored = runtime
    .atom(
      Effect.flatMap(store, (each) => each.get(key)).pipe(
        // Kept by a build with another form of the value, which the form can't show.
        Effect.catchTags({ SchemaError: () => Effect.succeedNone }),
      ),
    )
    .pipe(Atom.setIdleTTL(0));

  // A database busy with a pull may take the write only once the form has gone.
  const write = runtime.fn<A>()((value, { registry }) =>
    Effect.flatMap(store, (each) => each.set(key, value)).pipe(
      Effect.tap(() => Effect.sync(() => registry.set(unkept, Option.none()))),
      Effect.tapError(() => Effect.sync(() => registry.set(unkept, Option.some("SqlError")))),
      EngineScope.run,
    ),
  );

  return Atom.writable(
    (get) => {
      get.mount(write);

      const found = AsyncResult.map(get(stored), (kept) => Option.getOrElse(kept, () => empty));

      // What the form wrote counts, however late the store answers.
      return Option.getOrElse(
        Option.filter(get.self<typeof found>(), AsyncResult.isSuccess),
        () => found,
      );
    },
    (context, value: A) => {
      context.set(write, value);
      context.setSelf(AsyncResult.success(value));
    },
  );
};
