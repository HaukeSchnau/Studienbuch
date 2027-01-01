/**
 * One simulated world: the server engine on the given Postgres, and devices running the client
 * engine on in-memory SQLite, connected through the simulated network behind each device's faults.
 * A device's database and secrets outlive its engine, so a crash interrupts the engine and its
 * calls wherever they are, and a restart resumes on the same database.
 */
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { AccountKey, type CryptoSuite, SealedBlob, SpaceKey } from "@stu/e2ee";
import { NobleCrypto } from "@stu/e2ee/testing";
import { eq } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Random from "effect/Random";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import type * as RpcMessage from "effect/rpc/RpcMessage";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { BlobCache } from "../client/BlobCache.ts";
import { DeviceDatabase } from "../client/DeviceDatabase.ts";
import { Devices } from "../client/fixture/Devices.ts";
import { Keyring } from "../client/Keyring.ts";
import { Ports as ClientPorts } from "../client/Ports.ts";
import { Rejoin } from "../client/Rejoin.ts";
import { SyncClient } from "../client/SyncClient.ts";
import { Faults } from "../lab/Faults.ts";
import { Protocol } from "../protocol/Protocol.ts";
import { Blobs } from "../server/Blobs.ts";
import type { Connections } from "../server/Connections.ts";
import { Fixture } from "../testing/Fixture.ts";
import { MemoryBucket } from "../testing/MemoryBucket.ts";
import { Listener } from "../server/Listener.ts";
import { Ports } from "../server/Ports.ts";
import { Pokes } from "../server/Pokes.ts";
import { Rekey } from "../server/Rekey.ts";
import { ServerDatabase } from "../testing/ServerDatabase.ts";
import { Spaces } from "../server/Spaces.ts";
import { SyncEpoch } from "../server/SyncEpoch.ts";
import { SyncServer } from "../server/SyncServer.ts";
import { SyncWriter } from "../server/SyncWriter.ts";
import { CanonicalJson } from "../transaction/CanonicalJson.ts";
import { DeviceSqlite } from "./DeviceSqlite.ts";
import PlannerMigrations from "./migrations/migrations.js";
import { Model } from "./Model.ts";
import { Network } from "./Network.ts";
import { Planner } from "./Planner.ts";
import { PlannerDevice } from "./PlannerDevice.ts";
import { Recorder } from "./Recorder.ts";
import { Sessions } from "./Sessions.ts";
import { Ids } from "../protocol/Ids.ts";

export * as World from "./World.ts";

export const school = "school-1";

/** The courses the school offers at the start, and one it never offers. */
export const offered = ["course-ma", "course-de", "course-bio"] as const;

export const unknownCourse = "course-gone";

/** Lena reads and writes her notebook on devices `a` and `b`, Tom his on `c`. */
export const accounts = { lena: "notebook-lena", tom: "notebook-tom" } as const;

export type Account = keyof typeof accounts;

export const accountIds = ["lena", "tom"] as const satisfies ReadonlyArray<Account>;

export const deviceIds = ["a", "b", "c"] as const;

export type DeviceId = (typeof deviceIds)[number];

export const devices: Readonly<Record<DeviceId, Account>> = { a: "lena", b: "lena", c: "tom" };

export interface Device {
  readonly id: DeviceId;
  readonly account: Account;
  readonly notebook: string;
  readonly faults: Faults.Faults;
  /** The faults that fired since the last call, oldest first. */
  readonly fired: Effect.Effect<ReadonlyArray<Faults.Event>>;
  /** Every line the engine logged so far. Its spans stay unrecorded, as the app records none. */
  readonly lines: () => ReadonlyArray<string>;
  /** How many commands the device refused because it had lost their photo. */
  readonly blobsLost: () => number;
  /** Runs an effect on the device's database, outside the engine: no stop counts or stops it. */
  readonly sql: <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient>) => Effect.Effect<A, E>;
  /** The ids of the notes the device shows, in id order. */
  readonly notes: Effect.Effect<ReadonlyArray<string>, never, SqlClient.SqlClient>;
  /**
   * Runs an effect with the device's engine, as part of the engine: a crash interrupts it, as a
   * crash ends what the app was doing.
   */
  readonly engine: <A, E>(
    effect: Effect.Effect<A, E, SyncClient.Service>,
  ) => Effect.Effect<Exit.Exit<A, E>>;
  /** Whether the engine is online, has nothing to push, pull or wait for, and holds every photo. */
  readonly idle: Effect.Effect<boolean>;
  /** Whether a round is pushing or pulling. */
  readonly syncing: Effect.Effect<boolean>;
  /** Whether the engine is connected to the server. */
  readonly online: Effect.Effect<boolean>;
  /** The app goes to the background and comes back at once, which runs a round. */
  readonly resume: Effect.Effect<void>;
  /**
   * Stops the engine before the `at`th SQL statement from now, or the first whose SQL `at` matches,
   * which then waits for a crash to end it. The result completes there.
   */
  readonly stopBefore: (at: number | RegExp) => Effect.Effect<Deferred.Deferred<Stopped>>;
  /** How many statements ran since the last `stopBefore`. */
  readonly statements: Effect.Effect<number>;
  /**
   * Interrupts the engine wherever it is and starts a new one on the same database. Its
   * connections drop without a close frame, as a dead process's do, so the server sees 1006.
   */
  readonly crash: Effect.Effect<void>;
  /** Copies the device's database, as a phone's backup does. */
  readonly backup: Effect.Effect<void>;
  /**
   * Crashes, puts a backup's database back and starts again: the last one, or `earlier` ones
   * before it. `false` without such a backup.
   */
  readonly restore: (earlier: number) => Effect.Effect<boolean>;
  /**
   * Crashes and starts again without the account's root key, as after a start with the keychain
   * locked. The space keys it opened stay in its database.
   */
  readonly lock: Effect.Effect<void>;
  /**
   * Hands the engine the account's newest keys, as a passkey or the Notfallkarte would, and once it
   * installed them, the renewals the server kept, which come with the device's own seal.
   */
  readonly unlock: Effect.Effect<Exit.Exit<void, { readonly _tag: string }>>;
  /**
   * "Neu verbinden": stops the engine, takes the account's chain at its newest keys as the
   * Notfallkarte or a passkey brings them (`Rejoin.swap`), keeps their root key and forgets the
   * pin, as the app does, then starts again and unlocks, which pins the server's chain.
   */
  readonly rejoin: Effect.Effect<Exit.Exit<void, { readonly _tag: string }>>;
  /** Whether the device rejoined the server's chain and waits for the student's review. */
  readonly rejoined: Effect.Effect<boolean>;
  /** The record the device's keychain pins, which a wipe and a restored backup keep. */
  readonly pin: Effect.Effect<Option.Option<AccountKey.Pin>>;
  /** Whether the device holds the account's root key. */
  readonly unlocked: Effect.Effect<boolean>;
  /**
   * Whether the device holds `keys` as installed: their root key, and their generation in its
   * database, as `SyncClient.unlock` tells an install that happened. Two renewals of one generation
   * make two keys, and a restored backup takes the database's generation back but not the keychain.
   */
  readonly holds: (keys: AccountKey.Keys) => Effect.Effect<boolean>;
}

