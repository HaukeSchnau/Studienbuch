/**
 * What must hold in every simulated world. Each check returns the violations it found, empty when
 * the invariant holds, so a run collects all of them for its report instead of stopping at one.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { SealedRow } from "@stu/e2ee";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Outbox } from "../client/Outbox.ts";
import { Sealing } from "../client/Sealing.ts";
import { SqliteTx } from "../client/SqliteTx.ts";
import { Sync } from "../definition/Sync.ts";
import { Refusal } from "../protocol/Refusal.ts";
import { CanonicalJson } from "../transaction/CanonicalJson.ts";
import { Tx } from "../transaction/Tx.ts";
import { Leaks } from "./Leaks.ts";

export * as Invariants from "./Invariants.ts";

export type Name =
  | "replay"
  | "gapless"
  | "cursors"
  | "membership"
  | "plaintext"
  | "convergence"
  | "nothing-lost"
  | "exactly-once"
  | "ran-once"
  | "overwrite"
  | "id-clash"
  | "liveness";

export interface Violation {
  readonly invariant: Name;
  /** Where, such as `device a` or `postgres sync_row`. */
  readonly place: string;
  readonly detail: string;
}

const Row = Schema.Struct({
  space: Schema.String,
  tbl: Schema.String,
  id: Schema.String,
  data: Schema.String,
});

type Row = typeof Row.Type;

const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row));

const views = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  return yield* decodeRows(
    yield* sql`select space, tbl, id, data from sync_row_view order by space, tbl, id`,
  );
}).pipe(Effect.orDie);

/** Carries the replayed rows out of the transaction that computed them, which then rolls back. */
class Replayed extends Schema.TaggedError<Replayed, { readonly brand: unique symbol }>()(
  "Invariants.Replayed",
  { shown: Schema.Array(Row), rows: Schema.Array(Row) },
) {}

/**
 * The device's rows as its base rows and its outbox give them: the overlay emptied, then every
 * waiting command run again in order, each in a savepoint, as the engine's rebase does (m1-plan,
 * choice 5). A sealed command not yet sent fails where the rebase refuses it (`Sealing.drafts`),
 * and one the push sent without rows, as its drafts show, has no effect.
 */
const replayed = Effect.fn("Invariants.replayed")(function* (
  definition: Sync.Definition,
  actor: string,
) {
  const sql = yield* SqlClient.SqlClient;

  const rerun = Effect.fn("Invariants.rerun")(function* (command: Outbox.Command) {
    const mutator = definition.byName.mutators[command.mode].get(command.name);
    const drafts = command.failure === null ? (command.writes ?? []) : [];

    if (mutator === undefined || (command.sealed !== null && drafts.length === 0)) return;
    const invocation = yield* Sync.invoke(mutator, command.version, command.args);
    const { tx, written } = yield* SqliteTx.tracked({ actor, writes: mutator.writes });

    yield* Effect.provideService(invocation.run, Tx.Service, tx);

    if (command.mode !== "Seal" || command.sealed !== null) return;
    yield* Sealing.drafts(definition, written(), () => Effect.succeedNone);
  });

  // One transaction, so the engine running beside the check commits nothing between the reads.
  const replay = Effect.gen(function* () {
    const shown = yield* views;

    // A pull replays the outbox on its last page, so between pages it shows the overlay it had.
    if ((yield* Outbox.meta).replayDue) return { shown, expected: shown };
    const commands = yield* Outbox.pending;

    yield* sql`delete from pending_row`;

    for (const command of commands) {
      yield* sql.withTransaction(rerun(command)).pipe(Effect.ignore);
    }

    return yield* Replayed.make({ shown, rows: yield* views });
  });

  return yield* sql.withTransaction(replay).pipe(
    Effect.catchTags({
      "Invariants.Replayed": ({ shown, rows }) => Effect.succeed({ shown, expected: rows }),
    }),
  );
}, Effect.orDie);

const key = (row: Row) => `${row.space} ${row.tbl} ${row.id}`;

const differences = (shown: ReadonlyArray<Row>, expected: ReadonlyArray<Row>) => {
  const want = new Map(expected.map((row) => [key(row), row.data]));
  const have = new Map(shown.map((row) => [key(row), row.data]));

  return [...new Set([...want.keys(), ...have.keys()])].flatMap((row) =>
    want.get(row) === have.get(row)
      ? []
      : [`${row}: shows ${have.get(row) ?? "nothing"}, expected ${want.get(row) ?? "nothing"}`],
  );
};

