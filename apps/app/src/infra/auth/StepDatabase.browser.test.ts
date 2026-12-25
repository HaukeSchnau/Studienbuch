import { assert, it } from "@effect/vitest";
import { Ports } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { Device } from "../device/Device.ts";
import { Names } from "../device/Names.ts";
import { Keychain } from "../keychain/Keychain.ts";
import { KeychainTesting } from "../keychain/KeychainTesting.ts";
import { StepDatabase } from "./StepDatabase.ts";

// The store phones use, on this browser's databases: the same calls to `infra/sqlite/database.ts`,
// whose expo-sqlite Node can't load.

const origin = new URL("https://one.example");

const lena = '{"email":"lena@example.org","reservation":{"token":"am-see"}}';
const tom = '{"email":"tom@example.org","reservation":{"token":"am-wald"}}';

/** The databases `device` holds. */
const databases = (device: string) =>
  Effect.promise(async () => {
    const root = await navigator.storage.getDirectory();
    const studienbuch = await root.getDirectoryHandle("studienbuch", { create: true });
    const own = await studienbuch.getDirectoryHandle(device, { create: true });
    const names: Array<string> = [];

    for await (const [name] of own.entries()) names.push(name);

    return names;
  });

/** A device named `name`: its keychain, and its store of waiting sign-ups as each start makes it. */
const phone = Effect.fnUntraced(function* (name: string) {
  const { keychain, refuse } = yield* KeychainTesting.make;
  const id = Names.device(origin, name);

  const layers = Layer.mergeAll(
    keychain,
    Device.layer({ name }),
    Layer.succeed(Ports.Server)({ origin }),
  );

  return {
    refuse,
    /** What a build before January 2027 kept the sign-up under. */
    earlier: `sign-up.${id}`,
    store: Effect.provide(StepDatabase.make("sign-up"), layers),
    entry: (entry: string) =>
      Keychain.Store.use((store) => store.get(entry)).pipe(Effect.provide(keychain)),
    keep: (entry: string, text: string) =>
      Keychain.Store.use((store) => store.set(entry, text)).pipe(Effect.provide(keychain)),
    databases: databases(name),
    key: `database.${name}.sign-up-${id}`,
  };
});

it.effect("a waiting sign-up survives a restart outside the keychain, and leaves nothing", () =>
  Effect.gen(function* () {
    const { store, databases, entry, earlier, key } = yield* phone("waits");

    const before = yield* Effect.flatMap(store, ({ get }) => get);
    const untouched = yield* databases;

    yield* Effect.flatMap(store, ({ set }) => set(lena));
    yield* Effect.flatMap(store, ({ set }) => set(tom));

    const afterRestart = yield* Effect.flatMap(store, ({ get }) => get);
    const inKeychain = [yield* entry(earlier), Option.isSome(yield* entry(key))];

    yield* Effect.flatMap(store, ({ remove }) => remove);

    assert.deepStrictEqual(
      { before, untouched, afterRestart, inKeychain },
      {
        before: Option.none(),
        untouched: [],
        afterRestart: Option.some(tom),
        inKeychain: [Option.none(), true],
      },
    );
    assert.deepStrictEqual(
      [yield* databases, yield* entry(key), yield* Effect.flatMap(store, ({ get }) => get)],
      [[], Option.none(), Option.none()],
    );
  }),
);

it.effect("a sign-up an earlier build kept in the keychain moves out at the first start", () =>
  Effect.gen(function* () {
    const { store, entry, earlier, keep, refuse } = yield* phone("updated");

    yield* keep(earlier, lena);

    // The keychain refuses the new database's key: the entry waits, and the code screen still opens.
    yield* refuse({ operation: "set", name: "database." });
    const refused = [yield* Effect.flatMap(store, ({ get }) => get), yield* entry(earlier)];

    yield* refuse();
    const moved = [yield* Effect.flatMap(store, ({ get }) => get), yield* entry(earlier)];
    const next = yield* Effect.flatMap(store, ({ get }) => get);

    assert.deepStrictEqual(
      { refused, moved, next },
      {
        refused: [Option.some(lena), Option.some(lena)],
        moved: [Option.some(lena), Option.none()],
        next: Option.some(lena),
      },
    );
  }),
);

it.effect("a sign-up started while the last one is cancelled is the one that stays", () =>
  Effect.gen(function* () {
    const { store } = yield* phone("hurried");
    const { get, set, remove } = yield* store;

    yield* set(lena);
    yield* Effect.all([remove, set(tom)], { concurrency: "unbounded" });

    assert.deepStrictEqual(yield* get, Option.some(tom));
  }),
);

it.effect("cancelling deletes an earlier build's entry even when the database can't go", () =>
  Effect.gen(function* () {
    const { store, entry, earlier, keep, refuse } = yield* phone("cancelled");

    yield* keep(earlier, lena);
    yield* refuse({ operation: "remove", name: "database." });
    yield* Effect.flatMap(store, ({ remove }) => Effect.ignore(remove));

    assert.deepStrictEqual(yield* entry(earlier), Option.none());
  }),
);

it.effect("a database left empty by a store that failed goes at the next start", () =>
  Effect.gen(function* () {
    const { store, entry, keep, databases, key } = yield* phone("empty");

    yield* keep(key, "ab".repeat(32));

    assert.deepStrictEqual(
      [yield* Effect.flatMap(store, ({ get }) => get), yield* databases, yield* entry(key)],
      [Option.none(), [], Option.none()],
    );
  }),
);
