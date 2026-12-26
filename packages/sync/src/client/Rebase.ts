/**
 * The device's copy of the server and its overlay. `base_row` holds only rows the server sent,
 * and `pending_row` only the effect of the outbox, so after every pull the views show the
 * server's rows plus a replay of the outbox. Every function runs inside the caller's transaction
 * and returns the tables whose rows it changed, which the caller invalidates after the commit.
 */
import type { SpaceKey } from "@stu/e2ee";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";
import { Sync } from "../definition/Sync.ts";
import { Protocol } from "../protocol/Protocol.ts";
import type { Refusal } from "../protocol/Refusal.ts";
import { CanonicalJson } from "../transaction/CanonicalJson.ts";
import { Tx } from "../transaction/Tx.ts";
import { DeviceSchema } from "./DeviceSchema.ts";
import { Keyring } from "./Keyring.ts";
import { Outbox } from "./Outbox.ts";
import { Replaced } from "./Replaced.ts";
import { Sealing } from "./Sealing.ts";
import { SqliteTx } from "./SqliteTx.ts";

export * as Rebase from "./Rebase.ts";

/** The tables holding rows of `spaces`, before the caller deletes them. */
const tablesOf = Effect.fnUntraced(function* (spaces: ReadonlyArray<string>) {
  const sql = yield* SqlClient.SqlClient;

  if (spaces.length === 0) return [];

  const rows = yield* sql<{ readonly tbl: string }>`
    select distinct tbl from base_row where ${sql.in("space", spaces)}
  `;

  return rows.map((row) => row.tbl);
});

// A batch of rows travels to SQLite as one JSON array, which is one statement and on the web one
// worker message, however many rows a patch holds.
const batch = (rows: ReadonlyArray<Schema.Json>) =>
  CanonicalJson.encode(rows).pipe(Effect.fromResult, Effect.orDie);

/** What applying a pull needs from the keyring to take sealed rows. */
export interface Opener {
  /** The epoch keys a key box carries for this device's account, or none. */
  readonly openBox: (
    space: string,
    data: Schema.Json,
  ) => Effect.Effect<ReadonlyArray<SpaceKey.EpochKey>, SqlError.SqlError, SqlClient.SqlClient>;
  /** Each sealed row's table and JSON, in their order, or `None` to park it. */
  readonly openRows: (
    rows: ReadonlyArray<Keyring.Sealed>,
  ) => Effect.Effect<
    ReadonlyArray<Option.Option<Keyring.Opened>>,
    SqlError.SqlError,
    SqlClient.SqlClient
  >;
}

/** A sealed row at its version. */
interface Versioned extends Keyring.Sealed {
  readonly version: number;
}

/** Removes the base rows of sealed rows, whose tables only the device knows, and returns those. */
const forgetSealed = Effect.fnUntraced(function* (
  rows: ReadonlyArray<{ readonly space: string; readonly id: string }>,
) {
  const sql = yield* SqlClient.SqlClient;

  if (rows.length === 0) return [];

  const old = yield* sql<{
    readonly space: string;
    readonly id: string;
    readonly tbl: string | null;
  }>`
    delete from sync_sealed_row where (space, id) in (
      select value ->> '$.space', value ->> '$.id'
      from json_each(${yield* batch(rows)})
    )
    returning space, id, tbl
  `;

  const placed = old.flatMap(({ space, id, tbl }) => (tbl === null ? [] : [{ space, id, tbl }]));

  if (placed.length > 0) {
    yield* sql`
      delete from base_row where (space, tbl, id) in (
        select value ->> '$.space', value ->> '$.tbl', value ->> '$.id'
        from json_each(${yield* batch(placed)})
      )
    `;
  }

  return placed.map((row) => row.tbl);
});

/**
 * Stores sealed rows: each one that opens into its base row, the others parked as envelope and
 * ciphertext. Returns the tables of the rows it opened.
 */