/** At all times a device's views equal its base rows with its outbox replayed on top. */
export const replay = Effect.fn("Invariants.replay")(function* (
  place: string,
  definition: Sync.Definition,
  actor: string,
) {
  const { shown, expected } = yield* replayed(definition, actor);

  return differences(shown, expected).map((detail): Violation => ({
    invariant: "replay",
    place,
    detail,
  }));
});

/** A device numbers its commands from 1 without gaps, and the outbox holds the unsettled ones. */
export const gapless = Effect.fn("Invariants.gapless")(function* (place: string) {
  // One transaction, so a pull that settles commands can't commit between the two reads.
  const { meta, pending } = yield* Effect.flatMap(SqlClient.SqlClient, (sql) =>
    sql.withTransaction(
      Effect.all({ meta: Outbox.meta, pending: Outbox.pending }, { concurrency: 1 }),
    ),
  );

  const waiting = pending.map((command) => command.mutationId).join(",");

  const expected = Array.from(
    { length: meta.lastMutationId - meta.settledMutationId },
    (_, index) => meta.settledMutationId + index + 1,
  ).join(",");

  const violation: Violation = {
    invariant: "gapless",
    place,
    detail: `outbox ${waiting}, expected ${expected}`,
  };

  return waiting === expected ? [] : [violation];
}, Effect.orDie);

/**
 * A device shows each id of a space under one of the `encrypted` tables at most. The server keeps
 * one row per id for all of them, so a second table's row would replace the first's there.
 */
export const oneTablePerId = Effect.fn("Invariants.oneTablePerId")(function* (
  place: string,
  encrypted: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;

  const shared = yield* sql<{
    readonly space: string;
    readonly id: string;
    readonly tables: string;
  }>`
    select space, id, group_concat(tbl, ', ') as tables from sync_row_view
    where tbl in ${sql.in(encrypted)} group by space, id having count(*) > 1 order by space, id
  `;

  return shared.map((row): Violation => ({
    invariant: "id-clash",
    place,
    detail: `${row.space} ${row.id}: rows of ${row.tables}`,
  }));
}, Effect.orDie);

/** Whether a statement of this database waits for a lock on `sync_row`. */
export const waitingForRows = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql<{ readonly waiting: boolean }>`
    select exists (
      select 1 from pg_locks l join pg_class c on c.oid = l.relation
      where c.relname = 'sync_row' and not l.granted
        and l.database = (select oid from pg_database where datname = current_database())
    ) as waiting
  `;

  return row?.waiting === true;
}).pipe(Effect.orDie);

/** No marker of an encrypted field in any of `tables`, the server's Postgres. */
export const plaintextInPostgres = (tables: ReadonlyArray<Leaks.Table>) =>
  Effect.map(Leaks.scan(tables), (leaks) =>
    leaks.map((leak): Violation => ({
      invariant: "plaintext",
      place: leak.place,
      detail: leak.excerpt,
    })),
  ).pipe(Effect.orDie);

/**
 * No marker in text the server saw: a frame it received, a line it logged, a span it ended. A
 * frame may carry a forged command's markers, so `among` is the honest ones' forms for frames.
 */
export const plaintextIn = (
  place: string,
  text: string,
  among: ReadonlyArray<string> = Leaks.stored,
): ReadonlyArray<Violation> =>
  Leaks.find(place, text, among).map((leak) => ({
    invariant: "plaintext",
    place: leak.place,
    detail: leak.excerpt,
  }));

// At quiescence: every device online, healed and synced until nothing moves.

const BaseRow = Schema.Struct({
  space: Schema.String,
  tbl: Schema.String,
  id: Schema.String,
  version: Schema.Finite,
  data: Schema.String,
});

type BaseRow = typeof BaseRow.Type;

const decodeBaseRows = Schema.decodeUnknownEffect(Schema.Array(BaseRow));

const rowKey = (row: BaseRow) => `${row.space} ${row.tbl} ${row.id}`;

/** A row's version and data, its data in canonical JSON, as Postgres writes `jsonb` with spaces. */
const rowValue = (row: BaseRow) =>
  `v${row.version} ${Result.getOrElse(CanonicalJson.normalize(row.data), () => row.data)}`;

