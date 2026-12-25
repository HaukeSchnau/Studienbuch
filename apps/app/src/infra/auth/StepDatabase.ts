import { Ports } from "@stu/sync/client";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import { Device } from "../device/Device.ts";
import { Names } from "../device/Names.ts";
import { Keychain } from "../keychain/Keychain.ts";
import { holds, layer as open, remove as removeDatabase } from "../sqlite/database.ts";
import { PendingSignUp } from "./PendingSignUp.ts";

// A phone's store for a step that waits for a mailed code: a database that belongs to no account and
// holds one text, with the student's address in it. iOS deletes a database with the app, but keeps
// a keychain entry until the next install. Only the database's random key is in the keychain.

export * as StepDatabase from "./StepDatabase.ts";

const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ text: Schema.String })));

/** The store of `step` on this device and server. It has a database only while something waits. */
export const make = Effect.fn("StepDatabase.make")(function* (step: string) {
  const keychain = yield* Keychain.Store;
  const device = yield* Device.Service;
  const server = yield* Ports.Server;
  const id = Names.device(server.origin, device.name);
  const location = { device: device.name, name: `${step}-${id}`, memory: false };

  // Builds before January 2027 kept the text itself here. Remove this, and what `get`, `set` and
  // `remove` do with it, once every device has started a newer one.
  const earlier = `${step}.${id}`;

  // `sql` on the open database, its table made.
  const waiting = Effect.tap(
    SqlClient.SqlClient,
    (sql) => sql`CREATE TABLE IF NOT EXISTS waiting (text TEXT NOT NULL)`,
  );

  const read = Effect.gen(function* () {
    const sql = yield* waiting;
    const rows = yield* decodeRows(yield* sql`SELECT text FROM waiting`);

    return Option.map(Arr.head(rows), ({ text }) => text);
  }).pipe(Effect.provide(open(location)));

  const write = Effect.fn("StepDatabase.write")(
    function* (text: string) {
      const sql = yield* waiting;

      yield* sql`INSERT INTO waiting ${sql.insert({ text })}`;
    },
    Effect.provide(open(location)),
  );

  // Each text gets a new database under a new key, so nothing of the last one stays in its pages.
  const set = Effect.fn("StepDatabase.set")(function* (text: string) {
    yield* removeDatabase(location);
    yield* write(text);
    yield* keychain.remove(earlier);
  });

  const get = Effect.gen(function* () {
    const left = yield* keychain.get(earlier);

    if (Option.isSome(left)) {
      // A move that fails leaves the entry to the next start, and this one still comes back to it.
      yield* Effect.ignore(set(left.value));

      return left;
    }

    if (!(yield* holds(location))) return Option.none<string>();

    const text = yield* read;

    // A `set` that failed halfway left it empty.
    if (Option.isNone(text)) yield* removeDatabase(location);

    return text;
  });

  // The entry first, so a database that can't be deleted now doesn't keep the address there.
  const remove = Effect.andThen(keychain.remove(earlier), removeDatabase(location));

  // One call at a time: a cancelled sign-up may still be going when the next one is kept, and an
  // open database can't be deleted.
  const turns = yield* Semaphore.make(1);

  const answered = <A, E>(call: Effect.Effect<A, E, Keychain.Store>) =>
    call.pipe(
      Semaphore.withPermit(turns),
      Effect.provideService(Keychain.Store, keychain),
      Effect.mapError((cause) => PendingSignUp.Unavailable.make({ cause })),
    );

  return PendingSignUp.Store.of({
    get: answered(get),
    set: (text) => answered(set(text)),
    remove: answered(remove),
  });
});
