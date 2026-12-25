import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SQLite from "expo-sqlite";

import { excludeDatabases } from "../device/files.ts";
import { Keychain } from "../keychain/Keychain.ts";
import { Databases } from "./Databases.ts";
import { ExpoSqliteClient } from "./ExpoSqliteClient.ts";

// iOS and Android: SQLCipher through expo-sqlite, each database with its own random key in the
// keychain (ADR 0013). iOS backs up the database directory to iCloud, and the key stays behind.
// `database.web.ts` is the browser's.

const file = (location: Databases.Location) => `${location.name}.db`;

export const keepsDatabases: Databases.Keeps = Effect.succeed(true);

export const layer: Databases.Open = (location) =>
  Layer.unwrap(
    Effect.gen(function* () {
      if (location.memory) {
        return ExpoSqliteClient.layer({
          filename: ":memory:",
          encryptionKey: Hex.encode(globalThis.crypto.getRandomValues(new Uint8Array(32))),
        });
      }

      yield* excludeDatabases;

      return ExpoSqliteClient.layer({
        filename: file(location),
        encryptionKey: yield* Keychain.databaseKey(location.name),
      });
    }),
  );

export const holds: Databases.Holds = (location) =>
  Effect.map(Keychain.storedDatabaseKey(location.name), Option.isSome);

// expo-sqlite reports a missing file with the same code as an open one, so only its message tells
// them apart: "Database … not found" on both platforms.
const notFound = (cause: unknown) => cause instanceof Error && /not found/u.test(cause.message);

export const remove: Databases.Remove = (location) =>
  location.memory
    ? Effect.void
    : Effect.tryPromise({
        try: () => SQLite.deleteDatabaseAsync(file(location)),
        catch: (cause) => Databases.RemoveFailed.make({ cause }),
      }).pipe(
        Effect.catchIf(
          (error) => notFound(error.cause),
          () => Effect.void,
        ),
        Effect.andThen(Keychain.forgetDatabaseKey(location.name)),
      );

// M0 kept one database, `studienbuch.db`, under the key `database-key`. The key goes only when the
// file was still there, so a start without M0's leftovers touches no keychain entry.
export const removeLeftovers: Databases.RemoveLeftovers = Effect.gen(function* () {
  const store = yield* Keychain.Store;

  const existed = yield* Effect.tryPromise({
    try: () => SQLite.deleteDatabaseAsync("studienbuch.db"),
    catch: (cause) => Databases.RemoveFailed.make({ cause }),
  }).pipe(
    Effect.as(true),
    Effect.catchIf(
      (error) => notFound(error.cause),
      () => Effect.succeed(false),
    ),
  );

  if (existed) yield* store.remove("database-key");
}).pipe(Effect.catchCause((cause) => Effect.logWarning("M0's database stays for now", cause)));