/** A device's readable base rows, as the server sent them: none of the `encrypted` tables. */
export const deviceRows = Effect.fn("Invariants.deviceRows")(function* (
  encrypted: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;

  return yield* decodeBaseRows(
    yield* sql`
      select space, tbl, id, version, data from base_row
      where tbl not in ${sql.in(["", ...encrypted])}
      order by space, tbl, id
    `,
  );
}, Effect.orDie);

const Sealed = Schema.Struct({
  space: Schema.String,
  id: Schema.String,
  version: Schema.Finite,
  /** Its envelope's row format, where the place keeps the envelope. */
  format: Schema.NullOr(Schema.Finite),
  ct: Schema.NullOr(Schema.Uint8Array),
});

type Sealed = typeof Sealed.Type;

const decodeSealed = Schema.decodeUnknownEffect(Schema.Array(Sealed));

/** A sealed row by its version, and by its ciphertext's SHA-256 where the place keeps it. */
const sealedValue = (row: Sealed) =>
  `v${row.version}${row.ct === null ? "" : ` sha256 ${bytesToHex(sha256(row.ct)).slice(0, 16)}`}`;

/** The sealed rows a device holds: an opened one by its version, a parked one with its ciphertext. */
export const deviceSealed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  return yield* decodeSealed(
    yield* sql`
      select space, id, version, envelope ->> '$.format' as format, ct from sync_sealed_row
      order by space, id
    `,
  );
}).pipe(Effect.orDie);

/** The server's live sealed rows in the spaces `account` reads, with their ciphertext. */
export const serverSealed = Effect.fn("Invariants.serverSealed")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;

  return yield* decodeSealed(
    yield* sql`
      select r.space_id as space, r.id, r.version::float8 as version,
        (r.envelope ->> 'format')::float8 as format, r.ct
      from sync_row r join space_member m on m.space_id = r.space_id
      where m.account_id = ${account} and r.tbl = '' and r.ct is not null
      order by r.space_id, r.id
    `,
  );
}, Effect.orDie);

/**
 * Every device holds each sealed row of its account's spaces at the server's version, and opened
 * it, as an opened row keeps no ciphertext to compare. Only a row in a newer format than this
 * build's may stay unopened, and then its ciphertext must hash as the server's does.
 */
export const sealedConverged = (
  place: string,
  shown: ReadonlyArray<Sealed>,
  expected: ReadonlyArray<Sealed>,
): ReadonlyArray<Violation> => {
  const key = (row: Sealed) => `${row.space} ${row.id}`;
  const want = new Map(expected.map((row) => [key(row), row]));
  const have = new Map(shown.map((row) => [key(row), row]));

  return [...new Set([...want.keys(), ...have.keys()])].flatMap((row) => {
    const mine = have.get(row);
    const theirs = want.get(row);

    if (mine?.ct === null && mine.version === theirs?.version) return [];

    const newer =
      mine !== undefined &&
      theirs !== undefined &&
      mine.ct !== null &&
      (mine.format ?? 0) > SealedRow.format &&
      sealedValue(mine) === sealedValue(theirs);

    if (newer) return [];

    const held =
      mine === undefined ? "nothing" : `${sealedValue(mine)}${mine.ct === null ? "" : " unopened"}`;

    return [
      {
        invariant: "convergence",
        place,
        detail: `sealed ${row}: has ${held}, server ${theirs === undefined ? "nothing" : sealedValue(theirs)}`,
      } satisfies Violation,
    ];
  });
};

/** A sealed row a build one format ahead wrote, at the version it wrote. */
export interface Newer {
  readonly space: string;
  readonly id: string;
  readonly version: number;
}

/**
 * A row a newer build wrote stays until a newer build writes it again. A device of this build never
 * read it, so its write would replace content it couldn't see (`SyncClient.Unreadable`).
 */
export const newerKept = Effect.fn("Invariants.newerKept")(function* (rows: ReadonlyArray<Newer>) {
  const sql = yield* SqlClient.SqlClient;
  const found: Array<Violation> = [];

  for (const row of rows) {
    const [now] = yield* sql<{ readonly version: number }>`
      select version::float8 as version from sync_row
      where space_id = ${row.space} and tbl = '' and id = ${row.id}
    `;

    if (now?.version !== row.version) {
      found.push({
        invariant: "overwrite",
        place: "postgres sync_row",
        detail: `${row.space} ${row.id}: a newer build wrote v${row.version}, now ${now === undefined ? "gone" : `v${now.version}`}`,
      });
    }
  }

  return found;
}, Effect.orDie);

