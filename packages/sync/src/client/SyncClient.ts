/**
 * The device engine, one per device database. A screen writes through `mutate` and reads through
 * `SyncQuery` over the views. A write lands in the overlay (`pending_row`) and the outbox in one
 * transaction, so it shows at once and survives a crash, and the server confirms or refuses it
 * later. A refusal stays in `refusals` with its reason until the user dismisses or redoes it.
 *
 * ```ts
 * const sync = yield* SyncClient.Service
 * const { confirmed } = yield* sync.mutate(Homework.create, { notebook, id, courseId, title, dueOn })
 * ```
 */
import type { E2ee, SpaceKey } from "@stu/e2ee";
import { AccountKey, CryptoSuite, SealedBlob, SealedRow } from "@stu/e2ee";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { Attachments } from "../definition/Attachments.ts";
import { Restore } from "../definition/Restore.ts";
import { Sync } from "../definition/Sync.ts";
import { Bounds } from "../protocol/Bounds.ts";
import { Command } from "../protocol/Command.ts";
import { Ids } from "../protocol/Ids.ts";
import { Protocol } from "../protocol/Protocol.ts";
import { Refusal } from "../protocol/Refusal.ts";
import { Tx } from "../transaction/Tx.ts";
import { BlobCache } from "./BlobCache.ts";
import { DeviceSchema } from "./DeviceSchema.ts";
import { Outbox } from "./Outbox.ts";
import { Ports } from "./Ports.ts";
import { Rebase } from "./Rebase.ts";
import { Replication } from "./Replication.ts";
import { Keyring } from "./Keyring.ts";
import { Rejoin } from "./Rejoin.ts";
import { Replaced } from "./Replaced.ts";
import { Sealing } from "./Sealing.ts";
import { SqliteTx } from "./SqliteTx.ts";
import { Supervisor } from "./Supervisor.ts";
import type { SyncQuery } from "./SyncQuery.ts";
import { Transfers } from "./Transfers.ts";

export * as SyncClient from "./SyncClient.ts";

/** The server refused the command. Its effect has left the device, and `refusals` lists it. */
export class Rejected extends Schema.TaggedError<Rejected, { readonly brand: unique symbol }>()(
  "SyncClient.Rejected",
  { mutationId: Ids.MutationId, reason: Refusal.Reason },
) {}

export interface Mutation {
  readonly mutationId: number;
  /**
   * Completes once the server applied the command, or fails with its refusal. Most screens ignore
   * it. It lives in memory, so it never completes for a command whose device restarted since.
   */
  readonly confirmed: Effect.Effect<void, Rejected>;
}

/**
 * Why a command never entered the outbox: the mutator's own refusal, a `Tx` error, a space the
 * device doesn't know or a role that may not write there, arguments its codec refuses, a bound of
 * `Bounds` the server would refuse it for, a sealed row larger than the server stores, a sealed
 * row the device can't open, or one under the id of another encrypted table's row.
 */
export type MutateError<E> =
  | E
  | Tx.Error
  | Refusal.NotMember
  | Refusal.NotAllowed
  | Refusal.InvalidArgs
  | Refusal.TooLarge
  | Refusal.BadEnvelope
  | Refusal.Unreadable
  | Refusal.IdTaken;

/** One command of a `mutateAll`, made by {@link call}. */
export interface Call<out E extends { readonly _tag: string }> {
  readonly bind: Effect.Effect<Bound<E>, Refusal.InvalidArgs>;
}

/** What a call's mutator refuses with. Over a union, as a list of several mutators', every one's. */
export type CallError<C> = C extends Call<infer E> ? E : never;

/** A command bound to its arguments, which are here as the outbox stores them. */
interface Bound<out E> {
  readonly mutator: Sync.AnyMutator;
  readonly version: number;
  readonly args: Schema.Json;
  readonly spaces: ReadonlyArray<string>;
  readonly run: Effect.Effect<void, E | Tx.Error, Tx.Service>;
  readonly blobs: ReadonlyArray<SealedBlob.Sealed>;
  readonly seen: Seen | undefined;
}

/** What the student saw of entries, by id, each as its row stores it: what its table keeps, and its files. */
export type Seen = Readonly<Record<string, Restore.Stored>>;

export interface CallOptions {
  /**
   * New files for the rows the command writes, sealed. The device keeps them in the command's
   * transaction and uploads them before it sends the command. The arguments carry each one's
   * `Attachments.Ref`, and the mutator puts it into its row, or the call dies.
   */
  readonly blobs?: ReadonlyArray<SealedBlob.Sealed>;
  /**
   * The entries as they were on screen when the student was asked whether to delete or replace them.
   * What came in before their answer goes on a card, like what a replay takes away. An entry left out
   * counts as seen the way the command finds it.
   */
  readonly seen?: Seen | undefined;
}

/** A command for `mutateAll`: `mutator` with its arguments, as `mutate` takes them. */
export const call = <
  Args,
  E extends { readonly _tag: string },
  Writes extends ReadonlyArray<Sync.Any>,
>(
  mutator: Sync.Mutator<string, Args, E, Writes>,
  args: Args,
  options?: CallOptions,
): Call<E> => ({
  bind: Schema.encodeEffect(mutator.args)(args).pipe(
    // Replays and the server run the command on its stored arguments, so this first run does too.
    Effect.flatMap((encoded) =>
      Effect.map(Schema.decodeEffect(mutator.args)(encoded), (decoded) => ({
        mutator,
        version: mutator.version,
        args: encoded,
        spaces: mutator.spaces(decoded),
        run: mutator.run(decoded),
        blobs: options?.blobs ?? [],
        seen: options?.seen,
      })),
    ),
    Effect.mapError(() =>
      Refusal.InvalidArgs.make({ mutator: mutator.name, version: mutator.version }),
    ),
  ),
});

/** What `mutateOrFile` asks about a change the student made. */
export interface Filing extends Pick<CallOptions, "seen"> {
  /**
   * Whether the form the change came from is still open and can show `refused` itself. Asked once
   * the device refused the change, which may be after the form has gone.
   */
  readonly open: (refused: { readonly _tag: string }) => boolean;
  /**
   * What the change is about, if its command says all of it, such as the homework a tick is for: a
   * newer try about the same entry takes the place of the one filed before. Leave it out for a
   * change of some fields, whose filed command may hold text nothing else holds.
   */
  readonly entry?: string | undefined;
}

/** A row as `table` stores it, for {@link Seen}. */
export const stored = <T extends Sync.Any>(table: T, row: Sync.Row<T>) =>
  Schema.encodeEffect(table.codec)(row).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Restore.Stored)),
    // The screen drew the row from the device, which decoded it by the same codec.
    Effect.orDie,
  );

/** The refusal `mutateOrFile` filed for `mutator` about `entry`, to dismiss. */
export const filed = (mutator: Sync.AnyMutator, entry: string) =>
  Outbox.filedAt(mutator.name, entry);

/**
 * Whether a refused restore of a whole entry waits: `replaced` holds a newer version of that entry,
 * which the student decides about first. `redo` changes nothing until then.
 */
export const waitsForNewer = (
  refused: Pick<Outbox.Rejected, "name" | "args">,
  replaced: ReadonlyArray<Replaced.Kept>,
) =>
  Option.exists(Restore.wholeOf(refused), (whole) =>
    replaced.some((each) => each.part.length === 0 && Replaced.sameRow(each, whole)),
  );

