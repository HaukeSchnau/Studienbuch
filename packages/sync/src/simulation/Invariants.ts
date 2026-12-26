/**
 * What must hold in every simulated world. Each check returns the violations it found, empty when
 * the invariant holds, so a run collects all of them for its report instead of stopping at one.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { SealedRow } from "@stu/e2ee";
import * as Clock from "effect/Clock";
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
import { Command } from "../protocol/Command.ts";
import { Refusal } from "../protocol/Refusal.ts";
import { CanonicalJson } from "../transaction/CanonicalJson.ts";
import { Tx } from "../transaction/Tx.ts";
import { MemoryBucket } from "../testing/MemoryBucket.ts";
import { Leaks } from "./Leaks.ts";

export * as Invariants from "./Invariants.ts";

export type Name =
  | "replay"
  | "all-or-none"
  | "gapless"
  | "cursors"
  | "membership"
  | "plaintext"
  | "convergence"
  | "nothing-lost"
  | "exactly-once"
  | "at-most-once"
  | "stale-base"
  | "snapshot"
  | "overwrite"
  | "id-clash"
  | "liveness"
  | "content"
  | "lineage"
  | "opened"
  | "padding"
  | "photos"
  | "refusal"
  | "filed"
  | "vanished"
  | "false-card";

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
 * choice 5). A sealed command fails where the rebase refuses it (`Sealing.drafts`), sent or not,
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

    if (command.mode !== "Seal") return;
    yield* Sealing.drafts(definition, written(), Outbox.noWriters());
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

/** A row's JSON as the device shows it, and as the last pull left it, `null` for no row. */
export const shownAndPulled = Effect.fn("Invariants.shownAndPulled")(function* (
  space: string,
  table: string,
  id: string,
) {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql<{ readonly shown: string | null; readonly pulled: string | null }>`
    select
      (select data from sync_row_view where space = ${space} and tbl = ${table} and id = ${id})
        as shown,
      (select data from base_row where space = ${space} and tbl = ${table} and id = ${id})
        as pulled
  `;

  return row ?? { shown: null, pulled: null };
}, Effect.orDie);

/** Whether a statement of this database waits for a lock on `table`. */
export const waitingFor = Effect.fnUntraced(function* (table: "sync_row" | "command_log") {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql<{ readonly waiting: boolean }>`
    select exists (
      select 1 from pg_locks l join pg_class c on c.oid = l.relation
      where c.relname = ${table} and not l.granted
        and l.database = (select oid from pg_database where datname = current_database())
    ) as waiting
  `;

  return row?.waiting === true;
}, Effect.orDie);