/** A device's opened rows of the `encrypted` tables, as its screens read them. */
export const openedRows = Effect.fn("Invariants.openedRows")(function* (
  encrypted: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* decodeBaseRows(
    yield* sql`
      select space, tbl, id, version, data from base_row where tbl in ${sql.in(encrypted)}
      order by space, tbl, id
    `,
  );

  return rows.map((row) => `${rowKey(row)} ${rowValue(row)}`);
}, Effect.orDie);

/**
 * The devices of one account show the same opened rows at rest, version and content. Only devices
 * read them, so this is where a row sealed under a key another device lacks shows.
 */
export const sameOpened = (
  place: string,
  shown: ReadonlyArray<string>,
  other: ReadonlyArray<string>,
): ReadonlyArray<Violation> => {
  const theirs = new Set(other);
  const mine = new Set(shown);

  const differ = [
    ...shown.flatMap((row) => (theirs.has(row) ? [] : [`only the first ${row}`])),
    ...other.flatMap((row) => (mine.has(row) ? [] : [`only the second ${row}`])),
  ];

  return differ.length === 0
    ? []
    : [{ invariant: "convergence", place, detail: `opened rows differ: ${differ.join("; ")}` }];
};

/** The server's live readable rows in the spaces `account` reads, as a pull would send them. */
export const serverRows = Effect.fn("Invariants.serverRows")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;

  return yield* decodeBaseRows(
    yield* sql`
        select r.space_id as space, r.tbl, r.id, r.version::float8 as version,
          r.data::text as data
        from sync_row r join space_member m on m.space_id = r.space_id
        where m.account_id = ${account} and r.tbl <> '' and r.data is not null
        order by r.space_id, r.tbl, r.id
      `,
  );
}, Effect.orDie);

/** Every device holds exactly the server's readable rows of the spaces its account reads. */
export const converged = (
  place: string,
  shown: ReadonlyArray<BaseRow>,
  expected: ReadonlyArray<BaseRow>,
): ReadonlyArray<Violation> => {
  const want = new Map(expected.map((row) => [rowKey(row), rowValue(row)]));
  const have = new Map(shown.map((row) => [rowKey(row), rowValue(row)]));

  return [...new Set([...want.keys(), ...have.keys()])].flatMap((row) =>
    want.get(row) === have.get(row)
      ? []
      : [
          {
            invariant: "convergence",
            place,
            detail: `${row}: has ${have.get(row) ?? "nothing"}, server ${want.get(row) ?? "nothing"}`,
          } satisfies Violation,
        ],
  );
};

const decodeReason = Schema.decodeUnknownEffect(Schema.fromJsonString(Refusal.Reason));

/**
 * A refusal's reason in canonical JSON, tag and fields, which the device and the server must agree
 * on. Postgres writes `jsonb` with spaces, the device without.
 */
const reasonOf = (text: string) =>
  Effect.flatMap(decodeReason(text), (reason) => Effect.fromResult(CanonicalJson.encode(reason)));

/** A command as it reads in canonical JSON: its name, version and arguments. */
const contentOf = (name: string | null, version: number | null, args: Schema.Json) =>
  Effect.map(Effect.fromResult(CanonicalJson.encode(args)), (json) => `${name}@${version} ${json}`);

const decodeArgs = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Json));

/** When the device made a command, which every resend and every new client id keep. */
const madeAt = (at: number) => `made at ${DateTime.formatIso(DateTime.makeUnsafe(at))}`;

/**
 * What a `Seal` says, as far as the server can tell: its rows travel as ciphertext, so the time the
 * device made it tells two commands under one id apart.
 */
const sealed = (at: number) => `a Seal ${madeAt(at)}`;

/**
 * A `Seal` without rows or keys: a device's own refusal, or a replay that found nothing left to
 * write, such as a delete of a row another device deleted first.
 */
const emptySeal = (at: number) => `an empty Seal ${madeAt(at)}`;

/**
 * A device's state at quiescence: its counters, its waiting commands, its refusals' reasons and
 * what the commands it counts as applied said.
 */