export interface Status {
  /** Whether the engine has a connection to the server. */
  readonly connection: "offline" | "connecting" | "online";
  readonly pushing: boolean;
  readonly pulling: boolean;
  /** Commands the server hasn't settled. A device is idle when it is online and none is in flight. */
  readonly waiting: number;
  /** The server needs a newer app. The device keeps working on its own data and keeps its outbox. */
  readonly updateRequired: Option.Option<Replication.UpdateRequired>;
  /**
   * Why the server didn't take the device's encrypted entries in the last push that reached them.
   * The engine asks again each round, and the reason goes once the server takes them.
   */
  readonly held: Option.Option<Replication.Held>;
  /** Another device removed this one, and the engine wiped its data and keys. */
  readonly revoked: boolean;
  /**
   * The account renewed its root key past this device's, and the device's own seal didn't bring
   * the new one, so newer boxes and rows wait until it unlocks again.
   */
  readonly behind: boolean;
}

/** A row's file on this device. */
export type File = Data.TaggedEnum<{
  Here: { readonly bytes: Uint8Array };
  /** On its way, or waiting for a connection. */
  Coming: {};
  /** The server has it no more, or its bytes don't open. */
  Missing: {};
}>;

export const File = Data.taggedEnum<File>();

export interface Interface {
  /**
   * Runs the mutator on the device and queues the command, or fails and queues nothing. Returns
   * once the local transaction committed.
   */
  readonly mutate: <
    Args,
    E extends { readonly _tag: string },
    Writes extends ReadonlyArray<Sync.Any>,
  >(
    mutator: Sync.Mutator<string, Args, E, Writes>,
    args: Args,
    options?: CallOptions,
  ) => Effect.Effect<Mutation, MutateError<E>>;
  /**
   * A row's file, decrypted for a screen, which reads it again when `keys.blobs` changes. A file that
   * isn't here yet is fetched next.
   */
  readonly file: (ref: Attachments.Ref) => Effect.Effect<File, SqlError.SqlError>;
  /**
   * `mutate` for a change the student made. Once the form it came from has gone, a refusal is filed
   * in `refusals` beside the server's, and the call succeeds with `None`. While the form is open,
   * the call fails as `mutate` does and files nothing. A failing database and arguments the codec
   * refuses, which leave nothing to file, fail it either way.
   */
  readonly mutateOrFile: <
    Args,
    E extends { readonly _tag: string },
    Writes extends ReadonlyArray<Sync.Any>,
  >(
    mutator: Sync.Mutator<string, Args, E, Writes>,
    args: Args,
    filing: Filing,
  ) => Effect.Effect<Option.Option<Mutation>, MutateError<E>>;
  /**
   * `mutateOrFile` for a change of several commands, such as a homework and its photos, in one local
   * transaction. Once the form has gone, each refused one is filed alone, with its new files, and
   * the others are queued. The answers are in the calls' order.
   */
  readonly mutateAllOrFile: <C extends Call<{ readonly _tag: string }>>(
    calls: ReadonlyArray<C>,
    filing: Pick<Filing, "open">,
  ) => Effect.Effect<ReadonlyArray<Option.Option<Mutation>>, MutateError<CallError<C>>>;
  /**
   * Queues several commands in one local transaction, in order: all of them, or none when one fails
   * or the app stops first. The screens read again once. From then on each command settles or is
   * refused on its own. Every other read and write of the database waits until the call committed.
   */
  readonly mutateAll: <C extends Call<{ readonly _tag: string }>>(
    calls: ReadonlyArray<C>,
  ) => Effect.Effect<ReadonlyArray<Mutation>, MutateError<CallError<C>>>;
  /**
   * Runs a refused command again from its stored arguments and drops the refusal, in one
   * transaction. `None` when the refusal is gone already, as after a second tap, or when it was to
   * bring back an entry that is back: that is among the replaced ones again. The refusal stays
   * when the run fails, and while a newer version of that entry is among the replaced ones.
   */
  readonly redo: (
    rejected: Pick<Outbox.Rejected, "clientId" | "mutationId">,
  ) => Effect.Effect<
    Option.Option<Mutation>,
    MutateError<{ readonly _tag: string }> | Refusal.UnknownMutator
  >;
  readonly dismiss: (
    rejected: Pick<Outbox.Rejected, "clientId" | "mutationId">,
  ) => Effect.Effect<void, SqlError.SqlError>;
  /**
   * Writes a value of `replaced` back into its entry, or the whole entry where it is gone, and drops
   * it from `replaced`, in one transaction. A whole entry that is back only gets the files it lacks,
   * and the value stays for as long as the entry holds other texts. `None` when it is gone, a newer
   * one took its place or there is nothing to add. When the write fails, it stays.
   */
  readonly restore: (
    replaced: Replaced.Key,
  ) => Effect.Effect<
    Option.Option<Mutation>,
    MutateError<{ readonly _tag: string }> | Refusal.UnknownMutator
  >;
  /** Drops a value of `replaced`: the entry stays as it is. */
  readonly forget: (replaced: Replaced.Key) => Effect.Effect<void, SqlError.SqlError>;
  readonly status: {
    readonly get: Effect.Effect<Status>;
    /** The status now, then each change. */
    readonly changes: Stream.Stream<Status>;
  };
  /**
   * The offline latch, for the Sync Lab, tests and native E2E: while set, the device disconnects,
   * stays disconnected and keeps working on its own data.
   */
  readonly setOffline: (offline: boolean) => Effect.Effect<void>;
  /**
   * Pull to refresh: a round with the server now, which wakes a connection waiting out its
   * backoff. Returns once that round has ended, or at once while the device can't connect.
   */
  readonly refresh: Effect.Effect<void>;
  /**
   * Keeps the account's keys (`AccountKey.derive` of its root key), as after unlocking, a demo
   * sign-in or `Keys.init`, if the server's `records` chain from the device's pin to them, else
   * fails `Untrusted` (`Keyring.unlock`), opens what waited and sends the `Seal`s that waited. The
   * keys `reviewed` named lift a rejoin's hold. The keys it holds already change nothing.
   */
  readonly unlock: (
    keys: AccountKey.Keys,
    records: ReadonlyArray<AccountKey.Record>,
  ) => Effect.Effect<void, Ports.SecretsUnavailable | E2ee.Untrusted | SqlError.SqlError>;
  /**
   * The keys of the root key the device holds at `generation`, or `None` while it holds none or
   * keeps another generation. The engine derives them once and keeps them (`Keyring.account`), so
   * a caller that needs these keys asks here rather than deriving them again.
   */
  readonly accountKeys: (generation: number) => Effect.Effect<Option.Option<AccountKey.Keys>>;
  /**
   * Fetches the device's own seal (`Options.ownSeal`) and unlocks with the renewed root key it
   * holds, if that reaches `generation`. Answers whether it did.
   */
  readonly renewTo: (generation: number) => Effect.Effect<boolean, SqlError.SqlError>;
  /**
   * A renewal of the account's root key to `keys`, whose new `record` signs it: the key boxes that
   * open the next key epoch of every sealed space, and the box each space's older keys came from
   * (`Keyring.rekey`). `None` while a space's older keys aren't all current.
   */
  readonly renewal: (
    keys: AccountKey.Keys,
    record: AccountKey.Record,
  ) => Effect.Effect<Option.Option<Keyring.Renewal>, SqlError.SqlError>;
  /**
   * Whether every space arrived whole. After a restore of the server, one waits for its snapshot,
   * and its keys don't count until then.
   */
  readonly arrived: Effect.Effect<boolean, SqlError.SqlError>;
  /** Whether a row arrived that the device can't open, for lack of the space's current key. */
  readonly unopened: Effect.Effect<boolean, SqlError.SqlError>;
  /**
   * After the server took a renewal to `keys`, keeps the epoch keys of its `boxes`, so nothing new
   * seals under an older epoch before the boxes come back in a pull (`Keyring.opened`).
   */
  readonly opened: (
    boxes: ReadonlyArray<SpaceKey.KeyBox>,
    keys: AccountKey.Keys,
    record: AccountKey.Record,
  ) => Effect.Effect<void, SqlError.SqlError>;
  /**
   * Keeps renewals of the account's root key the server took, from a renewal's answer or from the
   * device's own seal, to send again once a restore of the server took them back (`Keyring.keep`).
   */
  readonly keep: (
    operations: ReadonlyArray<Keyring.KeptOperation>,
  ) => Effect.Effect<void, SqlError.SqlError>;
  /**
   * Keeps the renewals the server hands out with the device's own seal, once per generation and
   * engine: a device that unlocked after a renewal, or renewed on an older build, has none yet. No
   * answer changes nothing, and the next call asks again.
   */
  readonly keepServed: Effect.Effect<void, SqlError.SqlError>;
  /** The kept renewals that made generations above `newest`, the server's newest, oldest first. */
  readonly toResend: (
    newest: number,
  ) => Effect.Effect<ReadonlyArray<Keyring.KeptOperation>, SqlError.SqlError>;
  /**
   * On a device that rejoined the server's chain, names `record`, the renewal the student's review
   * is about to send: once `unlock` installs its keys, sealed commands go out again (`Rejoin`).
   */
  readonly reviewed: (record: AccountKey.Record) => Effect.Effect<void, SqlError.SqlError>;
  /**
   * One round of push and pull over a connection. The connection supervisor runs it after each
   * connect and after pokes; a second round waits for the first.
   */
  readonly replicate: (
    remote: Replication.Remote,
  ) => Effect.Effect<Replication.Outcome, Replication.Disconnected | SqlError.SqlError>;
}

