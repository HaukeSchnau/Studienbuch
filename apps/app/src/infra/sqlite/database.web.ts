import * as SqliteClient from "@effect/sql-sqlite-wasm/SqliteClient";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";

import { TabOwner } from "../device/TabOwner.ts";
import { Keychain } from "../keychain/Keychain.ts";
import { Databases } from "./Databases.ts";

// A browser: Effect's wasm client with our worker, each database in its own OPFS directory under
// `studienbuch/<device>/` (ADR 0013), encrypted like the phones' with a key from the keychain. A
// public computer keeps an account's rows in memory only (encryption.md, local storage), as does a
// private window, which has no OPFS.

const root = "studienbuch";

const closed = (worker: Worker) =>
  Effect.callback<void>((resume) => {
    const onMessage = ({ data }: MessageEvent<unknown>) => {
      if (Array.isArray(data) && data[0] === "closed") resume(Effect.void);
    };

    worker.addEventListener("message", onMessage);

    return Effect.sync(() => worker.removeEventListener("message", onMessage));
  });

let offered: Promise<boolean> | undefined;

// Safari's private windows refuse `getDirectory` with an UnknownError, and a page outside a secure
// context has no `navigator.storage` at all. One answer per page.
const offersOpfs = async () => {
  try {
    await navigator.storage.getDirectory();

    return true;
  } catch {
    return false;
  }
};

export const keepsDatabases: Databases.Keeps = Effect.promise(() => (offered ??= offersOpfs()));

const directory = (location: Databases.Location) => `${root}/${location.device}/${location.name}`;

// Every virtual device of the browser shares the keychain, and a fixed name such as `diagnostics`
// recurs on each, so a key's name carries its device.
const keyName = (location: Databases.Location) => `${location.device}.${location.name}`;

/** What the page tells a kept database's worker besides Effect's protocol (opfs.worker.ts). */
type Message = readonly ["key", hex: string, fresh: boolean] | readonly ["stored"];

const post = (worker: Worker, message: Message) =>
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a worker takes no target origin
  Effect.sync(() => worker.postMessage(message));

const start = (
  name: string,
  started: (worker: Worker) => Effect.Effect<void> = () => Effect.void,
) =>
  SqliteClient.layer({
    worker: Effect.acquireRelease(
      Effect.sync(() => new Worker(new URL("./opfs.worker", window.location.href), { name })).pipe(
        Effect.tap(started),
      ),
      // Effect's client has asked the worker to close. Once it closed its OPFS handles, the
      // database's directory can be deleted (opfs.worker.ts).
      (worker) =>
        closed(worker).pipe(
          Effect.timeout(Duration.seconds(2)),
          Effect.ignore,
          Effect.andThen(Effect.sync(() => worker.terminate())),
        ),
    ),
  });

export const layer: Databases.Open = (location) =>
  Layer.unwrap(
    Effect.gen(function* () {
      // Before the worker starts: one on a directory another tab holds waits forever (ADR 0014).
      yield* TabOwner.own(location.device);

      if (location.memory || !(yield* keepsDatabases)) return start(":memory:");

      const stored = yield* Keychain.storedDatabaseKey(keyName(location));
      const key = Option.getOrElse(stored, Keychain.newDatabaseKey);

      // Effect's client starts another worker when one fails. Only those before a new key is
      // stored start the database afresh.
      const fresh = yield* Ref.make(Option.isNone(stored));
      const current = yield* Ref.make(Option.none<Worker>());

      const client = start(directory(location), (worker) =>
        Effect.gen(function* () {
          yield* Ref.set(current, Option.some(worker));

          // The worker opens a kept database once this, its first message, arrives.
          yield* post(worker, ["key", key, yield* Ref.get(fresh)]);
        }),
      );

      if (Option.isSome(stored)) return client;

      // A new key is stored once a database answers under it, and only then may the worker delete
      // the plaintext copy, so a start cut short before starts afresh again (opfs.worker.ts).
      return client.pipe(
        Layer.tap((context) =>
          Effect.gen(function* () {
            yield* Context.get(context, SqlClient.SqlClient)`select 1`;
            yield* Keychain.storeDatabaseKey(keyName(location), key);
            yield* Ref.set(fresh, false);

            const worker = yield* Ref.get(current);

            if (Option.isSome(worker)) yield* post(worker.value, ["stored"]);
          }),
        ),
      );
    }),
  );

export const holds: Databases.Holds = (location) =>
  Effect.map(Keychain.storedDatabaseKey(keyName(location)), Option.isSome);

const notFound = (cause: unknown) =>
  cause instanceof DOMException && cause.name === "NotFoundError";

const removeM0 = Effect.tryPromise(async () => {
  const opfs = await navigator.storage.getDirectory();

  for await (const [name, handle] of opfs.entries()) {
    if (handle.kind === "directory" && name.startsWith("device-")) {
      await opfs.removeEntry(name, { recursive: true });
    }
  }
}).pipe(Effect.catchCause((cause) => Effect.logWarning("M0's databases stay for now", cause)));

// Without OPFS nothing was ever stored, so there is nothing to delete.
export const removeLeftovers: Databases.RemoveLeftovers = Effect.flatMap(keepsDatabases, (kept) =>
  kept ? removeM0 : Effect.void,
);

const removeDirectory = (location: Databases.Location) =>
  Effect.tryPromise({
    try: async () => {
      const opfs = await navigator.storage.getDirectory();
      const studienbuch = await opfs.getDirectoryHandle(root);
      const device = await studienbuch.getDirectoryHandle(location.device);

      await device.removeEntry(location.name, { recursive: true });
    },
    catch: (cause) => Databases.RemoveFailed.make({ cause }),
  }).pipe(
    Effect.catchIf(
      (error) => notFound(error.cause),
      () => Effect.void,
    ),
  );

export const remove: Databases.Remove = (location) =>
  location.memory
    ? Effect.void
    : Effect.flatMap(keepsDatabases, (kept) =>
        kept
          ? Effect.andThen(removeDirectory(location), Keychain.forgetDatabaseKey(keyName(location)))
          : Effect.void,
      );