export const settledState = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const meta = yield* Outbox.meta;
  const waiting = yield* Outbox.pending;

  const rows = yield* sql<{ readonly mutation_id: number; readonly reason: string }>`
    select mutation_id, reason from sync_rejected_command where client_id = ${meta.clientId}
    order by mutation_id
  `;

  const refused = yield* Effect.forEach(
    rows,
    (row) =>
      Effect.map(reasonOf(row.reason), (reason) => ({ mutationId: row.mutation_id, reason })),
    { concurrency: 1 },
  );

  // Kept for a week, and only the current client id's: renumbering forgets the old one's.
  const settledRows = yield* sql<{
    readonly mutation_id: number;
    readonly name: string;
    readonly version: number;
    readonly args: string;
    readonly at: number;
    readonly mode: string;
  }>`
    select mutation_id, name, version, args, at, mode from sync_settled_command
    order by mutation_id
  `;

  const applied = yield* Effect.forEach(
    settledRows,
    (row) =>
      row.mode === "Seal"
        ? Effect.succeed({ mutationId: row.mutation_id, name: row.name, content: sealed(row.at) })
        : Effect.flatMap(decodeArgs(row.args), (args) =>
            Effect.map(contentOf(row.name, row.version, args), (content) => ({
              mutationId: row.mutation_id,
              name: row.name,
              content,
            })),
          ),
    { concurrency: 1 },
  );

  return { meta, waiting, refused, applied };
}).pipe(
  // One transaction, so a pull can't commit between the reads.
  (state) => Effect.flatMap(SqlClient.SqlClient, (sql) => sql.withTransaction(state)),
  Effect.orDie,
);

export interface Processed {
  readonly mutationId: number;
  /** The refusal's reason in canonical JSON, or `undefined` for an applied command. */
  readonly refused: string | undefined;
  /**
   * What the server read of the command, as `contentOf` writes it. A command whose arguments it
   * couldn't read logs only their hash, and then this names that.
   */
  readonly content: string;
  /**
   * A `Seal` with no rows and no keys: what a device sends to use up the id of a command its own
   * replay refused, which the server can't judge, or of one whose replay wrote nothing. The device
   * shows the first as a refusal and counts the second as applied.
   */
  readonly empty: boolean;
  /** `Compaction` deleted the entry, and this is the copy `Forget` kept. */
  readonly forgotten: boolean;
}

/** The arguments the command log kept, when it could read them. */
const Detail = Schema.fromJsonString(Schema.Struct({ args: Schema.Json }));

const decodeDetail = Schema.decodeUnknownEffect(Detail);

/** What the command log keeps of a `Seal`: the rows and keys it wrote, without their content. */
const SealDetail = Schema.fromJsonString(
  Schema.Struct({ writes: Schema.Array(Schema.Unknown), keys: Schema.Array(Schema.Unknown) }),
);

const decodeSealDetail = Schema.decodeUnknownEffect(SealDetail);

/** A command log entry as the database holds it. */
export interface Entry {
  readonly client_id: string;
  readonly mutation_id: number;
  readonly kind: string;
  readonly name: string | null;
  readonly version: number | null;
  readonly detail: string;
  readonly reason: string | null;
  /** When the device made the command, in epoch milliseconds. */
  readonly at: number;
  /** When the server answered it, in epoch milliseconds. */
  readonly processed_at: number;
}

/** A copy of an entry `Compaction` deleted, and when, in epoch milliseconds. */
export interface Forgotten extends Entry {
  readonly forgotten_at: number;
}

/** Every entry of the command log, by client and mutation id. */
export const entries = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql<Entry>`
    select client_id, mutation_id::float8 as mutation_id, kind, name, version,
      detail::text as detail, reason::text as reason,
      (extract(epoch from at) * 1000)::float8 as at,
      (extract(epoch from processed_at) * 1000)::float8 as processed_at
    from command_log order by client_id, mutation_id
  `;
}).pipe(Effect.orDie);