const placeSealed = Effect.fnUntraced(function* (opener: Opener, rows: ReadonlyArray<Versioned>) {
  const sql = yield* SqlClient.SqlClient;

  if (rows.length === 0) return [];

  const [placed, unopened] = Arr.partition(
    Arr.zip(rows, yield* opener.openRows(rows)),
    ([row, opened]) =>
      Option.match(
        Option.flatMap(opened, ({ table, json }) =>
          Option.map(Result.getSuccess(CanonicalJson.normalize(json)), (data) => ({
            space: row.space,
            tbl: table,
            id: row.id,
            version: row.version,
            data,
          })),
        ),
        { onNone: () => Result.fail(row), onSome: Result.succeed },
      ),
  );

  if (placed.length > 0) {
    const json = yield* batch(placed);

    // `where true` keeps SQLite from reading `on conflict` as part of the join.
    yield* sql`
      insert into base_row (space, tbl, id, version, data)
      select value ->> '$.space', value ->> '$.tbl', value ->> '$.id', value ->> '$.version',
        value ->> '$.data'
      from json_each(${json}) where true
      on conflict (space, tbl, id) do update set version = excluded.version, data = excluded.data
    `;
    yield* sql`
      insert into sync_sealed_row (space, id, version, tbl, envelope, ct)
      select value ->> '$.space', value ->> '$.id', value ->> '$.version', value ->> '$.tbl',
        null, null
      from json_each(${json}) where true
      on conflict (space, id) do update set version = excluded.version, tbl = excluded.tbl,
        envelope = null, ct = null
    `;
  }

  if (unopened.length > 0) {
    // The ciphertext travels as hex, since JSON carries no bytes.
    const parked = yield* Effect.forEach(
      unopened,
      (row) =>
        Effect.fromResult(CanonicalJson.encode(row.envelope)).pipe(
          Effect.orDie,
          Effect.map((envelope) => ({
            space: row.space,
            id: row.id,
            version: row.version,
            envelope,
            ct: Hex.encode(row.ct),
          })),
        ),
      { concurrency: 1 },
    );

    yield* sql`
      insert into sync_sealed_row (space, id, version, tbl, envelope, ct)
      select value ->> '$.space', value ->> '$.id', value ->> '$.version', null,
        value ->> '$.envelope', unhex(value ->> '$.ct')
      from json_each(${yield* batch(parked)}) where true
      on conflict (space, id) do update set version = excluded.version, tbl = null,
        envelope = excluded.envelope, ct = excluded.ct
    `;
  }

  return placed.map((row) => row.tbl);
});

const ParkedRow = Schema.Struct({
  id: Schema.String,
  version: Schema.Int,
  envelope: Schema.fromJsonString(Schema.Json),
  ct: Schema.Uint8Array,
});

const decodeParked = Schema.decodeUnknownEffect(Schema.Array(ParkedRow));

/** Opens what the keys of `space` now open: its boxes for this account, then its parked rows. */
export const reopen = Effect.fnUntraced(function* (opener: Opener, space: string) {
  const sql = yield* SqlClient.SqlClient;
  const tables = new Set<string>();

  // Boxes from before a snapshot first: where two give another key for one epoch, the box the
  // server lists now wins.
  const boxes = yield* sql<{ readonly data: string; readonly signature: string }>`
    select data, data ->> '$.signature' as signature from base_row
    where space = ${space} and tbl = ${Protocol.keyBoxTable}
    order by version
  `;

  for (const box of boxes) {
    const data = yield* Effect.orDie(decodeJson(box.data));
    yield* Keyring.storeKeys(space, yield* opener.openBox(space, data), box.signature);
  }

  const parked = yield* Effect.orDie(
    decodeParked(
      yield* sql`
        select id, version, envelope, ct from sync_sealed_row where space = ${space} and tbl is null
      `,
    ),
  );

  const placed = yield* placeSealed(
    opener,
    parked.map((row) => ({ space, ...row, ct: new Uint8Array(row.ct) })),
  );

  for (const table of placed) tables.add(table);

  return tables;
});