/** Whether a transaction of this database waits for another's account or row, not for a table. */
export const waitingForTransaction = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql<{ readonly waiting: boolean }>`
    select exists (
      select 1 from pg_stat_activity where datname = current_database()
        and wait_event_type = 'Lock' and wait_event <> 'relation'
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
const canonical = (json: string) => Result.getOrElse(CanonicalJson.normalize(json), () => json);

const rowValue = (row: BaseRow) => `v${row.version} ${canonical(row.data)}`;

/** What a sealed row holds as a device opens it: its table, and its JSON in canonical form. */
export const content = (table: string, json: string) => `${table} ${canonical(json)}`;

/** The JSON in what {@link content} made of a row of `table`. */
export const contentIn = (table: string, made: string) =>
  made.startsWith(`${table} `) ? made.slice(table.length + 1) : undefined;

/** A device's opened rows: its opened sealed rows, and its base rows of the `encrypted` tables. */
export interface Opened {
  readonly sealed: ReadonlyArray<{
    readonly space: string;
    readonly id: string;
    readonly version: number;
    readonly tbl: string;
  }>;
  readonly base: ReadonlyArray<BaseRow>;
}

/** What a device opened, read in one transaction. */
export const deviceOpened = Effect.fn("Invariants.deviceOpened")(function* (
  encrypted: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;

  const read = Effect.gen(function* () {
    const sealed = yield* sql<Opened["sealed"][number]>`
      select space, id, version, tbl from sync_sealed_row where tbl is not null
      order by space, id
    `;

    const base = yield* decodeBaseRows(
      yield* sql`
        select space, tbl, id, version, data from base_row where tbl in ${sql.in(encrypted)}
        order by space, tbl, id
      `,
    );

    return { sealed, base } satisfies Opened;
  });

  return yield* sql.withTransaction(read);
}, Effect.orDie);

/**
 * A device's opened rows come from what the server sent: each base row of an encrypted table has
 * its sealed row opened at its version, each opened sealed row has its base row, and each holds
 * what a write the server took at that version sealed (`explains`). A row kept from before its
 * space's snapshot, at version 0, holds what it held then. The views on top are `replay`'s.
 */
export const opened = (
  place: string,
  { sealed, base }: Opened,
  explains: (space: string, id: string, version: number, shown: string) => boolean,
): ReadonlyArray<Violation> => {
  const found: Array<Violation> = [];

  const violation = (row: string, detail: string) => {
    found.push({ invariant: "opened", place, detail: `${row}: ${detail}` });
  };

  const bySealed = new Map(sealed.map((row) => [`${row.space} ${row.id}`, row]));
  const byBase = new Set(base.map((row) => `${row.space} ${row.tbl} ${row.id}`));

  for (const row of base) {
    const at = `${row.space} ${row.tbl} ${row.id} v${row.version}`;
    const own = bySealed.get(`${row.space} ${row.id}`);

    if (own?.tbl !== row.tbl || own.version !== row.version) {
      violation(
        at,
        `a base row whose sealed row is ${own === undefined ? "gone" : `${own.tbl} v${own.version}`}`,
      );
    } else if (row.version > 0) {
      const shown = content(row.tbl, row.data);

      if (!explains(row.space, row.id, row.version, shown)) {
        violation(at, `shows ${shown}, which no write the server took there sealed`);
      }
    }
  }

  for (const row of sealed) {
    if (!byBase.has(`${row.space} ${row.tbl} ${row.id}`)) {
      violation(`${row.space} ${row.tbl} ${row.id} v${row.version}`, "opened, without a base row");
    }
  }

  return found;
};

/**
 * Each sealed row the server stores has one of the sizes `SealedRow` pads to, so its size tells
 * no more than its bucket. A row a build one format ahead wrote may pad its own way.
 */
export const padded = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql<{
    readonly space: string;
    readonly id: string;
    readonly version: number;
    readonly length: number;
    readonly format: number | null;
  }>`
    select space_id as space, id, version::float8 as version, length(ct)::float8 as length,
      (envelope ->> 'format')::float8 as format
    from sync_row where tbl = '' and ct is not null order by space_id, id
  `;

  return rows.flatMap((row): Array<Violation> => {
    const padding = row.length - SealedRow.overhead;

    if ((row.format ?? 0) > SealedRow.format || SealedRow.paddedLength(padding - 1) === padding) {
      return [];
    }

    return [
      {
        invariant: "padding",
        place: "postgres sync_row",
        detail: `${row.space} ${row.id} v${row.version}: ${row.length} bytes of ciphertext, not a padded size`,
      },
    ];
  });
}).pipe(Effect.orDie);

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

const Stored = Schema.Struct({
  space: Schema.String,
  id: Schema.String,
  version: Schema.Finite,
  /** Its envelope's row format, where the place keeps the envelope. */
  format: Schema.NullOr(Schema.Finite),
  ct: Schema.NullOr(Schema.Uint8Array),
});

type StoredRow = typeof Stored.Type;

export interface Sealed extends StoredRow {
  /** What it holds where it was opened, as `content` writes it. */
  readonly opened: string | null;
}

/** A sealed row by its version and what it holds, or its ciphertext's SHA-256 where unopened. */
const sealedValue = (row: Sealed) =>
  `v${row.version} ${row.opened ?? (row.ct === null ? "nothing" : `sha256 ${bytesToHex(sha256(row.ct)).slice(0, 16)}`)}`;

const DeviceSealed = Schema.Struct({
  ...Stored.fields,
  tbl: Schema.NullOr(Schema.String),
  data: Schema.NullOr(Schema.String),
});

const decodeDeviceSealed = Schema.decodeUnknownEffect(Schema.Array(DeviceSealed));

/**
 * The sealed rows a device holds: an opened one with what its base row holds, a parked one with its
 * ciphertext.
 */
export const deviceSealed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* decodeDeviceSealed(
    yield* sql`
      select s.space, s.id, s.version, s.envelope ->> '$.format' as format, s.ct, s.tbl, b.data
      from sync_sealed_row s
      left join base_row b on b.space = s.space and b.tbl = s.tbl and b.id = s.id
      order by s.space, s.id
    `,
  );

  return rows.map(({ tbl, data, ...row }): Sealed => ({
    ...row,
    opened: tbl === null ? null : content(tbl, data ?? "no base row"),
  }));
}).pipe(Effect.orDie);

const ServerSealed = Schema.Struct({ ...Stored.fields, envelope: Schema.NullOr(Schema.String) });

const decodeServerSealed = Schema.decodeUnknownEffect(Schema.Array(ServerSealed));

/**
 * The server's live sealed rows in the spaces `account` reads, with their ciphertext and what it
 * holds, as `opens` opens it.
 */
export const serverSealed = Effect.fn("Invariants.serverSealed")(function* (
  account: string,
  opens: (row: {
    readonly space: string;
    readonly id: string;
    readonly envelope: string | null;
    readonly ct: Uint8Array;
  }) => Option.Option<string>,
) {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* decodeServerSealed(
    yield* sql`
      select r.space_id as space, r.id, r.version::float8 as version,
        (r.envelope ->> 'format')::float8 as format, r.ct, r.envelope::text as envelope
      from sync_row r join space_member m on m.space_id = r.space_id
      where m.account_id = ${account} and r.tbl = '' and r.ct is not null
      order by r.space_id, r.id
    `,
  );

  return rows.map(({ envelope, ...row }): Sealed => ({
    ...row,
    opened: row.ct === null ? null : Option.getOrNull(opens({ ...row, envelope, ct: row.ct })),
  }));
}, Effect.orDie);

/**
 * Every device holds each sealed row of its account's spaces at the server's version, opened to
 * what the last write the server took there sealed. Only a row in a newer format than this build's
 * stays unopened, its ciphertext as the server's.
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

    if (mine !== undefined && theirs !== undefined && sealedValue(mine) === sealedValue(theirs)) {
      return [];
    }

    const held =
      mine === undefined
        ? "nothing"
        : `${sealedValue(mine)}${mine.opened === null ? " unopened" : ""}`;

    return [
      {
        invariant: mine?.version === theirs?.version ? "content" : "convergence",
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
 * A refusal's tag, which the device and the server must agree on. The command log keeps no more of
 * it, because a refusal's fields can repeat what the command named.
 */
const reasonOf = (text: string) => Effect.map(decodeReason(text), (reason) => reason._tag);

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
/** What the server's log says of a command made `at` a time that went out without rows. */
export const emptySeal = (at: number) => `an empty Seal ${madeAt(at)}`;

/**
 * A device's state at quiescence: its counters, its waiting commands, its refusals' tags and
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

  // Kept for a week, and only the current client id's: renumbering moves the old one's aside.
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
  /** The refusal's tag, or `undefined` for an applied command. */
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
  /** The server answered so long ago that the device may have dropped its copy. */
  readonly aged: boolean;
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
  const aged = row.processed_at < (yield* Clock.currentTimeMillis) - Outbox.keepSettledFor;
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
      aged,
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
    aged,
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

const outcomeUnknown: Refusal.OutcomeUnknown["_tag"] = "SyncClient.OutcomeUnknown";

/**
 * Nothing is lost: an empty outbox, each command processed once and in order, applied as the device
 * counts it (only `mayWriteNothing` may go out empty), and every refusal shown but dismissed
 * ones, the device's own verdicts that went out as empty `Seal`s, and forgotten ids it can't know.
 */
export const nothingLost = (
  place: string,
  device: Effect.Success<typeof settledState>,
  log: ReadonlyArray<Processed>,
  dismissed: ReadonlySet<number>,
  mayWriteNothing: ReadonlySet<string>,
  /** `emptySeal` of each such command the device made. */
  emptySeals: ReadonlySet<string>,
  /** Waiting commands the device keeps for good, as one that refuses the server's keys does. */
  keeps: ReadonlySet<number> = new Set(),
): ReadonlyArray<Violation> => {
  const found: Array<Violation> = [];

  const violation = (detail: string) => {
    found.push({ invariant: "nothing-lost", place, detail });
  };

  const waiting = device.waiting.filter((command) => !keeps.has(command.mutationId));

  if (waiting.length > 0) {
    violation(`commands ${waiting.map((command) => command.mutationId).join(",")} wait`);
  }

  if (device.meta.replayDue) violation("a replay of the outbox is still due");

  const logged = new Set(log.map((entry) => entry.mutationId));
  const processed = log.map((entry) => entry.mutationId).join(",");
  const count = device.meta.lastMutationId;

  const expected = Array.from({ length: count }, (_, index) => index + 1)
    .filter((id) => !keeps.has(id) || logged.has(id))
    .join(",");

  if (processed !== expected) violation(`server processed ${processed}, expected ${expected}`);

  const byId = new Map(log.map((entry) => [entry.mutationId, entry]));

  // Whatever the server did with a command whose record it forgot, the device may show it as not
  // taken. On any other id that verdict is a bug, and the comparison below shows it.
  const unknown = new Set(
    device.refused.flatMap(({ mutationId, reason }) =>
      reason === outcomeUnknown && byId.get(mutationId)?.forgotten === true ? [mutationId] : [],
    ),
  );

  for (const { mutationId, name, content } of device.applied) {
    const logged = byId.get(mutationId);
    const wroteNothing = logged?.empty === true && mayWriteNothing.has(name);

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

  for (const mutationId of ownVerdicts) {
    const entry = byId.get(mutationId);

    // The device keeps an applied command a week, which `Collect` and `Forget` skip past. A refusal
    // stays until the user dismisses it.
    const droppedEmpty = entry?.aged === true && emptySeals.has(entry.content);

    if (!accounted.has(mutationId) && !dismissed.has(mutationId) && !droppedEmpty) {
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

/**
 * The renewals a device keeps past the server's `newest` generation, oldest first, as stored. It
 * reads the table rather than `Keyring.toResend`, so a broken `toResend` can't blind the check.
 */
export const keptRenewals = Effect.fn("Invariants.keptRenewals")(function* (newest: number) {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql<{ readonly generation: number; readonly operation: string }>`
    select generation, operation from sync_key_operation where generation > ${newest}
    order by generation
  `;

  return yield* Effect.forEach(
    rows,
    (row) =>
      Effect.map(decodeArgs(row.operation), (operation) => ({
        generation: row.generation,
        operation,
      })),
    { concurrency: 1 },
  );
}, Effect.orDie);

/** The `Seal`s with rows the server applied from any of `clients`, by client and mutation id. */
export const sealedBy = Effect.fn("Invariants.sealedBy")(function* (clients: ReadonlySet<string>) {
  const sealed = new Set<string>();

  for (const row of yield* entries) {
    if (row.kind !== "Seal" || row.reason !== null || !clients.has(row.client_id)) continue;
    const detail = yield* Effect.option(decodeSealDetail(row.detail));

    if (Option.exists(detail, (each) => each.writes.length > 0)) {
      sealed.add(`${row.client_id} #${row.mutation_id}`);
    }
  }

  return sealed;
});