/** An account's newest keys, and its key records from the first, as the server lists them. */
export interface Holding {
  readonly keys: AccountKey.Keys;
  readonly chain: ReadonlyArray<AccountKey.Record>;
}

/** What a renewal changed, as the server keeps it beside the record it made (M5.35). */
const Operation = Schema.Struct({
  record: AccountKey.Record,
  boxes: Schema.Array(SpaceKey.KeyBox),
  basis: Schema.Array(
    Schema.Struct({ space: Schema.String, epoch: Schema.Int, signature: Schema.String }),
  ),
});

/** A renewal as the server answers it to the account's devices, with its receipt. */
const Kept = Schema.Struct({ ...Operation.fields, receipt: Schema.String });

const encodeOperation = Schema.encodeEffect(Schema.toCodecJson(Operation));
const encodeKept = Schema.encodeEffect(Schema.toCodecJson(Kept));
const decodeKept = Schema.decodeUnknownEffect(Schema.toCodecJson(Kept));

/**
 * The server's key for receipts, which lives outside its database, as `AUTH_SECRET` does, so a
 * restore doesn't touch it.
 */
const receiptKey = new TextEncoder().encode("simulated receipt key");

/** The server's receipt of an operation: an HMAC over its canonical JSON. */
const receiptOf = Effect.fnUntraced(function* (operation: typeof Operation.Type) {
  const encoded = yield* encodeOperation(operation);
  const text = yield* Effect.fromResult(CanonicalJson.encode(encoded));

  return bytesToHex(hmac(sha256, receiptKey, new TextEncoder().encode(text)));
}, Effect.orDie);

const isQuotaFull = Schema.is(Blobs.QuotaFull);

const isNotAllowed = Schema.is(Blobs.NotAllowed);

const isNotMember = Schema.is(Blobs.NotMember);

/** How long the server keeps a renewal to hand out, and quarantines renewals after a restore. */
const keepFor = Keyring.keepFor;

/** What a renewal the device asked for came to. */
export type Renewed = Keyring.KeptOperation | "stale" | "not-fresh";

/** Where a device's engine was when it stopped before a statement. */
export interface Stopped {
  /** Counting from 1 when the stop was set. */
  readonly statement: number;
  readonly inTransaction: boolean;
}

/** How many scheduler turns `quiet` waits for the database: 30 s on an idle machine, or longer. */
const patientTurns = 50_000_000;

/** What a fence's payload starts with, which no poke's JSON does. */
const fencePrefix = "fence ";

/** A UUIDv4 from `Random`, so a seeded run names everything the same way. */
export const uuid = Effect.gen(function* () {
  const hex: Array<string> = [];

  for (let index = 0; index < 16; index++) {
    hex.push((yield* Random.nextIntBetween(0, 255)).toString(16).padStart(2, "0"));
  }

  const text = hex.join("");

  return `${text.slice(0, 8)}-${text.slice(8, 12)}-4${text.slice(13, 16)}-a${text.slice(17, 20)}-${text.slice(20)}`;
});

/** The engine's tables, in the schema the server runs on. */
const serverTables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const tables = yield* sql<{ readonly name: string }>`
    select tablename as name from pg_tables where schemaname = 'public' order by tablename
  `;

  return tables.map(({ name }) => `"${name.replaceAll('"', '""')}"`);
});

/** Where the server's backup lives, beside its tables in the same database. */
const backupSchema = "simulation_backup";

/**
 * The engine's tables, empty, so one PGlite serves every run of a test file, and an empty copy of
 * each for the server's backup. The first run creates them. Later runs empty them, which takes
 * milliseconds where drizzle-kit's statements take seconds.
 */
const resetServer = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const existing = yield* serverTables;

  if (existing.length === 0) {
    yield* ServerDatabase.create;
  } else {
    yield* sql.unsafe(`truncate ${existing.join(", ")} cascade`);
  }

  yield* Model.install;

  yield* sql.unsafe(`create schema if not exists ${backupSchema}`);
  const tables = yield* serverTables;

  for (const table of tables) {
    yield* sql.unsafe(`create table if not exists ${backupSchema}.${table} (like public.${table})`);
  }

  yield* sql.unsafe(`truncate ${tables.map((table) => `${backupSchema}.${table}`).join(", ")}`);

  // `gen_random_uuid` would write the id. A seeded run needs its own, because pulls carry it. The
  // start is recorded without a mark, as by a release before the mark, so it isn't a restore.
  yield* sql`truncate sync_epoch, restore_start`;
  yield* sql`insert into sync_epoch (id) values (${yield* uuid})`;
  yield* sql`insert into restore_start (epoch) values (${yield* SyncEpoch.current})`;
  yield* SyncEpoch.start(Option.none());
});