/** What the server can tell of one entry: its refusal, and what the command said. */
const processed = Effect.fnUntraced(function* (row: Entry, forgotten: boolean) {
  const refused = row.reason === null ? undefined : yield* reasonOf(row.reason);

  if (row.kind === "Seal") {
    const detail = yield* Effect.option(decodeSealDetail(row.detail));

    const empty =
      detail._tag === "Some" && detail.value.writes.length === 0 && detail.value.keys.length === 0;

    return {
      mutationId: row.mutation_id,
      refused,
      content: empty ? emptySeal(row.at) : sealed(row.at),
      empty,
      forgotten,
    } satisfies Processed;
  }

  const detail = yield* Effect.option(decodeDetail(row.detail));

  const content =
    detail._tag === "Some"
      ? yield* contentOf(row.name, row.version, detail.value.args)
      : `${row.name}@${row.version} unreadable ${row.detail}`;

  return {
    mutationId: row.mutation_id,
    refused,
    content,
    empty: false,
    forgotten,
  } satisfies Processed;
});

/**
 * The server's record of one client: each command it processed, what it said and any refusal. The
 * entries `Compaction` deleted count as well, from the copy `forgotten` holds of them.
 */
export const serverLog = Effect.fn("Invariants.serverLog")(function* (
  clientId: string,
  forgotten: ReadonlyArray<Forgotten>,
) {
  const rows = [
    ...forgotten.map((row) => ({ ...row, forgotten: true })),
    ...(yield* entries).map((row) => ({ ...row, forgotten: false })),
  ]
    .filter((row) => row.client_id === clientId)
    .sort((left, right) => left.mutation_id - right.mutation_id);

  return yield* Effect.forEach(rows, (row) => processed(row, row.forgotten), { concurrency: 1 });
}, Effect.orDie);

const decodeOutcomeUnknown = Schema.decodeUnknownOption(
  Schema.fromJsonString(Refusal.OutcomeUnknown),
);

/**
 * Nothing is lost: an empty outbox, each command processed once and in order, applied as the device
 * counts it (only `deletes` may go out empty), and every refusal shown with its reason, but dismissed
 * ones, the device's own verdicts that went out as empty `Seal`s, and forgotten ids it can't know.
 */
export const nothingLost = (
  place: string,
  device: Effect.Success<typeof settledState>,
  log: ReadonlyArray<Processed>,
  dismissed: ReadonlySet<number>,
  deletes: ReadonlySet<string>,
): ReadonlyArray<Violation> => {
  const found: Array<Violation> = [];

  const violation = (detail: string) => {
    found.push({ invariant: "nothing-lost", place, detail });
  };

  if (device.waiting.length > 0) {
    violation(`commands ${device.waiting.map((command) => command.mutationId).join(",")} wait`);
  }

  if (device.meta.replayDue) violation("a replay of the outbox is still due");

  const processed = log.map((entry) => entry.mutationId).join(",");
  const count = device.meta.lastMutationId;
  const expected = Array.from({ length: count }, (_, index) => index + 1).join(",");

  if (processed !== expected) violation(`server processed ${processed}, expected ${expected}`);

  const byId = new Map(log.map((entry) => [entry.mutationId, entry]));

  // Whatever the server did with a command whose record it forgot, the device may show it as not
  // taken. On any other id that verdict is a bug, and the comparison below shows it.
  const unknown = new Set(
    device.refused.flatMap(({ mutationId, reason }) =>
      Option.isSome(decodeOutcomeUnknown(reason)) && byId.get(mutationId)?.forgotten === true
        ? [mutationId]
        : [],
    ),
  );

  for (const { mutationId, name, content } of device.applied) {
    const logged = byId.get(mutationId);
    const wroteNothing = logged?.empty === true && deletes.has(name);

    if (
      logged === undefined ||
      logged.refused !== undefined ||
      (logged.content !== content && !wroteNothing)
    ) {
      violation(
        `#${mutationId} applied as ${content}, server ${logged === undefined ? "has nothing" : logged.refused === undefined ? `applied ${logged.content}` : `refused ${logged.content}`}`,
      );
    }
  }

  const refusedOnServer = log
    .flatMap((entry) =>
      entry.refused === undefined ||
      dismissed.has(entry.mutationId) ||
      unknown.has(entry.mutationId)
        ? []
        : [`${entry.mutationId} ${entry.refused}`],
    )
    .join(", ");

  const ownVerdicts = new Set(
    log.flatMap((entry) => (entry.empty && entry.refused === undefined ? [entry.mutationId] : [])),
  );

  const accounted = new Set(
    [...device.applied, ...device.refused].map(({ mutationId }) => mutationId),
  );

  // The device keeps an applied command a week, which `Forget` skips past.
  for (const mutationId of ownVerdicts) {
    if (
      !accounted.has(mutationId) &&
      !dismissed.has(mutationId) &&
      byId.get(mutationId)?.forgotten !== true
    ) {
      violation(`#${mutationId} went out as an empty Seal, and the device shows no refusal of it`);
    }
  }

  const refusedOnDevice = device.refused
    .flatMap(({ mutationId, reason }) =>
      ownVerdicts.has(mutationId) || unknown.has(mutationId) ? [] : [`${mutationId} ${reason}`],
    )
    .join(", ");

  if (refusedOnServer !== refusedOnDevice) {
    violation(`server refused ${refusedOnServer}, device shows ${refusedOnDevice}`);
  }

  return found;
};

