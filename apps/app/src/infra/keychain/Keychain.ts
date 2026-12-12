import { AccountKey } from "@stu/e2ee";
import { Ports } from "@stu/sync/client";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Hex from "effect/encoding/Hex";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { Device } from "../device/Device.ts";
import { Names } from "../device/Names.ts";

/**
 * Secrets that never leave this device, as text under a name: the iOS keychain and Android's
 * Keystore-backed storage, IndexedDB under a non-extractable key in a browser, or memory on a
 * public computer. Names use letters, digits, `.`, `-` and `_`, which every store accepts.
 */
export class Store extends Context.Service<
  Store,
  {
    readonly get: (name: string) => Effect.Effect<Option.Option<string>, Unavailable>;
    readonly set: (name: string, value: string) => Effect.Effect<void, Unavailable>;
    /** Removing a name that holds nothing succeeds. */
    readonly remove: (name: string) => Effect.Effect<void, Unavailable>;
  }
>()("@stu/app/infra/keychain/Keychain/Store") {}

export class Unavailable extends Schema.TaggedError<
  Unavailable,
  { readonly brand: unique symbol }
>()("Keychain.Unavailable", {
  operation: Schema.Literals(["get", "set", "remove"]),
  cause: Schema.Defect(),
}) {}

/** 32 random bytes as hex, the raw key SQLCipher takes as `x'…'`. */
const DatabaseKey = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u));

const decodeDatabaseKey = Schema.decodeEffect(DatabaseKey);

const databaseKeyName = (database: string) => `database.${database}`;

/** A new random database key. */
export const newDatabaseKey = () =>
  Hex.encode(globalThis.crypto.getRandomValues(new Uint8Array(32)));

/**
 * The stored key of one database. A stored key that no longer parses is a defect: replacing it
 * would lock the database for good.
 */
export const storedDatabaseKey = Effect.fn("Keychain.storedDatabaseKey")(function* (
  database: string,
) {
  const store = yield* Store;
  const stored = yield* store.get(databaseKeyName(database));

  if (Option.isNone(stored)) return Option.none<string>();

  return Option.some(yield* decodeDatabaseKey(stored.value).pipe(Effect.orDie));
});

export const storeDatabaseKey = Effect.fn("Keychain.storeDatabaseKey")(function* (
  database: string,
  key: string,
) {
  const store = yield* Store;

  yield* store.set(databaseKeyName(database), key);
});

/** The key of one database, created and stored when it opens the first time. */
export const databaseKey = Effect.fn("Keychain.databaseKey")(function* (database: string) {
  const stored = yield* storedDatabaseKey(database);

  if (Option.isSome(stored)) return stored.value;

  const key = newDatabaseKey();
  yield* storeDatabaseKey(database, key);

  return key;
});

/** Forgets a deleted database's key. */
export const forgetDatabaseKey = Effect.fn("Keychain.forgetDatabaseKey")(function* (
  database: string,
) {
  const store = yield* Store;

  yield* store.remove(databaseKeyName(database));
});

const decodeSecret = Schema.decodeEffect(Schema.Uint8ArrayFromBase64);

const secretEntry = (namespace: string, secret: Ports.SecretName) =>
  `secret.${namespace}.${secret}`;

/**
 * The engine's `DeviceSecrets` on this store, in a namespace of their own (`Names.secrets`), so
 * every account on every server and device keeps its secrets apart.
 */
export const secrets = (namespace: string) =>
  Layer.effect(Ports.DeviceSecrets)(
    Effect.gen(function* () {
      const store = yield* Store;
      const entry = (secret: Ports.SecretName) => secretEntry(namespace, secret);

      const unavailable = (secret: Ports.SecretName) => () =>
        Ports.SecretsUnavailable.make({ secret });

      return {
        get: (secret) =>
          store.get(entry(secret)).pipe(
            Effect.mapError(unavailable(secret)),
            Effect.flatMap(
              Option.match({
                onNone: () => Effect.succeedNone,
                // Only `set` writes here, so a value that isn't base64 is a defect.
                onSome: (text) => Effect.asSome(decodeSecret(text).pipe(Effect.orDie)),
              }),
            ),
          ),
        set: (secret, value) =>
          store.set(entry(secret), Base64.encode(value)).pipe(Effect.mapError(unavailable(secret))),
        remove: (secret) => store.remove(entry(secret)).pipe(Effect.mapError(unavailable(secret))),
      };
    }),
  );

/**
 * An account's secrets on this device and server, where its engine keeps them. A sign-up writes a
 * new account's Notfallkarte here before the device keeps the session.
 */
export const accountSecrets = (accountId: string) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const device = yield* Device.Service;
      const server = yield* Ports.Server;

      return secrets(Names.secrets(server.origin, device.name, accountId));
    }),
  );

const StoredPin = Schema.fromJsonString(Schema.toCodecJson(AccountKey.Pin));

const decodePin = Schema.decodeEffect(StoredPin);
const encodePin = Schema.encodeEffect(StoredPin);

/**
 * The engine's `Ports.KeyPin` on this store, under `name`. Sign-out and a removal the server
 * reports keep it, so the device never trades its key for an older generation or a fork (ADR 0026);
 * only "Neu verbinden" removes it. A public computer's store is memory, which closing the account
 * forgets.
 */
export const keyPin = (name: string) =>
  Layer.effect(Ports.KeyPin)(
    Effect.gen(function* () {
      const store = yield* Store;
      const entry = `pin.${name}`;
      const unavailable = () => Ports.SecretsUnavailable.make({ secret: "key-pin" });

      return {
        get: store.get(entry).pipe(
          Effect.mapError(unavailable),
          Effect.flatMap(
            Option.match({
              onNone: () => Effect.succeedNone,
              // Only `set` writes here, so a value that doesn't parse is a defect.
              onSome: (text) => Effect.asSome(decodePin(text).pipe(Effect.orDie)),
            }),
          ),
        ),
        set: (pin) =>
          encodePin(pin).pipe(
            Effect.orDie,
            Effect.flatMap((text) => store.set(entry, text)),
            Effect.mapError(unavailable),
          ),
        remove: store.remove(entry).pipe(Effect.mapError(unavailable)),
      };
    }),
  );

/** An account's key pin on this device and server (`Names.pin`). */
export const accountKeyPin = (accountId: string) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const device = yield* Device.Service;
      const server = yield* Ports.Server;

      return keyPin(Names.pin(server.origin, device.name, accountId));
    }),
  );

/** Removes every secret in a namespace, as sign-out does for its account's. */
export const forgetSecrets = Effect.fn("Keychain.forgetSecrets")(function* (namespace: string) {
  const store = yield* Store;

  yield* Effect.forEach(
    Ports.SecretName.literals,
    (secret) => store.remove(secretEntry(namespace, secret)),
    { concurrency: 1, discard: true },
  );
});

export * as Keychain from "./Keychain.ts";