const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Json));

/**
 * The version of a row the device holds from before its space's snapshot began. The server writes
 * rows at 1 and up, so a base computed from it never matches, and the snapshot's last page removes
 * the rows still at it.
 */
const unconfirmed = 0;

/**
 * Writes a pull's spaces and patches into the base rows, keeping exactly the spaces it lists. A
 * patch holds each row once. Key boxes go in before sealed rows, so a row and its key can arrive in
 * one pull. A snapshot over pages replaces the space's rows only with its last page. Returns the
 * tables it touched and the spaces whose snapshot it completed.
 */
export const applyPull = Effect.fnUntraced(function* (
  response: Protocol.PullResponse,
  now: number,
  opener: Opener,
) {
  const sql = yield* SqlClient.SqlClient;
  const tables = new Set<string>();
  const listed = new Set(response.spaces.map((space) => space.id));
  const known = yield* sql<{ readonly id: string }>`select id from sync_space`;

  const dropped = [
    ...new Set([
      ...known.map((row) => row.id).filter((id) => !listed.has(id)),
      ...response.removed,
    ]),
  ];

  if (dropped.length > 0) {
    for (const table of yield* tablesOf(dropped)) tables.add(table);
    yield* sql`delete from base_row where ${sql.in("space", dropped)}`;
    yield* sql`delete from sync_sealed_row where ${sql.in("space", dropped)}`;
    yield* sql`delete from sync_space_key where ${sql.in("space", dropped)}`;
    yield* sql`delete from sync_key_box where ${sql.in("space", dropped)}`;
    yield* sql`delete from sync_space where ${sql.in("id", dropped)}`;
    yield* sql`delete from sync_replaced where ${sql.in("space", dropped)}`;
    tables.add(DeviceSchema.keys.replaced);
  }

  const spaces = yield* batch(
    response.spaces.map((space) => ({
      id: space.id,
      kind: space.kind,
      role: space.role,
      version: space.version,
      keyEpoch: space.keyEpoch,
    })),
  );

  yield* sql`
    insert into sync_space (id, kind, role, version, key_epoch, synced_at)
    select value ->> '$.id', value ->> '$.kind', value ->> '$.role', null,
      value ->> '$.keyEpoch', null
    from json_each(${spaces}) where true
    on conflict (id) do update set kind = excluded.kind, role = excluded.role,
      key_epoch = excluded.key_epoch
  `;

  const rekeyed = new Set<string>();
  const sealed: Array<{ readonly space: string; readonly op: Protocol.Op }> = [];

  for (const patch of response.patches) {
    if (!listed.has(patch.space)) {
      return yield* Effect.die(`A pull patched ${patch.space}, which it doesn't list`);
    }

    if (patch.reset) {
      yield* sql`update base_row set version = ${unconfirmed} where space = ${patch.space}`;
      yield* sql`update sync_sealed_row set version = ${unconfirmed} where space = ${patch.space}`;
      yield* sql`update sync_space set synced_at = null where id = ${patch.space}`;
    }

    const upserts: Array<Schema.Json> = [];
    const deletes: Array<Schema.Json> = [];

    for (const op of patch.ops) {
      // An encrypted row's table travels inside its ciphertext.
      if (op.tbl === "") {
        sealed.push({ space: patch.space, op });
        continue;
      }

      tables.add(op.tbl);

      if (op.tbl === Protocol.keyBoxTable) rekeyed.add(patch.space);

      if (op.row._tag === "Readable") {
        const data = yield* CanonicalJson.encode(op.row.data).pipe(Effect.fromResult, Effect.orDie);
        upserts.push({ tbl: op.tbl, id: op.id, version: op.version, data });
      } else if (op.row._tag === "Deleted") {
        deletes.push({ tbl: op.tbl, id: op.id });
      } else {
        return yield* Effect.die(`A sealed row in ${patch.space} names the table ${op.tbl}`);
      }
    }

    if (upserts.length > 0) {
      // `where true` keeps SQLite from reading `on conflict` as part of the join.
      yield* sql`
        insert into base_row (space, tbl, id, version, data)
        select ${patch.space}, value ->> '$.tbl', value ->> '$.id', value ->> '$.version',
          value ->> '$.data'
        from json_each(${yield* batch(upserts)}) where true
        on conflict (space, tbl, id) do update set version = excluded.version, data = excluded.data
      `;
    }

    if (deletes.length > 0) {
      yield* sql`
        delete from base_row where space = ${patch.space} and (tbl, id) in (
          select value ->> '$.tbl', value ->> '$.id' from json_each(${yield* batch(deletes)})
        )
      `;
    }

    yield* sql`update sync_space set version = ${patch.to} where id = ${patch.space}`;
  }

  // New boxes may open parked rows from earlier pulls, and the sealed rows of this one.
  for (const space of rekeyed) {
    for (const table of yield* reopen(opener, space)) tables.add(table);
  }

  for (const table of yield* forgetSealed(sealed.map(({ space, op }) => ({ space, id: op.id })))) {
    tables.add(table);
  }

  const live = sealed.flatMap(({ space, op: { id, version, row } }) =>
    row._tag === "Sealed" ? [{ space, id, version, envelope: row.envelope, ct: row.ct }] : [],
  );

  for (const table of yield* placeSealed(opener, live)) tables.add(table);

  // A space is synced once the device holds it at the version the server listed. One whose
  // snapshot this completes drops the rows from before that the snapshot didn't carry.
  const whole = yield* sql<{ readonly id: string; readonly waited: number }>`
    select id, synced_at is null as waited from sync_space
    where exists (
      select 1 from json_each(${spaces}) as listed
      where listed.value ->> '$.id' = sync_space.id
        and listed.value ->> '$.version' = sync_space.version
    )
  `;

  const completed = whole.flatMap((space) => (space.waited === 1 ? [space.id] : []));

  if (completed.length > 0) {
    const stale = yield* sql<{ readonly tbl: string }>`
      select distinct tbl from base_row
      where ${sql.in("space", completed)} and version = ${unconfirmed}
    `;

    for (const { tbl } of stale) tables.add(tbl);
    yield* sql`delete from base_row where ${sql.in("space", completed)} and version = ${unconfirmed}`;

    yield* sql`
      delete from sync_sealed_row where ${sql.in("space", completed)} and version = ${unconfirmed}
    `;
  }

  const synced = whole.map((space) => space.id);

  if (synced.length > 0) {
    yield* sql`
      update sync_space set synced_at = ${now}, restored = 0,
        first_synced_at = coalesce(first_synced_at, ${now})
      where ${sql.in("id", synced)}
    `;
  }

  return { tables, completed };
});