/**
 * A device that refuses the server's chain since the last check, or waits for the student's review
 * after it rejoined that chain, sealed nothing in between.
 */
export const sealedWhile = (
  place: string,
  state: "refuses the server's keys" | "waits for the review",
  before: ReadonlySet<string> | undefined,
  now: ReadonlySet<string>,
): ReadonlyArray<Violation> =>
  [...now].flatMap((entry) =>
    before?.has(entry) === true
      ? []
      : [
          {
            invariant: "refusal",
            place,
            detail: `${entry} sealed rows while the device ${state}`,
          } satisfies Violation,
        ],
  );

/** A command as the device and the server can both name it: what it says, and when it was made. */
const keyOf = (kind: string, said: Effect.Effect<string>, at: number) =>
  kind === "Seal"
    ? Effect.succeed(`a Seal ${madeAt(at)}`)
    : Effect.map(said, (each) => `${each} ${madeAt(at)}`);

/** A log entry's key, as `keyOf` names it. */
export const entryKey = (row: Entry) =>
  keyOf(
    row.kind,
    Effect.map(Effect.option(decodeDetail(row.detail)), (detail) =>
      detail._tag === "Some"
        ? contentOf(row.name, row.version, detail.value.args)
        : Effect.succeed(`${row.name}@${row.version} unreadable ${row.detail}`),
    ).pipe(Effect.flatten, Effect.orDie),
    row.at,
  );