/** A command as the device and the server can both name it: what it says, and when it was made. */
const keyOf = (kind: string, said: Effect.Effect<string>, at: number) =>
  kind === "Seal"
    ? Effect.succeed(`a Seal ${madeAt(at)}`)
    : Effect.map(said, (each) => `${each} ${madeAt(at)}`);

/** A log entry's key, as `keyOf` names it. */
const entryKey = (row: Entry) =>
  keyOf(
    row.kind,
    Effect.map(Effect.option(decodeDetail(row.detail)), (detail) =>
      detail._tag === "Some"
        ? contentOf(row.name, row.version, detail.value.args)
        : Effect.succeed(`${row.name}@${row.version} unreadable ${row.detail}`),
    ).pipe(Effect.flatten, Effect.orDie),
    row.at,
  );

/** A device's command's key, as `keyOf` names it. */
export const commandKey = (command: Outbox.Command) =>
  keyOf(
    command.mode,
    Effect.orDie(contentOf(command.name, command.version, command.args)),
    command.at,
  );

/**
 * Every command a device confirmed as applied is on the server: an entry of one of its `clients`
 * has its key, and was applied or forgotten, which the device decided by its rows. Renumbering drops
 * the device's own history of a client id, so the run keeps the keys the handles confirmed.
 */
export const confirmedOnServer = Effect.fn("Invariants.confirmedOnServer")(function* (
  place: string,
  confirmed: ReadonlyArray<string>,
  clients: ReadonlySet<string>,
  forgotten: ReadonlyArray<Forgotten>,
) {
  const known = new Set<string>();
  const applied = (yield* entries).filter((row) => row.reason === null);

  for (const row of [...forgotten, ...applied]) {
    if (clients.has(row.client_id)) known.add(yield* entryKey(row));
  }

  return confirmed.flatMap((key): Array<Violation> =>
    known.has(key)
      ? []
      : [
          {
            invariant: "nothing-lost",
            place,
            detail: `confirmed as applied, but the server never applied ${key}`,
          },
        ],
  );
}, Effect.orDie);

/**
 * A command whose entry `Compaction` deleted never applies again under another of the device's
 * `clients`: no entry answered after the deletion says the same, made at the same time. The device
 * sends such a command again only when it was made after the server forgot, the rule that keeps an
 * old edit from replacing a newer one (ADR 0040).
 */
export const ranOnce = Effect.fn("Invariants.ranOnce")(function* (
  place: string,
  clients: ReadonlySet<string>,
  forgotten: ReadonlyArray<Forgotten>,
) {
  const mine = (row: Entry) => clients.has(row.client_id) && row.reason === null;
  const found: Array<Violation> = [];
  const applied = [...forgotten, ...(yield* entries)].filter(mine);

  for (const gone of forgotten.filter(mine)) {
    const what = yield* entryKey(gone);

    for (const again of applied) {
      if (again.client_id === gone.client_id || again.processed_at <= gone.forgotten_at) continue;

      if ((yield* entryKey(again)) === what) {
        found.push({
          invariant: "ran-once",
          place,
          detail: `#${gone.mutation_id} of a forgotten client id applied again as #${again.mutation_id}: ${what}`,
        });
      }
    }
  }

  return found;
}, Effect.orDie);

/**
 * A device keeps its client id, so the server applies each of its commands once. A new id has the
 * server apply what the device sends again, which only two different commands under one old id
 * call for: one from before the device's database went back in time, or a forge's.
 */
export const newClient = (place: string, known: string, now: string): Violation => ({
  invariant: "exactly-once",
  place,
  detail: `moved from client ${known} to ${now}, though no restore or forge put two commands under one of its ids`,
});

/**
 * The newest mutation id the server counted under `clientId`, 0 for none. The client's counter,
 * since `Compaction` may have deleted every entry of its log.
 */