/**
 * Whether the overlay holds a row of an encrypted table under an id where the base rows hold
 * another encrypted table's row. The server keeps one row per id for them, so the screens would
 * show both until a replay takes the overlay's back.
 */
export const clashes = Effect.fnUntraced(function* (definition: Sync.Definition) {
  const sql = yield* SqlClient.SqlClient;

  const encrypted = definition.tables.flatMap((table) =>
    table.class === "encrypted" ? [table.name] : [],
  );

  // A parked row has no table and shows nowhere, so `<>` leaves it out.
  const found = yield* sql`
    select 1 from pending_row as pending
    join sync_sealed_row as sealed on sealed.space = pending.space and sealed.id = pending.id
    where pending.data is not null and pending.tbl in ${sql.in(encrypted)}
      and sealed.tbl <> pending.tbl
      and not exists (
        select 1 from pending_row as shadow
        where shadow.space = sealed.space and shadow.tbl = sealed.tbl and shadow.id = sealed.id
      )
    limit 1
  `;

  return found.length > 0;
});

/**
 * The spaces whose rows come back whole, as after a restore of the server: from the moment the
 * device forgot the cursor, or a snapshot began, until it holds the space at a version the server
 * listed. Their rows may be from before.
 */
export const awaitingSnapshot = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql<{ readonly id: string }>`
    select id from sync_space where synced_at is null
  `;

  return new Set(rows.map((row) => row.id));
});