/** What names a command on the device and on the server alike. */
type Said = Pick<Outbox.Command, "mode" | "name" | "version" | "args" | "at">;

/** A device's command's key, as `keyOf` names it. */
export const commandKey = (command: Said) =>
  keyOf(
    command.mode,
    Effect.orDie(contentOf(command.name, command.version, command.args)),
    command.at,
  );

const decodeSaid = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      mode: Schema.Literals(["Mutate", "Seal"]),
      name: Schema.String,
      version: Schema.Int,
      args: Schema.fromJsonString(Schema.Json),
      at: Schema.Int,
    }),
  ),
);

/**
 * The keys of the commands the device holds as settled, under its current client id or an earlier
 * one, which it sends again after a restore.
 */
export const settledKeys = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const commands = yield* decodeSaid(
    yield* sql`
      select mode, name, version, args, at from sync_settled_command
      union all
      select mode, name, version, args, at from sync_earlier_command
    `,
  );

  return yield* Effect.forEach(commands, commandKey, { concurrency: 1 });
}).pipe(Effect.orDie);

/** The device's command under `mutationId`, waiting or settled. */
export const madeCommand = Effect.fn("Invariants.madeCommand")(function* (mutationId: number) {
  const sql = yield* SqlClient.SqlClient;

  const [command] = yield* decodeSaid(
    yield* sql`
      select mode, name, version, args, at from sync_outbox where mutation_id = ${mutationId}
      union all
      select mode, name, version, args, at from sync_settled_command where mutation_id = ${mutationId}
    `,
  );

  return Option.fromNullishOr(command);
}, Effect.orDie);