export class Service extends Context.Service<Service, Interface>()(
  "@stu/sync/client/SyncClient/Service",
) {}

/** The `Reactivity` keys of the engine's own queries. Synced tables use their names as keys. */
export const keys = DeviceSchema.keys;

/** The device's refused commands, oldest first. */
export const refusals: SyncQuery.SyncQuery<
  void,
  ReadonlyArray<Outbox.Rejected>,
  SqlError.SqlError
> = {
  keys: [keys.refusals],
  run: () => Outbox.rejected,
};

/** What a command of this device took away unseen on another device's rows, oldest first. */
export const replaced: SyncQuery.SyncQuery<
  void,
  ReadonlyArray<Replaced.Kept>,
  SqlError.SqlError
> = {
  keys: [keys.replaced],
  run: () => Replaced.list,
};

/** The commands waiting for the server, oldest first, as the Sync Lab lists them. */
export const pending: SyncQuery.SyncQuery<
  void,
  ReadonlyArray<Outbox.Command>,
  SqlError.SqlError
> = {
  keys: [keys.outbox],
  run: () => Outbox.pending,
};

/**
 * The commands waiting for the server, oldest first, and the client id they go out under. A
 * renumber after `Sync.ClientUnknown` gives them a new client id and numbers them from 1 again,
 * so mutation ids compare only under one client id, and both are read in one transaction.
 */
export const outbox: SyncQuery.SyncQuery<
  void,
  { readonly clientId: string; readonly commands: ReadonlyArray<Outbox.Command> },
  SqlError.SqlError
> = {
  keys: [keys.outbox],
  run: () =>
    Effect.flatMap(SqlClient.SqlClient, (sql) =>
      sql.withTransaction(
        Effect.all(
          {
            clientId: Effect.map(Outbox.meta, (meta) => meta.clientId),
            commands: Outbox.pending,
          },
          { concurrency: 1 },
        ),
      ),
    ),
};

/** A space the account reads, and when the device last pulled ("zuletzt synchronisiert"). */
export const SyncedSpace = Schema.Struct({
  id: Schema.String,
  kind: Schema.String,
  role: Schema.String,
  /** The device's cursor in the space, `null` until its first patch. */
  version: Schema.NullOr(Ids.Version),
  syncedAt: Schema.NullOr(Schema.DateTimeUtcFromMillis),
  /**
   * The space's first rows are still arriving: the device never held it whole, unlike during a
   * later snapshot, as after a restore of the server. Until then it holds only the oldest rows, so
   * a row it lacks may yet come.
   */
  arriving: Schema.BooleanFromBit,
});

const decodeSynced = Schema.decodeUnknownEffect(Schema.Array(SyncedSpace));

/** The spaces the account reads as of the last pull, apart from the connection's state. */
export const spaces: SyncQuery.SyncQuery<
  void,
  ReadonlyArray<typeof SyncedSpace.Type>,
  SqlError.SqlError | Schema.SchemaError
> = {
  keys: [keys.spaces],
  run: () =>
    Effect.flatMap(SqlClient.SqlClient, (sql) =>
      Effect.flatMap(
        sql`
          select id, kind, role, version, synced_at as "syncedAt",
            (synced_at is null and first_synced_at is null) as arriving
          from sync_space order by id
        `,
        decodeSynced,
      ),
    ),
};

/**
 * The hold of a device that rejoined the server's chain, while it stands, with the renewals the
 * device kept on the chain it left: until the student's review renews, nothing sealed leaves.
 */
export const rejoined: SyncQuery.SyncQuery<
  void,
  Option.Option<{ readonly kept: ReadonlyArray<Rejoin.Kept> }>,
  SqlError.SqlError
> = {
  keys: [keys.rejoin],
  run: () => Rejoin.hold,
};

/**
 * Whether a pull has listed the account's spaces, as the first page of the device's first pull
 * does. Until then, an empty `spaces` says nothing about the account.
 */
export const listed: SyncQuery.SyncQuery<void, boolean, SqlError.SqlError> = {
  keys: [keys.spaces],
  run: () => Effect.map(Outbox.meta, (meta) => meta.syncEpoch !== null),
};

/**
 * Whether the device holds row `id` of `space` sealed as it arrived, waiting for its key or for an
 * update that opens its format. Its opening invalidates its table, so a query that reads that table
 * runs again then.
 */
export const parked = (space: string, id: string) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    Effect.map(
      sql`
        select 1 from sync_sealed_row where space = ${space} and id = ${id} and tbl is null limit 1
      `,
      (rows) => rows.length > 0,
    ),
  );

const isId = Schema.is(Ids.Id);

/** Fails with the server's refusal for a command past a bound of `Bounds`. */
const withinBounds = (command: Command.Any) =>
  Option.match(Bounds.refusalOf(command), {
    onNone: () => Effect.void,
    onSome: Effect.fail,
  });

const encodeRevoked = Schema.encodeEffect(Protocol.DeviceRevoked);

const encodeRefusal = Schema.encodeEffect(Refusal.Device);

const SpaceRow = Schema.Struct({
  id: Schema.String,
  kind: Schema.String,
  role: Schema.String,
  restored: Schema.BooleanFromBit,
});

const decodeSpaces = Schema.decodeUnknownEffect(Schema.Array(SpaceRow));

/** Each of `spaces` that the device knows, with the account's role. */
const knownSpaces = Effect.fnUntraced(function* (spaces: ReadonlyArray<string>) {
  const sql = yield* SqlClient.SqlClient;

  if (spaces.length === 0) return new Map<string, typeof SpaceRow.Type>();

  const rows = yield* Effect.orDie(
    decodeSpaces(
      yield* sql`
        select id, kind, role, restored from sync_space where ${sql.in("id", spaces)}
      `,
    ),
  );

  return new Map(rows.map((row) => [row.id, row]));
});