const overlayKey = (row: { readonly space: string; readonly tbl: string; readonly id: string }) =>
  JSON.stringify([row.space, row.tbl, row.id]);

/**
 * Clears the overlay and runs every waiting command again, one savepoint each, so one that fails
 * loses only its own effect. A sealed one keeps its drafts and what it took away unseen
 * (`Replaced`), or the verdict the server can't give. Returns the tables whose overlay rows changed.
 */
export const replay = Effect.fnUntraced(function* (definition: Sync.Definition, actor: string) {
  const sql = yield* SqlClient.SqlClient;

  const overlay = sql<{
    readonly space: string;
    readonly tbl: string;
    readonly id: string;
    readonly data: string | null;
  }>`select space, tbl, id, data from pending_row`;

  const before = yield* overlay;
  /** The commands this replay ran so far. */
  const writers = Outbox.noWriters();

  yield* sql`delete from pending_row`;

  const awaiting = yield* awaitingSnapshot;

  const commands = yield* Outbox.pending;

  for (const [index, command] of commands.entries()) {
    // The server never takes the blob its rows name, whichever build wrote them.
    if (command.refused !== null) {
      yield* Outbox.materialize(command.mutationId, [], command.refused);
      continue;
    }

    const mutator = definition.byName.mutators[command.mode].get(command.name);

    // A newer build wrote it, and this one runs after it, as after a rollback. It waits with the
    // drafts that build left, which the push sends: the server never runs a sealed mutator. They
    // are its effect, so the overlay shows them and later commands build on them. If another
    // device changed those rows since, the server answers `Stale`, and it waits for a newer build.
    if (mutator === undefined || command.version > mutator.version) {
      yield* Effect.logWarning("A waiting command is from a newer build than this one", {
        mutationId: command.mutationId,
        mutator: command.name,
        version: command.version,
      });

      const drafts = command.failure === null ? (command.writes ?? []) : [];

      for (const draft of drafts) {
        yield* sql`
          insert into pending_row (space, tbl, id, data)
          values (${draft.space}, ${draft.table}, ${draft.id}, ${draft.data})
          on conflict (space, tbl, id) do update set data = excluded.data
        `;
      }

      writers.wrote(command.mutationId, drafts);
      continue;
    }

    if (Outbox.sentEmpty(command)) continue;

    // Binding the arguments can fail or die like the run, so its exit counts as the run's.
    const invoked = yield* Effect.exit(Sync.invoke(mutator, command.version, command.args));

    // A sealed command the push sent keeps what it sent until a pull shows the server didn't take
    // it, since the server may hold it already. One in a space whose rows come back whole waits for
    // them: its rows here may be the effect it had before a restore. Their overlay still follows.
    const sent =
      command.mode === "Seal" &&
      (command.sealed !== null ||
        (Exit.isSuccess(invoked) && invoked.value.spaces.some((space) => awaiting.has(space))));

    // A sealed command's drafts belong to its savepoint, so a row it can't read, or one under an id
    // another encrypted table holds, takes back its effect like any other refusal. A sent command's
    // too: that row is newer than what it sent, which the server answers `Stale` or replaced.
    const exit = Exit.isFailure(invoked)
      ? Exit.failCause(invoked.cause)
      : yield* Effect.exit(
          sql.withTransaction(
            Effect.gen(function* () {
              const run = yield* SqliteTx.tracked({ actor, writes: mutator.writes });
              yield* Effect.provideService(invoked.value.run, Tx.Service, run.tx);

              if (command.mode === "Mutate") return { drafts: [], lost: null };
              const rows = run.written();
              const drafts = yield* Sealing.drafts(definition, rows, writers);

              // A build before `saw` queued it, or the server was restored under it. What it took
              // away before that stays with it.
              if (sent || command.saw === null) return { drafts, lost: command.lost };

              const alone = yield* Effect.forEach(
                command.saw.filter((row) => !rows.some((each) => Replaced.sameRow(each, row))),
                (row) => Effect.map(run.now(row), (now) => ({ ...row, before: now, after: now })),
                { concurrency: 1 },
              );

              const lost = yield* Replaced.lost(
                definition,
                command.saw,
                commands.slice(index + 1).flatMap((later) => later.saw ?? []),
                [...rows, ...alone],
              );

              return { drafts, lost: lost.length === 0 ? null : lost };
            }),
          ),
        );

    // The database failing fails the replay: the caller's transaction rolls back, and the round
    // runs again.
    const refused = Exit.isFailure(exit)
      ? yield* Sync.verdict(mutator, command.version, exit.cause)
      : Option.none<Refusal.Reason>();

    if (sent) {
      writers.wrote(command.mutationId, command.writes ?? []);
    } else if (Exit.isSuccess(exit)) {
      if (command.mode === "Seal") {
        const { drafts, lost } = exit.value;
        yield* Outbox.materialize(command.mutationId, drafts, null, lost);
        writers.wrote(command.mutationId, drafts);
      }
    } else if (Option.isSome(refused)) {
      yield* Effect.logWarning("A waiting command fails on the newer rows", {
        mutationId: command.mutationId,
        mutator: command.name,
      });

      if (command.mode === "Seal") yield* Outbox.materialize(command.mutationId, [], refused.value);
    } else {
      // A bug in this build, say: the command waits unsent until a run gives a verdict, as the next
      // start's does. Its failure may hold the rows' plaintext, so the log names the mutator only.
      yield* Effect.logError("A waiting command gets no verdict on the newer rows", {
        mutationId: command.mutationId,
        mutator: command.name,
      });

      if (command.mode === "Seal") yield* Outbox.materialize(command.mutationId, null, null);
    }
  }

  const left = new Map(before.map((row) => [overlayKey(row), row]));
  const tables = new Set<string>();

  for (const row of yield* overlay) {
    const key = overlayKey(row);

    const was = left.get(key);

    if (was === undefined || was.data !== row.data) tables.add(row.tbl);
    left.delete(key);
  }

  for (const row of left.values()) tables.add(row.tbl);

  return tables;
});