/** Copies every table of the server into `backupSchema` in one snapshot, replacing the last copy. */
const backupServer = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const tables = yield* serverTables;

  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`set transaction isolation level repeatable read`;
      yield* sql.unsafe(`truncate ${tables.map((table) => `${backupSchema}.${table}`).join(", ")}`);

      for (const table of tables) {
        yield* sql.unsafe(`insert into ${backupSchema}.${table} select * from public.${table}`);
      }
    }),
  );
}).pipe(Effect.orDie);

/**
 * Puts the last backup back in place of every table, the restore epoch's id with them, as
 * `pg_restore` does, and starts the server on it, as `prepare` does. The copy came from one
 * snapshot, so its foreign keys hold.
 */
const restoreServer = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const tables = yield* serverTables;

  yield* sql
    .withTransaction(
      Effect.gen(function* () {
        yield* sql`set local session_replication_role = replica`;
        yield* sql.unsafe(`truncate ${tables.join(", ")}`);

        for (const table of tables) {
          yield* sql.unsafe(`insert into public.${table} select * from ${backupSchema}.${table}`);
        }
      }),
    )
    .pipe(
      // No server here stops for its restore, so a request may still hold a table the truncate
      // needs and then wait for one it took. PostgreSQL ends the restore then, which starts over.
      Effect.retry({ times: 3, while: (error) => error.reason._tag === "DeadlockError" }),
    );
  yield* SyncEpoch.start(Option.none());
}).pipe(Effect.orDie);

/** The school, its courses, the two notebooks and their owners, as admission would leave them. */
const seedServer = Effect.gen(function* () {
  const spaces = yield* Spaces.Service;
  const writer = yield* SyncWriter.Service;

  yield* spaces.create(school, Planner.School);

  for (const course of offered) {
    yield* spaces.create(course, Planner.Course, { parent: school, key: course });
    yield* writer.reconcile(course, Planner.Topic, [{ id: "topic-1", row: { title: course } }]);
  }

  yield* writer.reconcile(
    school,
    Planner.Offer,
    offered.map((course) => ({ id: course, row: { name: course } })),
  );

  for (const [account, notebook] of Object.entries(accounts)) {
    yield* spaces.create(notebook, Planner.Notebook, { parent: school });
    yield* spaces.addMember(notebook, account, "owner");
    yield* spaces.addMember(school, account, "reader");
  }
});

/**
 * What outlives the engine: the database and the secrets, as on a phone's disk and keychain, and a
 * crypto suite whose random bytes follow `seed`, which keeps the key of each row it seals in `seals`.
 */
const devicePlatform = (before: DeviceSqlite.Before, seed: string, seals: Model.Seals) =>
  DeviceDatabase.migrate(PlannerMigrations.migrations, Planner.schema.tables).pipe(
    Effect.orDie,
    Layer.effectDiscard,
    Layer.provideMerge(Layer.effect(SqlClient.SqlClient, DeviceSqlite.make(before))),
    Layer.provideMerge(Reactivity.layer),
    Layer.provideMerge(Devices.secrets),
    Layer.provideMerge(Model.recording(seals).pipe(Layer.provide(NobleCrypto.layer(seed)))),
    Layer.orDie,
  );

/**
 * Set on the run's own statements on a device's database. A stop counts only the engine's, as a
 * crash ends only the engine: one of the run's that stopped would hold the database for good.
 */
const RunsOwn = Context.Reference<boolean>("World/RunsOwn", { defaultValue: () => false });

/** A value SQLite stores. */
type Cell = string | number | bigint | Uint8Array | null;

/** Every table's rows, as a backup of the device's database holds them. */
const dump = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const tables = yield* sql<{ readonly name: string }>`
    select name from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name
  `;

  return yield* Effect.forEach(
    tables,
    ({ name }) =>
      Effect.map(sql<Readonly<Record<string, Cell>>>`select * from ${sql(name)}`, (rows) => ({
        name,
        rows,
      })),
    { concurrency: 1 },
  );
}).pipe(Effect.orDie);

type Backup = Effect.Success<typeof dump>;

/** Puts a backup's rows back in place of every table's. */
const load = (backup: Backup) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    sql.withTransaction(
      Effect.forEach(
        backup,
        ({ name, rows }) =>
          Effect.andThen(
            sql`delete from ${sql(name)}`,
            rows.length === 0
              ? Effect.void
              : Effect.asVoid(sql`insert into ${sql(name)} ${sql.insert(rows)}`),
          ),
        { concurrency: 1, discard: true },
      ),
    ),
  ).pipe(Effect.orDie);

/** The server's side of one connection, as its WebSocket route runs it after the ticket. */
const serve =
  (server: Context.Context<Connections.Service>): Network.Serve =>
  (resolved, socket) =>
    Effect.provide(SyncServer.connection(resolved, socket), server);