export interface Options {
  /** `Supervisor.Options.pullEvery`, by default `Supervisor.pullEvery`. */
  readonly pullEvery?: Duration.Duration;
  /**
   * Fetches the device's own seal, which a pulled box of the account's newer generation asks for.
   * Without it, such a box waits until `unlock` brings that generation's root key.
   */
  readonly ownSeal?: Effect.Effect<Option.Option<Keyring.OwnSeal>>;
  /**
   * Which files the device downloads by itself: `all` its rows name, by default, or only those
   * `opened` by a screen, on a public computer, which keeps them in memory.
   */
  readonly downloads?: Transfers.Downloads;
  /** Runs each time the device refuses a command for a blob it lost (`Refusal.BlobLost`), a bug. */
  readonly blobLost?: Effect.Effect<void>;
}

export const make = Effect.fnUntraced(function* (
  definition: Sync.Definition,
  options: Options = {},
) {
  yield* Sync.validate(definition).pipe(Effect.fromResult, Effect.orDie);
  const sql = yield* SqlClient.SqlClient;
  const reactivity = yield* Reactivity.Reactivity;
  const actor = (yield* Ports.Session).accountId;

  const envelope = SealedRow.Envelope.make({
    format: SealedRow.format,
    suite: CryptoSuite.id,
    keyEpoch: 0,
    author: actor,
  });

  /** Tells the supervisor that a command waits. */
  const writes = yield* PubSub.sliding<void>(1);
  const refreshes = yield* Queue.unbounded<Deferred.Deferred<Option.Option<Supervisor.Progress>>>();
  const progress = yield* SubscriptionRef.make(Supervisor.noProgress);
  // A closed engine answers no refresh, so a refresh ends when it closes.
  const closed = yield* Deferred.make<void>();
  yield* Effect.addFinalizer(() => Deferred.succeed(closed, undefined));
  const offline = yield* SubscriptionRef.make(false);
  const secrets = yield* Ports.DeviceSecrets;
  const suite = yield* CryptoSuite.Service;
  const keyring = yield* Keyring.make(actor);

  const withSuite = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.provideService(effect, CryptoSuite.Service, suite);

  const opener: Rebase.Opener = {
    openBox: (space, data) => withSuite(keyring.openBox(space, data)),
    openRows: (rows) => withSuite(keyring.openRows(rows)),
  };

  const transport = yield* Ports.Transport;
  const lifecycle = yield* Ports.Lifecycle;
  const session = yield* Ports.Session;

  yield* Outbox.start(yield* Ids.random);

  const status = yield* SubscriptionRef.make<Status>({
    connection: "offline",
    pushing: false,
    pulling: false,
    waiting: yield* Outbox.waiting,
    updateRequired: Option.none(),
    held: Option.none(),
    revoked: false,
    behind: false,
  });

  /**
   * The `confirmed` handles of commands the server hasn't settled, by client id and mutation id. A
   * command whose transaction rolled back leaves its handle behind until the next takes its id.
   */
  const waiters = new Map<
    string,
    { readonly mutationId: number; readonly deferred: Deferred.Deferred<void, Rejected> }
  >();

  const waiterKey = (clientId: string, mutationId: number) => `${mutationId} ${clientId}`;

  /**
   * Runs the commands in order and queues them, inside the caller's transaction, as the server would
   * take them: spaces the device knows, a mutator that succeeds, a role that may write each row
   * (`Sync.mayWrite`). What they share is read once, so the time per command doesn't grow with their
   * number. `onRun` hears each command before it runs, so its caller knows which was refused.
   */
  const queue = Effect.fnUntraced(function* <E>(
    commands: Arr.NonEmptyReadonlyArray<Bound<E>>,
    onRun?: (command: Bound<E>) => void,
  ) {
    const at = yield* Clock.currentTimeMillis;
    const { lastMutationId } = yield* Outbox.meta;
    const blobs = commands.flatMap((each) => each.blobs);
    const spaces = yield* knownSpaces([...new Set(commands.flatMap((each) => each.spaces))]);
    /** The commands of this call that ran so far. */
    const writers = Outbox.noWriters();
    const tables = new Set<string>([keys.outbox]);

    const run = Effect.fnUntraced(function* (command: Bound<E>, index: number) {
      const { mutator, version, args } = command;
      onRun?.(command);

      if (!command.spaces.every(isId)) {
        return yield* Refusal.InvalidArgs.make({ mutator: mutator.name, version });
      }

      const mutationId = lastMutationId + index + 1;
      const entry = { name: mutator.name, version, args, at, mode: mutator.mode };

      // The server checks a command's bounds before anything else. A readable command's bounds
      // cover its arguments. A sealed command's cover the rows its run writes, so they wait for it.
      if (entry.mode === "Mutate") yield* withinBounds(Outbox.asMutate({ ...entry, mutationId }));

      for (const space of command.spaces) {
        if (!spaces.has(space)) return yield* Refusal.NotMember.make({ space });
      }

      const { tx, written } = yield* SqliteTx.tracked({ actor, writes: mutator.writes });
      yield* Effect.provideService(command.run, Tx.Service, tx);
      const rows = written();

      for (const row of rows) {
        const space = command.spaces.includes(row.space) ? spaces.get(row.space) : undefined;

        if (space === undefined) {
          return yield* Effect.die(`${mutator.name} wrote ${row.space}, which it doesn't declare`);
        }

        if (!Sync.mayWrite(definition, space.role, space.kind, row.table)) {
          return yield* Refusal.NotAllowed.make({ space: row.space });
        }

        tables.add(row.table);
      }

      if (entry.mode === "Mutate") {
        return command.blobs.length === 0
          ? { ...entry, writes: null, saw: null, lost: null }
          : yield* Effect.die(`${mutator.name} writes readable rows, which hold no blobs`);
      }

      // A sealed command keeps its rows as drafts for the push, which seals them. The server checks
      // the bounds on their number and ids first and the size of each sealed row later.
      const writes = yield* Sealing.drafts(definition, rows, writers);

      yield* withinBounds(
        Command.Seal.make({
          mutationId,
          at: DateTime.makeUnsafe(at),
          writes: writes.map(({ space, id, base, data }) => ({
            space,
            id,
            base,
            envelope: data === null ? envelope : Sealing.listing(envelope, data),
            ct: null,
          })),
          boxes: [],
          links: [],
        }),
      );

      const large = writes.find(Sealing.tooLarge);

      if (large !== undefined) {
        return yield* Refusal.TooLarge.make({ space: large.space, id: large.id });
      }

      if (BlobCache.unnamed(command.blobs, writes) !== undefined) {
        return yield* Effect.die(`${mutator.name} put a new blob into none of its rows`);
      }

      writers.wrote(mutationId, writes);

      // What the student sees may be newer than what comes back (`Outbox.restore`).
      const saw = command.spaces.some((space) => spaces.get(space)?.restored === true)
        ? null
        : yield* Replaced.saw(definition, rows, command.seen);

      const lost =
        saw === null || command.seen === undefined
          ? []
          : yield* Replaced.lost(definition, saw, [], rows);

      return { ...entry, writes, saw, lost: lost.length === 0 ? null : lost };
    });

    const ran = yield* Effect.forEach(commands, run, { concurrency: 1 });

    if (blobs.length > 0) {
      for (const blob of blobs) yield* BlobCache.keep(blob, "made");
      tables.add(keys.blobs);
    }

    // A row the call wrote first may follow an earlier command that still waits. One search of the
    // outbox finds those for the whole call, before the call's own commands are in it.
    const earlier = yield* Outbox.writers(ran.flatMap((each) => each.writes ?? []));

    const entries = ran.map((each) => ({
      ...each,
      writes: each.writes?.map((draft) => Sealing.after(draft, earlier)) ?? null,
      failure: null,
      sealed: null,
      refused: null,
    }));

    const { clientId, first } = yield* Outbox.append(entries);

    const mutations = Arr.map(commands, (_, index): Mutation => {
      const mutationId = first + index;
      const deferred = Deferred.makeUnsafe<void, Rejected>();
      waiters.set(waiterKey(clientId, mutationId), { mutationId, deferred });

      return { mutationId, confirmed: Deferred.await(deferred) };
    });

    return { mutations, tables };
  });

  /**
   * Runs `effect` in one transaction, invalidates the tables it returns in one call, and reports
   * how many commands wait. The tables come back as a value: the transaction's `Reactivity` defers
   * each `invalidate` to after the commit, one call each and outside any `withBatch`, and the
   * engine's own instance would fire mid-transaction. A returned value refreshes once, afterwards.
   */
  const commit = <A extends { readonly tables: Iterable<string> }, E>(
    effect: Effect.Effect<A, E, SqlClient.SqlClient>,
  ) =>
    sql
      .withTransaction(
        Effect.provideService(
          Effect.zipWith(effect, Outbox.waiting, (result, waiting) => ({ result, waiting })),
          SqlClient.SqlClient,
          sql,
        ),
      )
      .pipe(
        Effect.tap(({ result }) => reactivity.invalidate([...new Set(result.tables)])),
        Effect.tap(({ waiting }) =>
          SubscriptionRef.update(status, (current) => ({ ...current, waiting })),
        ),
        Effect.map(({ result }) => result),
      );

  /** Completes the `confirmed` handles of the commands a pull settled. */
  const settled = Effect.fn("SyncClient.settled")(function* (settled: Outbox.Settled) {
    const take = (mutationId: number) => {
      const key = waiterKey(settled.clientId, mutationId);
      const waiter = waiters.get(key);
      waiters.delete(key);

      return waiter;
    };

    for (const mutationId of settled.applied) {
      const waiter = take(mutationId);

      if (waiter !== undefined) yield* Deferred.succeed(waiter.deferred, undefined);
    }

    for (const { mutationId, reason } of settled.refused) {
      const waiter = take(mutationId);

      if (waiter !== undefined) {
        yield* Deferred.fail(waiter.deferred, Rejected.make({ mutationId, reason }));
      }
    }
  });

  /** Moves the handles of a renumbered outbox to the commands' new ids. */
  const renumbered = (renumbered: Replication.Renumbered) =>
    Effect.sync(() => {
      for (const [from, to] of renumbered.ids) {
        const waiter = waiters.get(waiterKey(renumbered.from, from));

        if (waiter === undefined) continue;
        waiters.delete(waiterKey(renumbered.from, from));
        waiters.set(waiterKey(renumbered.to, to), { mutationId: to, deferred: waiter.deferred });
      }
    });

  /**
   * Another device removed this one: its keys, data and outbox go, and the device starts over
   * under a new client id, so the account can sign in on it again. While a secret stays behind,
   * the old client id stays too, and the next pull wipes again.
   */
  const wipe = Effect.gen(function* () {
    const removed = yield* Effect.forEach(
      Ports.SecretName.literals,
      (name) =>
        secrets.remove(name).pipe(
          Effect.as(true),
          Effect.catchTags({
            "DeviceSecrets.SecretsUnavailable": () =>
              Effect.as(
                Effect.logWarning("A secret stayed on the device after the wipe", { secret: name }),
                false,
              ),
          }),
        ),
      { concurrency: 1 },
    );

    yield* keyring.forget;
    const clientId = yield* Effect.provideService(Ids.random, CryptoSuite.Service, suite);

    yield* commit(
      Effect.gen(function* () {
        yield* Rebase.clear;
        yield* Outbox.clear;

        if (removed.every(Boolean)) yield* Outbox.reset(clientId);

        return {
          tables: [...definition.tables.map((table) => table.name), ...Object.values(keys)],
        };
      }),
    );

    const reason = yield* Protocol.DeviceRevoked.make().pipe(encodeRevoked, Effect.orDie);

    for (const { mutationId, deferred } of waiters.values()) {
      yield* Deferred.fail(deferred, Rejected.make({ mutationId, reason }));
    }

    waiters.clear();
    yield* SubscriptionRef.update(status, (current) => ({ ...current, revoked: true }));
  });

  /** Opens the boxes and rows that waited in every space, and replays the outbox on them. */
  const reopenAll = commit(
    Effect.gen(function* () {
      const tables = new Set<string>();
      const known = yield* sql<{ readonly id: string }>`select id from sync_space`;

      for (const { id } of known) {
        for (const table of yield* Rebase.reopen(opener, id)) tables.add(table);
      }

      return { tables: [...tables, ...(yield* Rebase.replay(definition, actor))] };
    }),
  );

  // A keychain that refuses the pin leaves the install done: the engine's own floor guards it, and
  // the next unlock of these keys, as the next reconcile does, pins them again.
  const pin = (keys: AccountKey.Keys) =>
    withSuite(keyring.pin(keys)).pipe(
      Effect.catchTags({
        "DeviceSecrets.SecretsUnavailable": () => Effect.logWarning("The key pin couldn't be kept"),
      }),
    );

  const unlock = Effect.fn("SyncClient.unlock")(function* (
    keys: AccountKey.Keys,
    records: ReadonlyArray<AccountKey.Record>,
  ) {
    const held = yield* withSuite(keyring.account);

    const [stored] = yield* sql<{ readonly key_generation: number }>`
      select key_generation from sync_meta where id = 1
    `;

    // An install that finished changes nothing but the pin, which a build before pins never
    // wrote; one a crash or a failed write cut short runs again.
    const installed =
      Option.exists(held, (own) => AccountKey.matches(keys, own.record)) &&
      stored?.key_generation === keys.generation;

    if (installed) return yield* pin(keys);

    // A newer root key drops the epoch-0 keys this device made for spaces nobody opened yet: an
    // older generation boxed them, and a server that kept such a box opens it with that key. One
    // transaction with the install, which also writes the generation, so no seal falls between,
    // and lifts the hold if these are the keys the student's review renewed to.
    const { kept, released } = yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`
          delete from sync_space_key where made_here = 1
            and coalesce((select key_generation from sync_meta where id = 1), 0) < ${keys.generation}
        `;
        const installed = yield* withSuite(keyring.unlock(keys, records));

        return { kept: installed, released: installed ? yield* Rejoin.release(keys) : false };
      }).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
    );

    if (released) yield* reactivity.invalidate([DeviceSchema.keys.rejoin]);

    // The generation is durable now, so the pin may name it.
    if (kept) yield* pin(keys);
    yield* SubscriptionRef.update(status, (current) => ({ ...current, behind: false }));
    yield* reopenAll;

    // Sealed commands that waited for a key can go out now.
    yield* PubSub.publish(writes, undefined);
  });

  const accountKeys = Effect.fn("SyncClient.accountKeys")(function* (generation: number) {
    if (!Option.contains(yield* keyring.generation, generation)) {
      return Option.none<AccountKey.Keys>();
    }

    // A renewal can land between the two reads, so the keys' own generation decides.
    return Option.filter(
      Option.map(yield* withSuite(keyring.account), (own) => own.keys),
      (keys) => keys.generation === generation,
    );
  });

  /**
   * Picks up the account's keys at `generation` from the device's own seal. A generation at or below
   * the device's own means the server lost newer key records, which a seal can't bring back: the
   * device's records need publishing again, and the push asks again each round until they are.
   */
  const renewTo = Effect.fn("SyncClient.renewTo")(
    function* (generation: number) {
      const own = yield* keyring.generation;

      if (Option.isSome(own) && generation <= own.value) {
        yield* Effect.logWarning("The server holds an older key generation than this device", {
          server: generation,
          device: own.value,
        });

        return false;
      }

      if (options.ownSeal === undefined) return false;
      const fetched = yield* options.ownSeal;

      if (Option.isNone(fetched)) return false;
      const keys = yield* withSuite(keyring.renewed(fetched.value));

      if (Option.isNone(keys) || keys.value.generation < generation) return false;

      // Before the key: a device that stops in between asks for its seal again only while it is
      // behind.
      yield* Keyring.keep(fetched.value.kept, yield* Clock.currentTimeMillis);
      yield* unlock(keys.value, fetched.value.records);

      return true;
    },
    Effect.provideService(SqlClient.SqlClient, sql),
    // A keychain that can't take the key now leaves the device behind until the next try.
    Effect.catchTags({
      "DeviceSecrets.SecretsUnavailable": () =>
        Effect.as(Effect.logWarning("The renewed root key couldn't be kept"), false),
      "E2ee.Untrusted": () =>
        Effect.as(Effect.logWarning("The renewed root key doesn't chain from the pin"), false),
    }),
  );

  // The newest generation whose renewals this engine got from the server.
  let servedTo = 0;

  const keepServed = Effect.gen(function* () {
    const own = yield* keyring.generation;

    if (Option.isNone(own) || own.value <= servedTo || options.ownSeal === undefined) return;
    const fetched = yield* options.ownSeal;
    const held = yield* withSuite(keyring.account);

    if (Option.isNone(fetched) || Option.isNone(held)) return;

    // The server may have been restored and renewed by another device since the caller looked.
    const { keys } = held.value;
    const served = fetched.value.records.find((record) => record.generation === keys.generation);

    if (served === undefined || !AccountKey.matches(keys, served)) return;
    yield* Keyring.keep(fetched.value.kept, yield* Clock.currentTimeMillis);
    servedTo = own.value;
  }).pipe(
    Effect.withSpan("SyncClient.keepServed"),
    Effect.provideService(SqlClient.SqlClient, sql),
  );

  /**
   * Picks up a renewed root key once a box from the account's newer generation waits: fetches the
   * device's own seal and unlocks with its key. A box that doesn't open yet stays, and opens then.
   */
  const renew = Effect.gen(function* () {
    const own = yield* keyring.generation;

    if (Option.isNone(own)) return;

    const [newest] = yield* sql<{ readonly generation: number | null }>`
      select max(data ->> '$.authorGeneration') as generation from base_row
      where tbl = ${Protocol.keyBoxTable} and data ->> '$.author' = ${actor}
    `;

    const generation = newest?.generation ?? null;

    if (generation !== null && generation > own.value) {
      yield* renewTo(generation);

      // Against the key held now, read inside the status's own update: an unlock that came while
      // the seal was asked for clears `behind` through the same update, before or after this.
      yield* SubscriptionRef.updateEffect(status, (current) =>
        Effect.map(keyring.generation, (now) => ({
          ...current,
          behind: Option.exists(now, (held) => held < generation),
        })),
      );
    }
  }).pipe(Effect.provideService(SqlClient.SqlClient, sql));

  // Whether this engine reopened the boxes since the account's keys became available.
  let boxesRetried = false;

  /**
   * The first time in this engine's life that the account's keys are available, opens the boxes
   * sealed to them that delivered no key yet, as after a start with the keychain locked.
   */
  const retryBoxes = Effect.gen(function* () {
    if (boxesRetried) return;

    const own = yield* keyring.generation;

    if (Option.isNone(own)) return;
    boxesRetried = true;

    const waiting = yield* sql`
      select 1 from base_row as box
      where box.tbl = ${Protocol.keyBoxTable} and box.data ->> '$.recipient' = ${actor}
        and box.data ->> '$.recipientGeneration' = ${own.value}
        and not exists (
          select 1 from sync_key_box as known
          where known.space = box.space and known.key_epoch = box.data ->> '$.keyEpoch'
            and known.signature = box.data ->> '$.signature'
        )
      limit 1
    `;

    if (waiting.length > 0) yield* reopenAll;
  }).pipe(Effect.provideService(SqlClient.SqlClient, sql));

  const renewal: Interface["renewal"] = (keys, record) =>
    withSuite(Keyring.rekey({ keys, record })).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );

  /** Refuses the command that brought a blob the server will never have, and runs the rest again. */
  const refuseBlob = (
    hash: string,
    refusal: Refusal.BlobLost | Refusal.BlobQuotaFull | Refusal.BlobNotAllowed,
  ) =>
    commit(
      Effect.gen(function* () {
        const reason = yield* Effect.orDie(encodeRefusal(refusal));

        const lost = refusal._tag === "SyncClient.BlobLost";

        // Only a full storage has room again once the user deletes something.
        const gone = refusal._tag !== "SyncClient.BlobQuotaFull";
        const came = yield* BlobCache.refuse(hash, reason, gone);

        return {
          tables:
            came === "none" ? [] : [...(yield* Rebase.replay(definition, actor)), keys.outbox],
          isBug: lost && came === "refused",
        };
      }),
    ).pipe(
      Effect.tap(({ isBug }) => (isBug ? (options.blobLost ?? Effect.void) : Effect.void)),
      Effect.andThen(PubSub.publish(writes, undefined)),
      Effect.asVoid,
    );

  const transfers = yield* Transfers.make({
    downloads: options.downloads ?? "all",
    quiet: SubscriptionRef.changes(status).pipe(
      Stream.filter(({ pushing, pulling }) => !pushing && !pulling),
      Stream.runHead,
      Effect.asVoid,
    ),
    uploaded: (hash) =>
      Effect.andThen(BlobCache.uploaded(hash), PubSub.publish(writes, undefined)).pipe(
        Effect.asVoid,
      ),
    refused: (hash, why) =>
      refuseBlob(
        hash,
        why === "quota-full" ? Refusal.BlobQuotaFull.make() : Refusal.BlobNotAllowed.make(),
      ),
    arrived: reactivity.invalidate([keys.blobs]),
  });

  const replication = Replication.make({
    definition,
    actor,
    report: (change) => SubscriptionRef.update(status, (current) => ({ ...current, ...change })),
    commit,
    settled,
    renumbered,
    wipe,
    opener,
    keyring,
    afterPull: retryBoxes.pipe(
      Effect.andThen(renew),
      Effect.andThen(Effect.provideService(BlobCache.sweep, SqlClient.SqlClient, sql)),
    ),
    blobsMissing: Effect.fnUntraced(function* ({ mutationId, hashes }) {
      const lost = yield* sql
        .withTransaction(
          Effect.gen(function* () {
            if (yield* Outbox.forgetSealedAfter(mutationId - 1)) yield* Outbox.setReplayDue(true);

            return yield* BlobCache.missing(hashes);
          }),
        )
        .pipe(Effect.provideService(SqlClient.SqlClient, sql));

      for (const hash of lost) yield* refuseBlob(hash, Refusal.BlobLost.make());

      return lost.length < hashes.length;
    }),
    renewTo,
  });

  // A crash between two pages of a pull left the overlay on older rows.
  yield* replication.replayIfDue;

  // An update may open formats the build before couldn't, and give drafts to `Seal` commands
  // without them: queued by a build without drafts, or whose last run gave no verdict.
  const [started] = yield* sql<{ readonly opened_with: string | null }>`
    select opened_with from sync_meta where id = 1
  `;

  const undrafted = yield* Outbox.undrafted;

  if (started?.opened_with !== Keyring.opens) {
    yield* reopenAll;
    yield* sql`update sync_meta set opened_with = ${Keyring.opens} where id = 1`;
  } else if (undrafted) {
    yield* commit(Effect.map(Rebase.replay(definition, actor), (tables) => ({ tables })));
  }

  yield* retryBoxes;
  yield* BlobCache.sweep;
  const startedAt = yield* Clock.currentTimeMillis;
  yield* Keyring.forgetExpired(startedAt);
  yield* Replaced.prune(definition, startedAt);

  const rounds = yield* Semaphore.make(1);

  const replicate: Interface["replicate"] = (remote) =>
    rounds.withPermit(
      replication
        .round(remote)
        .pipe(
          Effect.ensuring(transfers.wake),
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.provideService(CryptoSuite.Service, suite),
        ),
    );

  /** A call's command, whose mutator must be the definition's. */
  const bound = <E extends { readonly _tag: string }>({ bind }: Call<E>) =>
    Effect.tap(bind, ({ mutator }) =>
      definition.byName.mutators[mutator.mode].get(mutator.name) === mutator
        ? Effect.void
        : Effect.die(`${mutator.name} isn't a mutator of the engine's definition`),
    );

  const allBound = <C extends Call<{ readonly _tag: string }>>(calls: ReadonlyArray<C>) => {
    // A call is a `Call` of its own error, which TypeScript doesn't follow through `infer`.
    // oxlint-disable-next-line anti-slop/no-chained-type-assertions, typescript/no-unsafe-type-assertion -- see above
    const typed = calls as unknown as ReadonlyArray<Call<CallError<C>>>;

    return Effect.forEach(typed, bound, { concurrency: 1 });
  };

  const mutate = Effect.fn("SyncClient.mutate")(function* <
    Args,
    E extends { readonly _tag: string },
    Writes extends ReadonlyArray<Sync.Any>,
  >(mutator: Sync.Mutator<string, Args, E, Writes>, args: Args, options?: CallOptions) {
    const { mutations } = yield* commit(queue([yield* bound(call(mutator, args, options))]));
    yield* PubSub.publish(writes, undefined);

    return Arr.headNonEmpty(mutations);
  });

  /**
   * Queues the commands in one transaction, and files those this device refuses once their form has
   * gone. A refusal rolls the round back, and the next one runs without that command. No savepoints:
   * after SQLite rolls back by itself, as on a full disk, one ends with a defect, and the student
   * would read nothing.
   */
  const queueOrFile = Effect.fnUntraced(function* <E extends { readonly _tag: string }>(
    commands: ReadonlyArray<Bound<E>>,
    { open, entry }: Filing,
  ) {
    const refused = new Map<Bound<E>, Refusal.Reason>();
    // One key and a number each, so the refusals of one call keep its order.
    const key = entry ?? (yield* withSuite(Ids.random));
    let running = commands[0];

    const fileAt = Effect.fnUntraced(function* (command: Bound<E>, reason: Refusal.Reason) {
      const { mutator, version, args, blobs } = command;

      yield* Outbox.file({
        clientId: Outbox.filedAt(mutator.name, key).clientId,
        mutationId: commands.indexOf(command) + 1,
        name: mutator.name,
        version,
        args,
        at: yield* Clock.currentTimeMillis,
        reason,
      });

      for (const blob of blobs) yield* BlobCache.keep(blob, "made");
    });

    const round = Effect.gen(function* () {
      const tables = new Set<string>(refused.size === 0 ? [] : [keys.refusals, keys.blobs]);
      const mutations = new Map<Bound<E>, Mutation>();
      const going = commands.filter((command) => !refused.has(command));

      if (Arr.isReadonlyArrayNonEmpty(going)) {
        const queued = yield* queue(going, (command) => {
          running = command;
        });

        for (const [command, mutation] of Arr.zip(going, queued.mutations)) {
          mutations.set(command, mutation);

          if (entry === undefined) continue;
          const { clientId, mutationId } = Outbox.filedAt(command.mutator.name, entry);

          if (Option.isSome(yield* Outbox.take(clientId, mutationId))) tables.add(keys.refusals);
        }

        for (const table of queued.tables) tables.add(table);
      }

      for (const [command, reason] of refused) yield* fileAt(command, reason);

      return {
        tables,
        answers: commands.map((each) => Option.fromUndefinedOr(mutations.get(each))),
      };
    });

    const settle: Effect.Effect<ReadonlyArray<Option.Option<Mutation>>, MutateError<E>> = commit(
      round,
    ).pipe(
      Effect.map(({ answers }) => answers),
      Effect.catch((error: MutateError<E>) =>
        Effect.gen(function* () {
          if (running === undefined || open(error)) return yield* Effect.fail(error);
          const reason = yield* Sync.verdict(running.mutator, running.version, Cause.fail(error));

          if (Option.isNone(reason)) return yield* Effect.fail(error);
          refused.set(running, reason.value);

          return yield* settle;
        }),
      ),
    );

    const answers = yield* settle;
    yield* PubSub.publish(writes, undefined);

    return answers;
  });

  const mutateOrFile = Effect.fn("SyncClient.mutateOrFile")(function* <
    Args,
    E extends { readonly _tag: string },
    Writes extends ReadonlyArray<Sync.Any>,
  >(mutator: Sync.Mutator<string, Args, E, Writes>, args: Args, filing: Filing) {
    const command = yield* bound(call(mutator, args, { seen: filing.seen }));
    const answers = yield* queueOrFile([command], filing);

    return Option.flatten(Arr.head(answers));
  });

  const mutateAllOrFile = Effect.fn("SyncClient.mutateAllOrFile")(function* <
    C extends Call<{ readonly _tag: string }>,
  >(calls: ReadonlyArray<C>, filing: Pick<Filing, "open">) {
    return yield* queueOrFile(yield* allBound(calls), filing);
  });

  const mutateAll = Effect.fn("SyncClient.mutateAll")(function* <
    C extends Call<{ readonly _tag: string }>,
  >(calls: ReadonlyArray<C>) {
    const commands = yield* allBound(calls);

    if (!Arr.isReadonlyArrayNonEmpty(commands)) return [];
    const { mutations } = yield* commit(queue(commands));
    yield* PubSub.publish(writes, undefined);

    return mutations;
  });

  /** Runs the command `taken` took from the engine's table `key`, unless it was gone. */
  const again = <E>(
    key: string,
    taken: Effect.Effect<
      Option.Option<Pick<Outbox.Command, "name" | "version" | "args">>,
      E,
      SqlClient.SqlClient
    >,
  ) =>
    commit(
      Effect.gen(function* () {
        const command = yield* taken;

        if (Option.isNone(command)) {
          return { mutation: Option.none<Mutation>(), tables: [key, keys.replaced] };
        }

        const { name, version, args } = command.value;
        const { Mutate, Seal } = definition.byName.mutators;
        const mutator = Mutate.get(name) ?? Seal.get(name);

        if (mutator === undefined) return yield* Refusal.UnknownMutator.make({ mutator: name });

        const invocation = yield* Effect.mapError(Sync.invoke(mutator, version, args), () =>
          Refusal.InvalidArgs.make({ mutator: name, version }),
        );

        // The device kept its blobs with the refusal, and an upload that failed starts over.
        const queued = yield* queue([
          { mutator, version, args, ...invocation, blobs: [], seen: undefined },
        ]);

        // The entry may hold other kept values again, as those of one that came back whole.
        const pruned = yield* Replaced.prune(definition, yield* Clock.currentTimeMillis);

        return {
          mutation: Option.some(Arr.headNonEmpty(queued.mutations)),
          tables: [...queued.tables, key, ...(pruned ? [keys.replaced] : [])],
        };
      }),
    ).pipe(
      Effect.map(({ mutation }) => mutation),
      Effect.tap((mutation) =>
        Option.isSome(mutation) ? PubSub.publish(writes, undefined) : Effect.void,
      ),
    );

  const redo: Interface["redo"] = ({ clientId, mutationId }) =>
    again(
      keys.refusals,
      Effect.gen(function* () {
        const refused = Arr.findFirst(
          yield* Outbox.rejected,
          (each) => each.clientId === clientId && each.mutationId === mutationId,
        );

        const whole = Option.flatMap(refused, Restore.wholeOf);

        if (Option.isNone(whole) || (yield* Replaced.entry(whole.value)) === null) {
          return yield* Outbox.take(clientId, mutationId);
        }

        // The entry is back. Run as new, the restore would count the texts it leaves out as seen.
        // Its card takes no newer one's place, which the student hasn't decided about.
        const kept = yield* Replaced.list;

        if (!Option.exists(refused, (each) => waitsForNewer(each, kept))) {
          yield* Replaced.file([whole.value], yield* Clock.currentTimeMillis);
          yield* Outbox.take(clientId, mutationId);
        }

        return Option.none();
      }),
    );

  const restore: Interface["restore"] = (replaced) =>
    again(
      keys.replaced,
      Effect.gen(function* () {
        const now = yield* Replaced.entry(replaced);

        const whole = Arr.findFirst(
          yield* Replaced.list,
          (each) => each.part.length === 0 && Replaced.sameRow(each, replaced),
        );

        const command = ({ space, table, id, part, row }: Replaced.Lost) => ({
          name: Restore.nameOf(table),
          version: 1,
          args: { space, id, part, row },
        });

        // An entry that is back stays as it is and gets the files it lacks (`Restore`), or returns
        // as it is now if another device deletes it first. Its version goes once the entry holds all
        // of it: until then the student decides about the rest.
        if (replaced.part.length === 0 && now !== null) {
          return whole.pipe(
            Option.filter(({ at }) => at === replaced.at),
            Option.map((value) => ({ value, files: Attachments.lacking(now, value.row) })),
            Option.filter(({ files }) => files.length > 0),
            Option.map(({ value, files }) =>
              command({ ...value, row: { ...now, [Attachments.field]: files } }),
            ),
          );
        }

        const taken = yield* Replaced.take(replaced);

        // A deleted entry comes back with its files, which only its own version holds.
        return Option.map(taken, (value) =>
          command({
            ...value,
            row: Option.match(whole, {
              onSome: (deleted) =>
                now === null ? Attachments.joined(value.row, deleted.row) : value.row,
              onNone: () => value.row,
            }),
          }),
        );
      }),
    );

  const forget: Interface["forget"] = (replaced) =>
    Replaced.take(replaced).pipe(
      Effect.andThen(reactivity.invalidate([keys.replaced])),
      Effect.provideService(SqlClient.SqlClient, sql),
    );

  const dismiss: Interface["dismiss"] = (rejected) =>
    Outbox.take(rejected.clientId, rejected.mutationId).pipe(
      Effect.andThen(reactivity.invalidate([keys.refusals])),
      Effect.provideService(SqlClient.SqlClient, sql),
    );

  yield* Supervisor.run({
    connect: (token) =>
      Effect.flatMap(transport.connect(token), (connected) =>
        Supervisor.overRpc(connected, definition.contract),
      ),
    replicate,
    transfer: (blobs) =>
      transfers
        .run(blobs)
        .pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.provideService(CryptoSuite.Service, suite),
        ),
    session,
    lifecycle,
    writes: Stream.fromPubSub(writes),
    refreshes: Stream.fromQueue(refreshes),
    progress,
    offline,
    report: (connection) =>
      SubscriptionRef.update(status, (current) => ({ ...current, connection })),
    outdated: SubscriptionRef.update(status, (current) =>
      Option.isSome(current.updateRequired)
        ? current
        : { ...current, updateRequired: Option.some({ minimum: Option.none() }) },
    ),
    pullEvery: options.pullEvery ?? Supervisor.pullEvery,
  }).pipe(Effect.forkScoped);

  const file = Effect.fn("SyncClient.file")(function* (ref: Attachments.Ref) {
    const ct = yield* Effect.provideService(BlobCache.read(ref.blob), SqlClient.SqlClient, sql);

    if (Option.isNone(ct)) {
      if (transfers.isMissing(ref.blob)) return File.Missing();
      yield* transfers.ask(ref.blob);

      return File.Coming();
    }

    return yield* withSuite(SealedBlob.open(ref.key, ct.value)).pipe(
      Effect.match({
        onSuccess: (bytes) => File.Here({ bytes }),
        onFailure: () => File.Missing(),
      }),
    );
  });

  return Service.of({
    mutate,
    mutateOrFile,
    mutateAllOrFile,
    mutateAll,
    file,
    redo,
    dismiss,
    restore,
    forget,
    replicate,
    unlock,
    accountKeys,
    renewTo,
    renewal,
    arrived: Effect.map(
      Effect.provideService(Rebase.awaitingSnapshot, SqlClient.SqlClient, sql),
      (waiting) => waiting.size === 0,
    ),
    unopened: Effect.provideService(Keyring.unopened, SqlClient.SqlClient, sql),
    opened: (boxes, keys, record) =>
      commit(
        Keyring.opened(boxes, { keys, record }).pipe(
          withSuite,
          Effect.as({ tables: [DeviceSchema.keys.spaces] }),
        ),
      ),
    keep: (operations) =>
      Effect.flatMap(Clock.currentTimeMillis, (now) => Keyring.keep(operations, now)).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      ),
    keepServed,
    toResend: (newest) =>
      Clock.currentTimeMillis.pipe(
        Effect.flatMap(Keyring.forgetExpired),
        Effect.andThen(Keyring.toResend(newest)),
        Effect.provideService(SqlClient.SqlClient, sql),
      ),
    reviewed: (record) =>
      commit(Rejoin.name(record).pipe(Effect.as({ tables: [DeviceSchema.keys.rejoin] }))).pipe(
        Effect.asVoid,
      ),
    setOffline: (latched) => SubscriptionRef.set(offline, latched),
    refresh: Supervisor.refresh(progress, (answer) => Queue.offer(refreshes, answer)).pipe(
      Effect.raceFirst(Deferred.await(closed)),
    ),
    status: { get: SubscriptionRef.get(status), changes: SubscriptionRef.changes(status) },
  });
});

/**
 * The engine for one device database, which dies at start on a definition `Sync.validate`
 * refuses. It keeps nothing outside its scope and the database, so closing the scope at any point
 * is a crash, and a new layer on the same database resumes from there.
 */
export const layer = (definition: Sync.Definition, options?: Options) =>
  Layer.effect(Service, make(definition, options));
