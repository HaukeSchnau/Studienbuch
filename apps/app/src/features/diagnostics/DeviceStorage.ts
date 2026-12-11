import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { excludeDatabases } from "../../infra/device/files.ts";
import { VirtualDevice } from "../../infra/device/VirtualDevice.ts";
import { MemoryKeychain } from "../../infra/keychain/MemoryKeychain.ts";
import { clearedAfterInstall, layer as keychain } from "../../infra/keychain/platform.ts";
import { StoragePersistence } from "../../infra/offline/StoragePersistence.ts";
import { layer as open } from "../../infra/sqlite/database.ts";
import { AccountState } from "../account/AccountState.ts";

// The SQLite check: a database of this device's own counts the app's starts, so a number that
// keeps rising across restarts proves the data survives them. It holds nothing else, so signing
// out keeps it.

export * as DeviceStorage from "./DeviceStorage.ts";

export interface Report {
  readonly starts: number;
  readonly sqlite: string;
  /** SQLCipher's version and crypto provider. None on the web, whose Multiple Ciphers has neither. */
  readonly cipher: Option.Option<{ readonly version: string; readonly provider: string }>;
  /** Whether iOS keeps the databases out of its backups. None where the build's rules do it. */
  readonly excludedFromBackup: Option.Option<boolean>;
  /** Keychain entries of an earlier install that this start removed (iOS keeps them). */
  readonly clearedAfterInstall: number;
}

const one = <S extends Schema.Top>(schema: S) => Schema.decodeUnknownEffect(Schema.Tuple([schema]));

const Count = Schema.Struct({ count: Schema.Int });
const Version = Schema.Struct({ version: Schema.String });
const CipherVersion = Schema.Struct({ cipher_version: Schema.String });
const CipherProvider = Schema.Struct({ cipher_provider: Schema.String });

const recordStart = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`CREATE TABLE IF NOT EXISTS app_start (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    count INTEGER NOT NULL
  )`;

  const [{ count }] = yield* one(Count)(
    yield* sql`INSERT INTO app_start (id, count) VALUES (1, 1)
      ON CONFLICT (id) DO UPDATE SET count = count + 1
      RETURNING count`,
  );

  const [{ version }] = yield* one(Version)(yield* sql`SELECT sqlite_version() AS version`);

  // Plain SQLite knows neither pragma and returns no row.
  const cipherVersion = yield* sql`PRAGMA cipher_version`;

  const cipher =
    cipherVersion.length === 0
      ? Option.none()
      : Option.some({
          version: (yield* one(CipherVersion)(cipherVersion))[0].cipher_version,
          provider: (yield* one(CipherProvider)(yield* sql`PRAGMA cipher_provider`))[0]
            .cipher_provider,
        });

  return {
    starts: count,
    sqlite: version,
    cipher,
    excludedFromBackup: yield* excludeDatabases,
    clearedAfterInstall: yield* clearedAfterInstall,
  } satisfies Report;
}).pipe(Effect.catchTags({ SchemaError: Effect.die }));

// The database stays open for the app's lifetime, in memory where the device keeps nothing.
const startIn = Atom.family((memory: boolean) =>
  Atom.runtime(
    open({ device: VirtualDevice.current, name: "diagnostics", memory }).pipe(
      Layer.provide(memory ? MemoryKeychain.layer() : keychain),
    ),
  )
    .atom(recordStart)
    .pipe(Atom.keepAlive),
);

/**
 * This start, counted once when the account's tabs first show (`StorageCheck`). A public computer
 * counts in memory. A browser loads a database's worker from the server, which a tab without the
 * service worker's copy can't once the network is gone, so Diagnose must not be the first to open it.
 */
export const thisStart = Atom.make((get) =>
  AsyncResult.flatMap(get(AccountState.keepsNothing), (memory) => get(startIn(memory))),
);

/** `StoragePersistence.state` for this device, which asks the browser only where it keeps data. */
export const persistence = Atom.make((get) =>
  AsyncResult.flatMap(get(AccountState.keepsNothing), (memory) =>
    get(StoragePersistence.state(memory)),
  ),
);