const makeDevice = Effect.fnUntraced(function* (
  id: DeviceId,
  network: Network.Network,
  sessions: Sessions.Sessions,
  /** The account's newest keys and the chain of its records, which unlocking hands the device. */
  held: () => Holding,
  /** The renewals the server keeps for the account, which come with the device's own seal. */
  kept: Effect.Effect<ReadonlyArray<Keyring.KeptOperation>>,
  seals: Model.Seals,
) {
  const account = devices[id];
  const notebook = accounts[account];
  let statements = 0;
  let inTransaction = false;
  let blobsLost = 0;

  let stop:
    | { readonly at: number | RegExp; readonly stopped: Deferred.Deferred<Stopped> }
    | undefined;

  // Counts statements, follows the transaction and stops where `stopBefore` asked.
  const before = (text: string) =>
    Effect.flatMap(Effect.service(RunsOwn), (own) => {
      if (!own) statements += 1;

      const reached =
        !own &&
        stop !== undefined &&
        (stop.at instanceof RegExp ? stop.at.test(text) : statements >= stop.at);

      if (stop !== undefined && reached) {
        const { stopped } = stop;
        stop = undefined;

        // Interruptible even where the SQL client masks interruption, around BEGIN and COMMIT.
        return Effect.andThen(
          Deferred.succeed(stopped, { statement: statements, inTransaction }),
          Effect.interruptible(Effect.never),
        );
      }

      const head = text.trimStart().toUpperCase();

      if (head.startsWith("BEGIN")) inTransaction = true;
      else if (head.startsWith("COMMIT") || /^ROLLBACK(?! TO)/u.test(head)) inTransaction = false;

      return Effect.void;
    });

  const platform = yield* Layer.build(devicePlatform(before, yield* uuid, seals));
  const secrets = Context.get(platform, ClientPorts.DeviceSecrets);
  const pins = Context.get(platform, ClientPorts.KeyPin);
  yield* Effect.orDie(secrets.set("root-key", Redacted.value(held().keys.rootKey)));

  const faults = yield* Faults.make.pipe(
    Effect.provideService(Faults.Allowed, { environment: "development" }),
  );

  const events = yield* faults.subscribe;
  const recorder = yield* Recorder.make;

  const sql = <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient>) =>
    Effect.provide(effect, platform).pipe(Effect.provideService(RunsOwn, true));

  const transport = faults.transport(sessions.transport(id, network));

  const foreground = yield* SubscriptionRef.make(true);

  // The platform reports the network as the device's faults set it, and the app in front unless
  // `resume` sends it away for a moment.
  const lifecycle = Layer.succeed(ClientPorts.Lifecycle, {
    changes: Stream.zipLatestWith(
      SubscriptionRef.changes(faults.settings),
      SubscriptionRef.changes(foreground),
      (settings, inFront) => ({ foreground: inFront, online: !settings.offline }),
    ).pipe(
      Stream.changesWith(
        (before, after) => before.online === after.online && before.foreground === after.foreground,
      ),
    ),
  });

  // Without the periodic pull only pokes and writes run rounds, so a lost poke leaves the device
  // behind instead of being covered by the timer.
  const engineLayer = SyncClient.layer(Planner.schema, {
    pullEvery: Duration.infinity,
    blobLost: Effect.sync(() => {
      blobsLost += 1;
    }),
  }).pipe(
    Layer.provide(
      Layer.mergeAll(
        sessions.client(id),
        lifecycle,
        Layer.succeed(ClientPorts.Transport, transport),
        Layer.succeedContext(platform),
      ),
    ),
    Layer.provideMerge(Layer.merge(Recorder.deviceTracer, recorder.logs)),
  );

  const start = Effect.gen(function* () {
    const scope = yield* Scope.make();
    const context = yield* Layer.buildWithScope(engineLayer, scope);

    return { scope, context };
  }).pipe(Effect.orDie);

  let running = yield* start;

  yield* Effect.addFinalizer(() => Scope.close(running.scope, Exit.void));

  const engine = <A, E>(effect: Effect.Effect<A, E, SyncClient.Service>) =>
    Effect.suspend(() =>
      Effect.provide(effect, running.context).pipe(
        Effect.forkIn(running.scope),
        Effect.flatMap(Fiber.await),
      ),
    );

  const status = Effect.suspend(() => Context.get(running.context, SyncClient.Service).status.get);

  const restart = Effect.tap(start, (started) =>
    Effect.sync(() => {
      running = started;
    }),
  );

  // A transaction a crash left open rolls back when the app opens its database again, as
  // SQLite's journal does. The client rolls back itself unless the crash stopped its COMMIT.
  const rollBack = Effect.suspend(() =>
    inTransaction
      ? sql(Effect.flatMap(SqlClient.SqlClient, (client) => client.unsafe("ROLLBACK"))).pipe(
          Effect.orDie,
          Effect.asVoid,
        )
      : Effect.void,
  );

  const kill = Effect.suspend(() => {
    stop = undefined;

    return network
      .sever(id)
      .pipe(Effect.andThen(Scope.close(running.scope, Exit.interrupt())), Effect.andThen(rollBack));
  });

  const backups: Array<Backup> = [];

  const unlock = engine(
    Effect.flatMap(SyncClient.Service, (sync) =>
      Effect.suspend(() => {
        const { keys, chain } = held();

        return Effect.andThen(sync.unlock(keys, chain), Effect.flatMap(kept, sync.keep));
      }),
    ),
  );

  const device: Device = {
    id,
    account,
    notebook,
    faults,
    fired: PubSub.takeUpTo(events, Number.MAX_SAFE_INTEGER),
    lines: recorder.lines,
    blobsLost: () => blobsLost,
    sql,
    notes: Effect.gen(function* () {
      const db = yield* DeviceDatabase.make;
      const { Note } = PlannerDevice;

      const rows = yield* db
        .select({ id: Note.id })
        .from(Note)
        .where(eq(Note.space, Ids.SpaceId.make(notebook)))
        .orderBy(Note.id);

      return rows.map((row) => row.id);
    }).pipe(Effect.orDie),
    engine,
    idle: Effect.flatMap(status, (now) =>
      now.connection === "online" && !now.pushing && !now.pulling && now.waiting === 0
        ? sql(BlobCache.wanted).pipe(
            Effect.orDie,
            // The server may have deleted what only a card names, so that keeps no phone busy.
            Effect.map((wanted) => [...wanted.values()].every((version) => version === 0)),
          )
        : Effect.succeed(false),
    ),
    syncing: Effect.map(status, (now) => now.pushing || now.pulling),
    online: Effect.map(status, (now) => now.connection === "online"),
    resume: Effect.andThen(
      SubscriptionRef.set(foreground, false),
      SubscriptionRef.set(foreground, true),
    ),
    stopBefore: (at) =>
      Effect.tap(Deferred.make<Stopped>(), (stopped) =>
        Effect.sync(() => {
          statements = 0;
          stop = { at, stopped };
        }),
      ),
    statements: Effect.sync(() => statements),
    crash: Effect.asVoid(Effect.andThen(kill, restart)),
    backup: Effect.flatMap(sql(dump), (copy) =>
      Effect.sync(() => {
        backups.push(copy);
      }),
    ),
    restore: (earlier) =>
      Effect.suspend(() => {
        const copy = backups.at(-1 - earlier);

        if (copy === undefined) return Effect.succeed(false);

        return kill.pipe(Effect.andThen(sql(load(copy))), Effect.andThen(restart), Effect.as(true));
      }),
    lock: kill.pipe(
      Effect.andThen(Effect.orDie(secrets.remove("root-key"))),
      Effect.andThen(restart),
      Effect.asVoid,
    ),
    unlock,
    rejoin: Effect.suspend(() => {
      const { keys } = held();

      return kill.pipe(
        Effect.andThen(Effect.orDie(sql(Rejoin.swap(keys.generation)))),
        Effect.andThen(Effect.orDie(secrets.set("root-key", Redacted.value(keys.rootKey)))),
        Effect.andThen(Effect.orDie(pins.remove)),
        Effect.andThen(restart),
        Effect.andThen(unlock),
      );
    }),
    rejoined: Effect.orDie(sql(Rejoin.holds)),
    pin: Effect.orDie(pins.get),
    unlocked: Effect.map(Effect.orDie(secrets.get("root-key")), Option.isSome),
    holds: Effect.fnUntraced(function* (keys: AccountKey.Keys) {
      const held = yield* secrets.get("root-key");
      const want = Redacted.value(keys.rootKey);

      const same = Option.exists(
        held,
        (root) => root.length === want.length && root.every((byte, at) => byte === want[at]),
      );

      const [meta] = yield* sql(
        Effect.flatMap(
          SqlClient.SqlClient,
          (client) => client<{ readonly generation: number }>`
            select key_generation as generation from sync_meta where id = 1
          `,
        ),
      );

      return same && meta?.generation === keys.generation;
    }, Effect.orDie),
  };

  return device;
});