/**
 * Every command a device confirmed as applied is on the server: an entry of one of its `clients`
 * has its key, and was applied or forgotten, which the device decided by its rows. Renumbering drops
 * the device's own history of a client id, so the run keeps the keys the handles confirmed. One a
 * restore of the server lost runs again, and may then be refused: the device shows it, `refused`.
 */
export const confirmedOnServer = Effect.fn("Invariants.confirmedOnServer")(function* (
  place: string,
  confirmed: ReadonlyArray<string>,
  clients: ReadonlySet<string>,
  forgotten: ReadonlyArray<Forgotten>,
  refused: ReadonlySet<string>,
) {
  const known = new Set(refused);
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
 * Each command a device made takes effect at most once, whatever client ids it went under: the
 * server applied no more commands that say the same, made at the same time, than the device made.
 * Entries `Compaction` deleted count from their copies. A command a restore of the server lost may
 * apply again, since the restored log no longer holds it.
 */
export const atMostOnce = Effect.fn("Invariants.atMostOnce")(function* (
  place: string,
  made: ReadonlyMap<string, number>,
  clients: ReadonlySet<string>,
  forgotten: ReadonlyArray<Forgotten>,
) {
  const applied = new Map<string, number>();

  for (const row of [...forgotten, ...(yield* entries)]) {
    if (!clients.has(row.client_id) || row.reason !== null) continue;
    const what = yield* entryKey(row);
    applied.set(what, (applied.get(what) ?? 0) + 1);
  }

  return [...applied].flatMap(([what, times]): Array<Violation> =>
    times > (made.get(what) ?? 0)
      ? [
          {
            invariant: "at-most-once",
            place,
            detail: `applied ${times} times, made ${made.get(what) ?? 0}: ${what}`,
          },
        ]
      : [],
  );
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
 * one snapshot, so each page's rows end at the version it reports. A space whose cursor the device
 * forgot, as after a restore of the server, keeps the rows it had until its snapshot replaces them.
 */
export const cursors = Effect.fn("Invariants.cursors")(function* (place: string) {
  const sql = yield* SqlClient.SqlClient;

  const ahead = yield* sql<{
    readonly space: string;
    readonly newest: number;
    readonly cursor: number;
  }>`
    select r.space, max(r.version) as newest, s.version as cursor
    from base_row r join sync_space s on s.id = r.space
    group by r.space, s.version
    having max(r.version) > s.version
    order by r.space
  `;

  return ahead.map((row): Violation => ({
    invariant: "cursors",
    place,
    detail: `${row.space}: a row at ${row.newest}, cursor ${row.cursor}`,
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

// Around a restore of the server's database.

/** The part of a pull's answer that names the rows it carried. */
const PulledFrame = Schema.TaggedStruct("Exit", {
  exit: Schema.TaggedStruct("Success", {
    value: Schema.Struct({
      patches: Schema.Array(
        Schema.Struct({
          space: Schema.String,
          ops: Schema.Array(Schema.Struct({ id: Schema.String, version: Schema.Finite })),
        }),
      ),
    }),
  }),
});

const decodePulled = Schema.decodeUnknownOption(PulledFrame);

const decodeFrame = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));

/** A row at a version, as a pull's answer carries it and a `Seal`'s base names it. */
const versionKey = (space: string, id: string, version: number) => `${space} ${id} v${version}`;

/** Each row at each version that the answers of pulls in a frame a device received carried. */
export const pulledIn = (text: string): ReadonlyArray<string> => {
  // A frame holds one message or an array of them (`RpcSerialization.json`).
  const messages = Option.match(decodeFrame(text), {
    onNone: () => [],
    onSome: (json) => (Array.isArray(json) ? json : [json]),
  });

  return messages.flatMap((message) =>
    Option.match(decodePulled(message), {
      onNone: () => [],
      onSome: (answer) =>
        answer.exit.value.patches.flatMap((patch) =>
          patch.ops.map((op) => versionKey(patch.space, op.id, op.version)),
        ),
    }),
  );
};

/** What the command log keeps of a `Seal`'s writes: the row and the base it was computed from. */
const SealBases = Schema.fromJsonString(
  Schema.Struct({
    writes: Schema.Array(
      Schema.Struct({ space: Schema.String, id: Schema.String, base: Command.Base }),
    ),
  }),
);

const decodeSealBases = Schema.decodeUnknownEffect(SealBases);

/** The base the logged `Seal` with `detail` named for its write of a row, if it wrote the row. */
export const loggedBase = (detail: string, row: { readonly space: string; readonly id: string }) =>
  Effect.map(Effect.option(decodeSealBases(detail)), (decoded) =>
    Option.flatMap(decoded, ({ writes }) =>
      Option.fromNullishOr(
        writes.find((write) => write.space === row.space && write.id === row.id)?.base,
      ),
    ),
  );

/** One write of a sealed row as the server's history records it. */
export interface Written {
  readonly space: string;
  readonly id: string;
  readonly version: number;
  readonly live: boolean;
  /** The command that wrote it, `null` for the server's own write. */
  readonly client: string | null;
  readonly mutation: number | null;
}

const describeBase = (base: Command.Base) =>
  base._tag === "AtVersion"
    ? `v${base.version}`
    : base._tag === "Absent"
      ? "no row"
      : `#${base.mutationId}'s write`;

/**
 * The server takes a sealed write only over the row its command's base names: that version live,
 * no live row, or the command's own earlier write. `before` is the row just before the write, from
 * the server's history. The rule is stated again here rather than taken from `SealCommand`, so a
 * fault in the server's check can't hide in this one.
 */
export const lineage = (
  written: Written & { readonly client: string; readonly mutation: number },
  base: Option.Option<Command.Base>,
  before: Written | undefined,
): ReadonlyArray<Violation> => {
  const place = "postgres sync_row";
  const row = `${written.space} ${written.id} v${written.version}`;
  const by = `#${written.mutation} of client ${written.client}`;

  if (Option.isNone(base)) {
    return [{ invariant: "lineage", place, detail: `${row}: ${by} logged no write of it` }];
  }

  const held =
    base.value._tag === "AtVersion"
      ? before !== undefined && before.live && before.version === base.value.version
      : base.value._tag === "Absent"
        ? before === undefined || !before.live
        : before?.client === written.client && before.mutation === base.value.mutationId;

  if (held) return [];

  const was =
    before === undefined
      ? "no row"
      : `v${before.version}${before.live ? "" : " deleted"} by ${before.mutation === null ? "the server" : `#${before.mutation} of client ${before.client ?? ""}`}`;

  return [
    {
      invariant: "lineage",
      place,
      detail: `${row}: ${by} wrote it over ${describeBase(base.value)}, but the server held ${was}`,
    },
  ];
};

/**
 * After a restore of the server, a `Seal` the server applied names in each base a row version the
 * device pulled since. A version from before the restore may name another row there now, as the
 * restore rewound the space's versions, and the write would replace it unseen. `restored` holds
 * the entries the restore brought back, and `received` what each client id's device pulled since.
 */
export const basesPulled = Effect.fn("Invariants.basesPulled")(function* (
  restored: ReadonlySet<string>,
  received: (clientId: string) => { readonly place: string; readonly rows: ReadonlySet<string> },
) {
  const found: Array<Violation> = [];

  for (const row of yield* entries) {
    if (row.kind !== "Seal" || row.reason !== null || restored.has(entryId(row))) continue;
    const { place, rows } = received(row.client_id);

    for (const write of (yield* decodeSealBases(row.detail)).writes) {
      if (write.base._tag !== "AtVersion") continue;
      const named = versionKey(write.space, write.id, write.base.version);

      if (!rows.has(named)) {
        found.push({
          invariant: "stale-base",
          place,
          detail: `#${row.mutation_id} wrote ${write.space} ${write.id} over v${write.base.version}, a version it never pulled since the server's restore`,
        });
      }
    }
  }

  return found;
}, Effect.orDie);

/** An entry of the command log by its client and mutation id. */
export const entryId = (row: Pick<Entry, "client_id" | "mutation_id">) =>
  `${row.client_id} ${row.mutation_id}`;

/** A row by its space, table and id (an empty table for a sealed one), and what it holds. */
export type Held = ReadonlyMap<string, string>;

/** The live rows of the spaces `account` reads on the server, readable and sealed. */
export const serverHeld = (account: string) =>
  Effect.map(
    Effect.all([serverRows(account), serverSealed(account, () => Option.none())], {
      concurrency: 1,
    }),
    ([rows, sealed]): Held =>
      new Map([
        ...rows.map((row) => [rowKey(row), rowValue(row)] as const),
        ...sealed.map((row) => [`${row.space}  ${row.id}`, sealedValue(row)] as const),
      ]),
  );

/** A device's base rows, readable and sealed, by key, and the spaces whose snapshot it waits for. */
export interface DeviceHeld {
  readonly rows: ReadonlySet<string>;
  readonly waiting: ReadonlySet<string>;
}

/** What a device holds, read in one transaction. */
export const deviceHeld = Effect.fn("Invariants.deviceHeld")(function* (
  encrypted: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;

  const read = Effect.gen(function* () {
    const rows = yield* deviceRows(encrypted);
    const sealed = yield* deviceSealed;

    const waiting = yield* sql<{ readonly id: string }>`
      select id from sync_space where synced_at is null
    `;

    return {
      rows: new Set([...rows.map(rowKey), ...sealed.map((row) => `${row.space}  ${row.id}`)]),
      waiting: new Set(waiting.map((row) => row.id)),
    } satisfies DeviceHeld;
  });

  return yield* sql.withTransaction(read);
}, Effect.orDie);

/**
 * While a device waits for a space's snapshot, as after a restore of the server, it keeps showing
 * the rows it had there until the snapshot replaces them: none goes while the server kept it
 * unchanged. A snapshot spanning pages would otherwise show a part of the space in between.
 */
export const keptWhileWaiting = (
  place: string,
  before: { readonly device: ReadonlySet<string>; readonly server: Held },
  after: { readonly device: DeviceHeld; readonly server: Held },
): ReadonlyArray<Violation> =>
  [...before.device].flatMap((row): Array<Violation> => {
    const space = row.slice(0, row.indexOf(" "));
    const kept = before.server.get(row);

    if (!after.device.waiting.has(space) || after.device.rows.has(row)) return [];

    if (kept === undefined || after.server.get(row) !== kept) return [];

    return [
      {
        invariant: "snapshot",
        place,
        detail: `${row}: gone while its space waits for a snapshot, though the server kept ${kept.split(" ")[0]}`,
      },
    ];
  });

const DeviceFile = Schema.Struct({
  row: Schema.String,
  hash: Schema.String,
  key: Schema.String,
  ct: Schema.NullOr(Schema.Uint8Array),
});

const decodeDeviceFiles = Schema.decodeUnknownEffect(Schema.Array(DeviceFile));

/** The photos the device's rows name, with the ciphertext it holds of each. */
export const deviceFiles = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  return yield* Effect.orDie(
    decodeDeviceFiles(
      yield* sql`
        select base_row.space || ' ' || base_row.id as row, file.value ->> '$.blob' as hash,
          file.value ->> '$.key' as key, sync_blob.ct
        from base_row, json_each(base_row.data, '$.attachments') as file
        left join sync_blob on sync_blob.hash = file.value ->> '$.blob'
        order by 1, 2
      `,
    ),
  );
}).pipe(Effect.orDie);

export type DeviceFile = typeof DeviceFile.Type;

/** The photos each live row of the account names in its envelope, and whether the bucket has them. */
export const serverFiles = Effect.fn("Invariants.serverFiles")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;
  const { objects } = yield* MemoryBucket.Service;

  const rows = yield* Effect.orDie(sql<{
    readonly row: string;
    readonly hash: string;
    readonly marked: boolean | null;
  }>`
    select r.space_id || ' ' || r.id as row, named.hash,
      (select bool_or(b.unreferenced_since is not null) from blob b where b.hash = named.hash) as marked
    from sync_row r join space_member m on m.space_id = r.space_id,
      jsonb_array_elements_text(r.envelope -> 'blobs') as named(hash)
    where m.account_id = ${account} and r.ct is not null
    order by 1, 2
  `);

  return rows.map(({ row, hash, marked }) => ({ row, hash, marked, held: objects.has(hash) }));
});

/**
 * At rest a device holds every photo its rows name, each opens to what was taken, and the server
 * names the same photos for the same rows, has their objects and marks none for deletion.
 */
export const photos = (
  place: string,
  device: ReadonlyArray<DeviceFile>,
  server: Effect.Success<ReturnType<typeof serverFiles>>,
  /** What each photo the device holds opens to, by hash, and what was taken. */
  opened: ReadonlyMap<string, string>,
  taken: ReadonlyMap<string, string>,
): ReadonlyArray<Violation> => {
  const found: Array<Violation> = [];
  const add = (detail: string) => found.push({ invariant: "photos", place, detail });

  const named = (files: ReadonlyArray<{ readonly row: string; readonly hash: string }>) =>
    files.map(({ row, hash }) => `${row} ${hash.slice(0, 8)}`).sort();

  if (named(device).join("\n") !== named(server).join("\n")) {
    add(`rows name [${named(device).join(", ")}], the server's [${named(server).join(", ")}]`);
  }

  for (const file of device) {
    const photo = file.hash.slice(0, 8);

    if (file.ct === null) add(`lacks ${photo} of ${file.row}`);
    else if (opened.get(file.hash) !== taken.get(file.hash))
      add(`${photo} opens to something else`);
  }

  for (const { hash, held, marked } of server) {
    if (!held) add(`the bucket lacks ${hash.slice(0, 8)}, which a row names`);

    if (marked !== false) add(`${hash.slice(0, 8)} is marked for deletion or has no row`);
  }

  return found;
};