export const lastMutationId = Effect.fn("Invariants.lastMutationId")(function* (clientId: string) {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql<{ readonly last: number }>`
    select last_mutation_id::float8 as last from sync_client where id = ${clientId}
  `;

  return row?.last ?? 0;
}, Effect.orDie);

/**
 * A device's cursor covers its rows: no base row is newer than its space's cursor. A pull reads
 * one snapshot, so each page's rows end at the version it reports.
 */
export const cursors = Effect.fn("Invariants.cursors")(function* (place: string) {
  const sql = yield* SqlClient.SqlClient;

  const ahead = yield* sql<{
    readonly space: string;
    readonly newest: number;
    readonly cursor: number | null;
  }>`
    select r.space, max(r.version) as newest, s.version as cursor
    from base_row r join sync_space s on s.id = r.space
    group by r.space, s.version
    having s.version is null or max(r.version) > s.version
    order by r.space
  `;

  return ahead.map((row): Violation => ({
    invariant: "cursors",
    place,
    detail: `${row.space}: a row at ${row.newest}, cursor ${row.cursor ?? "none"}`,
  }));
}, Effect.orDie);

const decodeCourses = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ courses: Schema.Array(Schema.String) })),
);

/**
 * An account reads exactly the course spaces its notebook's choice names under the notebook's
 * school, and none once it left the school. Read in one snapshot, as the grants commit with the
 * choice.
 */
export const courseMembership = Effect.fn("Invariants.courseMembership")(function* (
  account: string,
  notebook: string,
  choice: { readonly table: string; readonly id: string; readonly kind: string },
) {
  const sql = yield* SqlClient.SqlClient;

  const read = Effect.gen(function* () {
    yield* sql`set transaction isolation level repeatable read, read only`;

    const [chosen] = yield* sql<{ readonly data: string; readonly school: string }>`
      select r.data::text as data, n.parent_id as school
      from sync_row r join space n on n.id = r.space_id
      join space_member m on m.space_id = n.parent_id and m.account_id = ${account}
      where r.space_id = ${notebook} and r.tbl = ${choice.table} and r.id = ${choice.id}
        and r.data is not null
    `;

    const courses = chosen === undefined ? [] : (yield* decodeCourses(chosen.data)).courses;

    const expected =
      chosen === undefined || courses.length === 0
        ? []
        : yield* sql<{ readonly id: string }>`
            select id from space
            where parent_id = ${chosen.school} and kind = ${choice.kind}
              and key in ${sql.in(courses)}
            order by id
          `;

    const held = yield* sql<{ readonly id: string }>`
      select s.id from space_member m join space s on s.id = m.space_id
      where m.account_id = ${account} and s.kind = ${choice.kind}
      order by s.id
    `;

    return { expected: expected.map((row) => row.id), held: held.map((row) => row.id) };
  });

  const { expected, held } = yield* sql.withTransaction(read);

  return expected.join(",") === held.join(",")
    ? []
    : [
        {
          invariant: "membership",
          place: `account ${account}`,
          detail: `reads courses ${held.join(",") || "none"}, its choice names ${expected.join(",") || "none"}`,
        } satisfies Violation,
      ];
}, Effect.orDie);

/** The spaces a device knows, with its role in each. */
export const deviceSpaces = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql<{ readonly id: string; readonly role: string }>`
    select id, role from sync_space order by id
  `;

  return rows.map((row) => `${row.id} ${row.role}`);
}).pipe(Effect.orDie);

/** The spaces the server says an account reads, with its role in each. */
export const serverSpaces = Effect.fn("Invariants.serverSpaces")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql<{ readonly id: string; readonly role: string }>`
    select space_id as id, role from space_member where account_id = ${account} order by space_id
  `;

  return rows.map((row) => `${row.id} ${row.role}`);
}, Effect.orDie);

/** A device at rest knows exactly the spaces its account reads. */
export const sameSpaces = (
  place: string,
  shown: ReadonlyArray<string>,
  expected: ReadonlyArray<string>,
): ReadonlyArray<Violation> =>
  shown.join(", ") === expected.join(", ")
    ? []
    : [
        {
          invariant: "convergence",
          place,
          detail: `knows spaces ${shown.join(", ") || "none"}, the server ${expected.join(", ") || "none"}`,
        },
      ];