/** A world on the server `SqlClient` in context, whose tables it replaces. */
export const make = Effect.gen(function* () {
  yield* resetServer.pipe(Effect.orDie);
  const recorder = yield* Recorder.make;
  const frames: Array<Network.Frame> = [];
  const sessions = yield* Sessions.make(new Map(deviceIds.map((id) => [id, devices[id]])));

  // `LISTEN` loses its connection when a step says so, as when the database restarts. What is
  // notified until the server listens again is lost.
  const losses = yield* PubSub.unbounded<void>();
  const listener = yield* Listener.Service;

  const lostListen = SqlError.SqlError.make({
    reason: SqlError.ConnectionError.make({ cause: "the simulation dropped it" }),
  });

  // PostgreSQL delivers a commit's pokes after the commit, on the listener's own connection, which
  // no SQL in flight shows. It keeps the order of commits, so once the listener hears a fence, it
  // has heard every poke before it.
  const fence = { listening: false, sent: 0, heard: 0, after: 0 };

  const lossy = Listener.Service.of({
    listen: Effect.fn("World.listen")(function* (channel: string) {
      const lost = yield* PubSub.subscribe(losses);
      const payloads = yield* listener.listen(channel);

      // A fence sent to a listener that lost its connection is never heard.
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          fence.listening = true;
          fence.heard = fence.sent;
        }),
        () =>
          Effect.sync(() => {
            fence.listening = false;
          }),
      );

      return Stream.merge(
        Stream.filter(payloads, (payload) => {
          if (!payload.startsWith(fencePrefix)) return true;
          fence.heard = Number(payload.slice(fencePrefix.length));

          return false;
        }),
        Stream.fromSubscription(lost).pipe(
          Stream.take(1),
          Stream.flatMap(() => Stream.fail(lostListen)),
        ),
      );
    }),
  });

  // The newest key record and keys of each account, the renewals the server took with their
  // receipts, and the accounts a renewal is due for, which a restore of the server takes back, as
  // its key store lives in the same database.
  const chains = new Map<string, ReadonlyArray<AccountKey.Record>>();
  const keys = new Map<string, AccountKey.Keys>();

  const operations = new Map<
    string,
    ReadonlyArray<{ readonly kept: Keyring.KeptOperation; readonly at: number }>
  >();

  const due = new Set<string>();

  const copy = () => ({
    chains: new Map(chains),
    keys: new Map(keys),
    operations: new Map(operations),
    due: new Set(due),
  });

  let atBackup = copy();

  // Every root key a device of the world made, by its record's signature, as the devices that hold
  // it would hand it over. The server never sees one.
  const made = new Map<string, AccountKey.Keys>();
  const madeId = (record: AccountKey.Record) => bytesToHex(record.signature);

  // When the server first started on its last restored backup, as `prepare` records it.
  let restoredAt = Option.none<number>();

  // The account's lock, as the server's `AccountLock.hold` takes it: shared for a push, exclusive
  // for a renewal. So a renewal sees every key epoch a push under way opens.
  const hold = Effect.fnUntraced(function* (account: string, mode: "share" | "update") {
    const sql = yield* SqlClient.SqlClient;

    yield* mode === "update"
      ? sql`select pg_advisory_xact_lock(hashtextextended(${account}, 0))`
      : sql`select pg_advisory_xact_lock_shared(hashtextextended(${account}, 0))`;
  });

  const database = yield* SqlClient.SqlClient;

  const accounts = Layer.succeed(
    Ports.Accounts,
    Ports.Accounts.of({
      hold: (account) =>
        hold(account, "share").pipe(
          Effect.as(true),
          Effect.provideService(SqlClient.SqlClient, database),
        ),
    }),
  );

  const accountKeys = Layer.succeed(
    Ports.AccountKeys,
    Ports.AccountKeys.of({
      newest: (account) => Effect.sync(() => Option.fromNullishOr(chains.get(account)?.at(-1))),
      renewing: (account) => Effect.sync(() => due.has(account)),
    }),
  );

  // The recorder's logger and tracer reach everything the server runs: connections, imports,
  // writes from the steps.
  const server = yield* Layer.build(
    SyncServer.layer(Planner.schema).pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          Layer.succeed(Ports.SessionResolver)(sessions.resolver),
          Fixture.crypto,
          accountKeys,
          accounts,
          MemoryBucket.layer,
          Fixture.blobQuota,
          NobleCrypto.layer("server"),
          Layer.succeed(Listener.Service)(lossy),
          Layer.succeed(SqlClient.SqlClient)(yield* SqlClient.SqlClient),
          recorder.layer,
        ),
      ),
    ),
  );

  // A fresh cluster has its own identifier, which the restore epoch carries.
  const [system] = yield* Effect.provide(
    Effect.flatMap(
      SqlClient.SqlClient,
      (sql) =>
        sql<{ readonly id: string }>`select system_identifier::text as id from pg_control_system()`,
    ),
    server,
  ).pipe(Effect.orDie);

  yield* Effect.provide(seedServer, server).pipe(Effect.orDie);

  // Each account's generation-0 keys, as a first device published their record. The server checks
  // key boxes against it.
  const first = yield* Effect.provide(
    Effect.all({ lena: Fixture.keysOf("lena"), tom: Fixture.keysOf("tom") }, { concurrency: 1 }),
    server,
  );

  for (const account of accountIds) {
    const record = yield* Effect.provide(Fixture.recordOf(account), server);
    chains.set(account, [record]);
    keys.set(account, first[account]);
    made.set(madeId(record), first[account]);
  }

  const holding = (account: Account) => (): Holding => ({
    keys: keys.get(account) ?? first[account],
    chain: chains.get(account) ?? [],
  });

  /** The renewals the server keeps for `account`, which it hands out for 35 days. */
  const kept = (account: Account) =>
    Effect.map(Clock.currentTimeMillis, (now) =>
      (operations.get(account) ?? []).flatMap((each) =>
        now - each.at < Duration.toMillis(keepFor) ? [each.kept] : [],
      ),
    );

  /** Keeps a renewal the server took, with its receipt, and answers it as devices keep it. */
  const keep = Effect.fnUntraced(function* (account: Account, operation: typeof Operation.Type) {
    const receipt = yield* receiptOf(operation);
    const json = yield* Effect.orDie(encodeKept({ ...operation, receipt }));
    const answer = { generation: operation.record.generation, operation: json };
    const at = yield* Clock.currentTimeMillis;

    operations.set(account, [...(operations.get(account) ?? []), { kept: answer, at }]);

    return answer satisfies Keyring.KeptOperation;
  });

  /** Whether the server lists, as each `basis` names, the account's box at that epoch. */
  const listsBasis = Effect.fnUntraced(function* (
    account: Account,
    basis: ReadonlyArray<Keyring.Basis>,
  ) {
    const sql = yield* SqlClient.SqlClient;

    for (const { space, epoch, signature } of basis) {
      const [box] = yield* sql<{ readonly signature: string | null }>`
        select data ->> 'signature' as signature from sync_row
        where space_id = ${space} and tbl = ${Protocol.keyBoxTable} and id = ${`${epoch}:${account}`}
      `;

      if (box?.signature !== signature) return false;
    }

    return true;
  });

  /** Whether a space is below an epoch a renewal had opened (`KeyStore.belowResent`). */
  const belowKept = Effect.fnUntraced(
    function* (account: Account) {
      const sql = yield* SqlClient.SqlClient;

      for (const { kept } of operations.get(account) ?? []) {
        for (const box of (yield* decodeKept(kept.operation)).boxes) {
          const below = yield* sql`
            select 1 from space s join space_member m on m.space_id = s.id
            where s.id = ${box.space} and m.account_id = ${account} and s.key_epoch < ${box.keyEpoch}
          `;

          if (below.length > 0) return true;
        }
      }

      return false;
    },
    Effect.provide(server),
    Effect.orDie,
  );

  // Checks records outside the server, whose tracer would log each check into its lines.
  const verifier = yield* Layer.build(NobleCrypto.layer("verifier"));

  /** What the server makes of a renewal a device sends again, before it applies it (`resend`). */
  const judge = Effect.fnUntraced(function* (account: Account, kept: Keyring.KeptOperation) {
    const decoded = yield* Effect.option(decodeKept(kept.operation));

    if (Option.isNone(decoded)) return { verdict: "invalid" } as const;
    const { receipt, ...operation } = decoded.value;

    if (receipt !== (yield* receiptOf(operation))) return { verdict: "invalid" } as const;
    const chain = chains.get(account) ?? [];
    const { record } = operation;
    const held = chain.find((each) => each.generation === record.generation);

    if (held !== undefined) {
      return { verdict: madeId(held) === madeId(record) ? "taken already" : "fork" } as const;
    }

    const newest = chain.at(-1);

    const follows =
      newest !== undefined &&
      record.generation === newest.generation + 1 &&
      (yield* Effect.provide(AccountKey.verify(record, newest), verifier).pipe(
        Effect.orElseSucceed(() => false),
      ));

    const recordKeys = made.get(madeId(record));

    if (!follows || recordKeys === undefined) return { verdict: "stale" } as const;

    return { verdict: "takes", operation, recordKeys } as const;
  });

  /** Whether automatic renewals wait for a fresh sign-in, in the 35 days after a restore. */
  const quarantined = Effect.map(Clock.currentTimeMillis, (now) =>
    Option.exists(restoredAt, (at) => now - at < Duration.toMillis(keepFor)),
  );

  /** The text of each photo by hash, as taken. */
  const photos = new Map<string, string>();

  const closes: Array<string> = [];

  /** How much the server lets each account store. */
  let blobQuota = Blobs.quotaBytes;

  const see = (frame: Network.Frame) =>
    Effect.sync(() => {
      frames.push(frame);
    });

  /** The blob routes, which answer every failure but a final one with a status to try again on. */
  const blobRoutes = ({ id, session }: Network.Device): ClientPorts.BlobRemote => {
    const unreachable = () => ClientPorts.TransferFailed.make({ reason: "unreachable" });

    return {
      upload: (hash, ct, from) =>
        see({ device: id, direction: "up", data: ct }).pipe(
          Effect.andThen(Blobs.put(session.accountId, hash, ct, from)),
          Effect.provideService(Ports.BlobQuota, { bytesOf: () => blobQuota }),
          Effect.mapError((error) =>
            isQuotaFull(error)
              ? ClientPorts.TransferFailed.make({ reason: "quota-full" })
              : isNotAllowed(error)
                ? ClientPorts.TransferFailed.make({ reason: "not-allowed" })
                : isNotMember(error)
                  ? ClientPorts.TransferFailed.make({ reason: "not-member" })
                  : unreachable(),
          ),
          Effect.provide(server),
        ),
      download: (hash) =>
        Blobs.get(session.accountId, hash).pipe(
          Effect.mapError(unreachable),
          Effect.provide(server),
        ),
    };
  };

  const network = yield* Network.make(
    serve(server),
    blobRoutes,
    (frame) => Effect.andThen(see(frame), sessions.observe(frame)),
    (device, code) =>
      Effect.sync(() => {
        closes.push(`${device} ${code}`);
      }),
  );

  const seals = Model.seals();

  const all = yield* Effect.forEach(
    deviceIds,
    (id) => makeDevice(id, network, sessions, holding(devices[id]), kept(devices[id]), seals),
    { concurrency: 1 },
  );

  const scope = yield* Effect.scope;
  // PGlite delivers a commit's pokes with the commit.
  const concurrent = database.driver !== "pglite";

  /** Sends a fence if the server ran anything since the last one. */
  const sendFence = Effect.suspend(() => {
    const ran = recorder.lines().length;

    if (!concurrent || !fence.listening || ran === fence.after) return Effect.succeed(false);
    fence.after = ran;
    fence.sent += 1;

    return database`select pg_notify(${Pokes.channel}, ${`${fencePrefix}${fence.sent}`})`.pipe(
      Effect.orDie,
      Effect.as(true),
    );
  });

  return {
    devices: new Map(all.map((device) => [device.id, device])),
    /** The keys of the rows every device sealed. */
    seals,
    network,
    /** Every frame either end received so far, in order. */
    frames: (): ReadonlyArray<Network.Frame> => frames,
    /** Each connection that closed since the last call, as its device and close code. */
    closed: Effect.sync(() => closes.splice(0)),
    /** Every line the server logged and every span it ended so far. */
    serverLines: recorder.lines,
    /** Whether the database serves more than one connection at once, as PostgreSQL does. */
    concurrent,
    /** `text` with the database's system identifier replaced, so runs on two databases compare. */
    normalized: (text: string) =>
      system === undefined ? text : text.replaceAll(system.id, "<system identifier>"),
    /**
     * Waits until no server SQL is in flight and every poke was heard, and says whether that came.
     * A real database answers in real time, which the simulated clock must not run ahead of, or a
     * slow machine would see timeouts and missed pokes a fast one doesn't. A database that never
     * answers gives up after many turns.
     */
    quiet: Effect.gen(function* () {
      for (let calm = 0, turns = 0; calm < 3; turns++) {
        if (turns > patientTurns) return false;
        yield* Effect.yieldNow;
        const waits = recorder.sqlInFlight() > 0 || (fence.listening && fence.heard < fence.sent);
        calm = waits ? 0 : calm + 1;

        if (calm === 3 && (yield* sendFence)) calm = 0;
      }

      return true;
    }),
    /** Copies the server's database, as its nightly backup does. */
    backupServer: Effect.provide(backupServer, server).pipe(
      Effect.andThen(
        Effect.sync(() => {
          atBackup = copy();
        }),
      ),
    ),
    /**
     * Puts the last backup in place of the server's database under a new restore epoch. The server
     * restarts on it, so every connection drops.
     */
    restoreServer: Effect.provide(restoreServer, server).pipe(
      Effect.andThen(
        Effect.map(Clock.currentTimeMillis, (now) => {
          for (const [account, chain] of atBackup.chains) chains.set(account, chain);

          for (const [account, held] of atBackup.keys) keys.set(account, held);
          operations.clear();

          for (const [account, each] of atBackup.operations) operations.set(account, each);
          due.clear();

          for (const account of atBackup.due) due.add(account);
          restoredAt = Option.some(now);
        }),
      ),
      Effect.andThen(
        Effect.forEach(deviceIds, (id) => network.sever(id), { concurrency: 1, discard: true }),
      ),
    ),
    photos,
    /** Seals a photo of `text`, as a device does before its command. */
    photograph: Effect.fn("World.photograph")(function* (text: string) {
      const sealed = yield* SealedBlob.seal(new TextEncoder().encode(text)).pipe(
        Effect.orDie,
        Effect.provide(verifier),
      );

      photos.set(sealed.hash, text);

      return {
        sealed,
        ref: { blob: sealed.hash, key: sealed.key, type: "image/jpeg", width: 4, height: 3 },
      } as const;
    }),
    /** What a photo's ciphertext opens to, or why it doesn't. */
    develop: (key: string, ct: Uint8Array) =>
      SealedBlob.open(key, ct).pipe(
        Effect.map((bytes) => new TextDecoder().decode(bytes)),
        Effect.catch(({ _tag }) => Effect.succeed(_tag)),
        Effect.provide(verifier),
      ),
    /** The server's `LISTEN` loses its connection. */
    loseListen: Effect.asVoid(PubSub.publish(losses, undefined)),
    sessions,
    /** The account's newest keys and the chain of its key records, oldest first. */
    holding: (account: Account) => holding(account)(),
    /**
     * The account's next root key, new each time as a renewing device makes one, so a generation a
     * restore took back never comes again. Its record links from the newest.
     */
    successor: Effect.fn("World.successor")(function* (account: Account) {
      const { keys: current, chain } = holding(account)();
      const newest = chain.at(-1);

      if (newest === undefined) return yield* Effect.die(`${account} has no key record`);
      const generation = current.generation + 1;
      const rootKey = sha256(new TextEncoder().encode(`${account}/${generation}/${yield* uuid}`));

      return yield* Effect.provide(
        Effect.gen(function* () {
          const keys = yield* AccountKey.derive(Redacted.make(rootKey), account, generation);

          return {
            keys,
            record: yield* AccountKey.record(keys, { keys: current, record: newest }),
          };
        }),
        server,
      ).pipe(Effect.orDie);
    }),
    /**
     * Takes a renewal to `next` with its boxes, as `Keys.rotateKept` does, and answers it as kept.
     * `stale` when the boxes are, or a basis names a box the server no longer lists. An `automatic`
     * renewal, as a due one, waits for a fresh sign-in in the 35 days after a restore (`not-fresh`).
     */
    renew: Effect.fn("World.renew")(function* (
      account: Account,
      next: { readonly keys: AccountKey.Keys; readonly record: AccountKey.Record },
      renewal: Keyring.Renewal,
      automatic: boolean,
    ) {
      if (automatic && (yield* quarantined)) return "not-fresh" satisfies Renewed;

      const took = yield* Effect.provide(
        Effect.flatMap(SqlClient.SqlClient, (sql) =>
          sql.withTransaction(
            Effect.gen(function* () {
              yield* hold(account, "update");
              const { epochs } = yield* Rekey.lock(account);

              if (!(yield* listsBasis(account, renewal.basis))) return false;
              yield* Rekey.open(account, epochs, renewal.boxes, next.record);
              // Before the lock goes, as the server's own transaction writes them.
              chains.set(account, [...(chains.get(account) ?? []), next.record]);

              if (yield* belowKept(account)) due.add(account);
              else due.delete(account);

              return true;
            }),
          ),
        ),
        server,
      ).pipe(Effect.catchTags({ "Rekey.Stale": () => Effect.succeed(false) }), Effect.orDie);

      if (!took) return "stale" satisfies Renewed;
      keys.set(account, next.keys);
      made.set(madeId(next.record), next.keys);

      return yield* keep(account, { record: next.record, ...renewal });
    }),
    /**
     * Takes renewals a device sends again, oldest first, as `Keys.resend` does (M5.35), up to the
     * first it doesn't, and answers how each went. A box opens its space's next epoch where the
     * server lists its basis, or its own where the space has none. A sealed space left without one,
     * or `belowKept`, makes a renewal due.
     */
    resend: Effect.fn("World.resend")(function* (
      account: Account,
      sent: ReadonlyArray<Keyring.KeptOperation>,
    ) {
      const answers: Array<string> = [];

      for (const each of sent) {
        const judged = yield* judge(account, each);

        if (judged.verdict === "taken already") {
          answers.push(judged.verdict);
          continue;
        }

        if (judged.verdict !== "takes") {
          answers.push(judged.verdict);
          break;
        }

        const { operation, recordKeys } = judged;
        const { record } = operation;

        yield* Effect.provide(
          Effect.flatMap(SqlClient.SqlClient, (sql) =>
            sql.withTransaction(
              Effect.gen(function* () {
                yield* hold(account, "update");

                const { epochs, unopened } = yield* Rekey.lock(
                  account,
                  operation.boxes.map((box) => box.space),
                );

                const opening = new Map<string, number>();
                const boxes: Array<SpaceKey.KeyBox> = [];

                for (const box of operation.boxes) {
                  const basis = operation.basis.filter((item) => item.space === box.space);
                  const epoch = epochs.get(box.space);

                  if (unopened.has(box.space)) {
                    opening.set(box.space, box.keyEpoch - 1);
                    boxes.push(box);
                  } else if (
                    epoch !== undefined &&
                    basis.length === 1 &&
                    basis.every((item) => item.epoch === epoch) &&
                    (yield* listsBasis(account, basis))
                  ) {
                    opening.set(box.space, epoch);
                    boxes.push(box);
                  }
                }

                if (boxes.length > 0) yield* Rekey.open(account, opening, boxes, record);
                chains.set(account, [...(chains.get(account) ?? []), record]);

                const left = [...epochs.keys()].some((space) => !opening.has(space));

                if (left || (yield* belowKept(account))) due.add(account);
                else due.delete(account);
              }),
            ),
          ),
          server,
        ).pipe(Effect.orDie);

        keys.set(account, recordKeys);
        yield* keep(account, operation);

        answers.push(due.has(account) ? "taken, a renewal is due" : "taken");
      }

      return answers;
    }),
    /** Whether the server would take `kept` if a device sent it again now. */
    wouldTake: (account: Account, kept: Keyring.KeptOperation) =>
      Effect.map(judge(account, kept), (judged) => judged.verdict === "takes"),
    /** Whether a renewal of the account's root key is due: a re-send left a sealed space boxless. */
    due: (account: Account) => due.has(account),
    /**
     * Why a device's pin stands outside the account's chain: another record at its generation
     * (`fork`), which the device must refuse for good, or none yet, as after a restore took a
     * renewal back (`behind`). `None` while the chain holds the record it pins.
     */
    refusal: (account: Account, pin: Option.Option<AccountKey.Pin>) => {
      if (Option.isNone(pin)) return Option.none<"fork" | "behind">();
      const chain = chains.get(account) ?? [];
      const held = chain.find((record) => record.generation === pin.value.generation);

      if (held === undefined) return Option.some<"fork" | "behind">("behind");

      // `AccountKey.pinOf` without the suite: the checks between steps ask often, and the server's
      // tracer would log each time, under the simulation's own trace.
      const pinned = Result.map(AccountKey.signed(held), (signed) => ({
        generation: held.generation,
        hash: sha256(signed),
      }));

      return Result.isSuccess(pinned) && AccountKey.samePin(pinned.success, pin.value)
        ? Option.none<"fork" | "behind">()
        : Option.some<"fork" | "behind">("fork");
    },
    /**
     * Sends the device's push `request` again on a connection of its own, as a copy that arrives
     * late, under the session the device holds now. `false` while it holds none.
     */
    replay: Effect.fnUntraced(function* (id: DeviceId, request: RpcMessage.RequestEncoded) {
      const session = yield* sessions.current(id);

      if (Option.isNone(session)) return false;
      yield* Effect.forkIn(network.replay({ id, session: session.value }, request), scope);

      return true;
    }),
    /** Lets each account store `bytes` from now on. */
    allowBlobs: (bytes: number) => {
      blobQuota = bytes;
    },
    /** Runs an effect against the server engine. */
    server: <A, E>(
      effect: Effect.Effect<
        A,
        E,
        | Spaces.Service
        | SyncWriter.Service
        | SqlClient.SqlClient
        | Ports.Accounts
        | Ports.BlobStore
        | MemoryBucket.Service
        | CryptoSuite.Service
      >,
    ) => Effect.provide(effect, server),
  };
});

export type World = Effect.Success<typeof make>;