/** Carries `holds`' answer out of the savepoint that found it, which then rolls back. */
class Verdict extends Schema.TaggedError<Verdict, { readonly brand: unique symbol }>()(
  "Rebase.Verdict",
  { held: Schema.Boolean },
) {}

/**
 * Whether the base rows hold a forgotten command's effect. Yes when a row its last run created
 * under a random id exists, which only it makes, or when the rows it writes come out as they are,
 * run on them alone or followed by `after`, the device's later commands. A row it last wrote that
 * the device holds unopened, or a missing mutator, is a no. The savepoint always rolls back.
 */
export const holds = Effect.fnUntraced(function* (
  definition: Sync.Definition,
  actor: string,
  command: Outbox.Command,
  after: ReadonlyArray<Outbox.Command>,
) {
  const sql = yield* SqlClient.SqlClient;

  if (!definition.byName.mutators[command.mode].has(command.name)) return false;

  const random = new Set(
    definition.tables.flatMap((table) =>
      table.class === "encrypted" && table.ids === "random" ? [table.name] : [],
    ),
  );

  const drafts = command.writes ?? [];

  const stored = yield* Effect.forEach(
    drafts,
    (draft) =>
      Effect.map(
        sql<{ readonly tbl: string | null }>`
          select tbl from sync_sealed_row where space = ${draft.space} and id = ${draft.id}
        `,
        ([row]) => row?.tbl,
      ),
    { concurrency: 1 },
  );

  if (stored.some((tbl) => tbl === null)) return false;

  // Only this command makes a random id, whatever its mutator checks before the insert, so a row
  // it created exists because it ran. Edits to the row since are newer.
  const created = drafts.some(
    (draft, index) =>
      draft.base._tag === "Absent" && random.has(draft.table) && stored[index] === draft.table,
  );

  if (created) return true;

  /** Runs `each` on the rows so far. One whose mutator this build lacks has no effect. */
  const run = Effect.fnUntraced(function* (each: Outbox.Command) {
    const found = definition.byName.mutators[each.mode].get(each.name);

    if (found === undefined) return;
    const invocation = yield* Sync.invoke(found, each.version, each.args);
    const tx = yield* SqliteTx.make({ actor, writes: found.writes });
    yield* Effect.provideService(invocation.run, Tx.Service, tx);
  });

  const verdict = Effect.gen(function* () {
    yield* sql`delete from pending_row`;
    const exit = yield* Effect.exit(run(command));

    if (Exit.isFailure(exit)) {
      const failure = Sync.databaseFailure(exit.cause);

      if (Option.isSome(failure)) return yield* failure.value;

      return false;
    }

    // The rows this command writes. Another row a later command writes, which another device may
    // have changed since, says nothing about this one.
    const [written] = yield* sql<{ readonly own: string }>`
      select json_group_array(json_array(space, tbl, id)) as own from pending_row
    `;

    // The overlay holds only these runs' rows, each stored canonical like the base rows.
    const unchanged = Effect.map(
      sql`
        select 1 from pending_row as pending
        join json_each(${written?.own ?? "[]"}) as own
          on own.value ->> '$[0]' = pending.space and own.value ->> '$[1]' = pending.tbl
            and own.value ->> '$[2]' = pending.id
        left join base_row as base
          on base.space = pending.space and base.tbl = pending.tbl and base.id = pending.id
        where pending.data is not base.data
        limit 1
      `,
      (changed) => changed.length === 0,
    );

    const alone = yield* unchanged;

    if (alone || after.length === 0) return alone;

    // A later command that fails after this one, as a rename of a note this one deleted, has no
    // effect, as in the replay.
    for (const later of after) {
      const each = yield* Effect.exit(sql.withTransaction(run(later)));
      const failure = Exit.isFailure(each) ? Sync.databaseFailure(each.cause) : Option.none();

      if (Option.isSome(failure)) return yield* failure.value;
    }

    return yield* unchanged;
  });

  return yield* sql.withTransaction(Effect.flatMap(verdict, (held) => Verdict.make({ held }))).pipe(
    Effect.catchTags({ "Rebase.Verdict": ({ held }) => Effect.succeed(held) }),
    // When SQLite rolled the whole transaction back, the savepoint's rollback dies (`replay`).
    Effect.catchDefect((defect) =>
      SqlError.isSqlError(defect) ? Effect.fail(defect) : Effect.die(defect),
    ),
  );
});

/**
 * Forgets every cursor, so each space comes back whole with the next pull. The base rows stay,
 * so the screens keep showing them, and each snapshot replaces its space's rows when its last page
 * arrives (`applyPull`). They stay `unconfirmed` until then: the restored server may not hold a
 * key box from before, whose key then seals nothing (`Keyring.currentKey`).
 */
export const forgetCursors = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`update sync_space set version = null, synced_at = null, restored = 1`;
  yield* sql`update base_row set version = ${unconfirmed}`;
  yield* sql`update sync_sealed_row set version = ${unconfirmed}`;
});

/** Drops every row, blob, space and key, and a rejoin's hold, for a device another device removed. */
export const clear = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`delete from pending_row`;
  yield* sql`delete from base_row`;
  yield* sql`delete from sync_sealed_row`;
  yield* sql`delete from sync_space_key`;
  yield* sql`delete from sync_key_box`;
  yield* sql`delete from sync_key_operation`;
  yield* sql`delete from sync_rejoin`;
  yield* sql`delete from sync_blob`;
  yield* sql`delete from sync_space`;
});
