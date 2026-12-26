/**
 * The device's commands, in its own tables: the counters in `sync_meta`, the commands the server
 * hasn't settled in `sync_outbox`, the applied ones of the last 7 days in `sync_settled_command`
 * (those of earlier client ids in `sync_earlier_command`), and the refused ones in
 * `sync_rejected_command`. Every function runs inside the caller's transaction.
 */
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { Sync } from "../definition/Sync.ts";
import { Command as Wire } from "../protocol/Command.ts";
import { Refusal } from "../protocol/Refusal.ts";
import { CanonicalJson } from "../transaction/CanonicalJson.ts";
import { Replaced } from "./Replaced.ts";

export * as Outbox from "./Outbox.ts";

/**
 * One row an encrypted command's last run left: its JSON (`null` for a delete) and the base it
 * was computed from, which the server compares before it stores the sealed row.
 */
export const Draft = Schema.Struct({
  space: Schema.String,
  table: Schema.String,
  id: Schema.String,
  data: Schema.NullOr(Schema.String),
  base: Wire.Base,
});

export type Draft = typeof Draft.Type;

const Drafts = Draft.pipe(Schema.Array, Schema.fromJsonString);
const encodeDrafts = Schema.encodeEffect(Drafts);
const Sealed = Wire.Seal.pipe(Schema.toCodecJson, Schema.fromJsonString);
const encodeSealed = Schema.encodeEffect(Sealed);
const encodeReason = Schema.encodeEffect(Schema.fromJsonString(Refusal.Reason));
const Saw = Replaced.Saw.pipe(Schema.Array, Schema.fromJsonString);
const encodeSaw = Schema.encodeEffect(Saw);
const Lost = Replaced.Lost.pipe(Schema.Array, Schema.fromJsonString);
const encodeLost = Schema.encodeEffect(Lost);
const encodeArgs = Schema.encodeEffect(Schema.fromJsonString(Schema.Json));

/** A command as the device stores it: its invocation in plaintext. */
export interface Command {
  readonly mutationId: number;
  readonly name: string;
  readonly version: number;
  readonly args: Schema.Json;
  /** When the user acted, in epoch milliseconds by the device's clock. */
  readonly at: number;
  readonly mode: Sync.Mode;
  /** A `Seal` command's rows from its last run, `null` for `Mutate` and before a run. */
  readonly writes: ReadonlyArray<Draft> | null;
  /** The refusal of a `Seal` command's last run, which the device shows once the id settles. */
  readonly failure: Refusal.Reason | null;
  /** A `Seal` command as the push first sent it, which a resend repeats byte for byte. */
  readonly sealed: Wire.Seal | null;
  /** The device's own refusal that every run keeps, as of a blob the server won't take. */
  readonly refused: Refusal.Reason | null;
  /**
   * What the student saw as they acted, which a run on newer rows compares with; `null` where the
   * device doesn't know, and then nothing counts as replaced.
   */
  readonly saw: ReadonlyArray<Replaced.Saw> | null;
  /** What the command's last run took away unseen, filed once the server took the command. */
  readonly lost: ReadonlyArray<Replaced.Lost> | null;
}

/**
 * Whether the push sent `command` without rows: the device's own refusal, or a run that found
 * nothing to write. A replay shows no effect of it, even where the mutator would run now, as after
 * an unlock opened a row.
 */
export const sentEmpty = (command: Command) =>
  command.sealed !== null && command.sealed.writes.length === 0;

export interface Meta {
  readonly clientId: string;
  /** The restore epoch of the last pull, `null` before the first. */
  readonly syncEpoch: string | null;
  /** The mutation id of the newest command. */
  readonly lastMutationId: number;
  /** Every command up to here has left the outbox. */
  readonly settledMutationId: number;
  /** A page changed base rows since the overlay was last replayed. */
  readonly replayDue: boolean;
  /**
   * The last command that goes out under this client id, which the device took back after a
   * restore of the server to send its own commands again; `null` when every command does.
   */
  readonly resumeThrough: number | null;
  /**
   * The client id held before the one taken back, and its count on the restored server, which
   * the commands after `resumeThrough` go back to; `null` when they take a new client id.
   */
  readonly returnTo: { readonly clientId: string; readonly after: number } | null;
}

/** A command the server or this device refused, kept until the user dismisses or redoes it. */
export interface Rejected extends Pick<Command, "mutationId" | "name" | "version" | "args" | "at"> {
  readonly clientId: string;
  readonly reason: Refusal.Reason;
}

const MetaRow = Schema.Struct({
  client_id: Schema.String,
  sync_epoch: Schema.NullOr(Schema.String),
  last_mutation_id: Schema.Int,
  settled_mutation_id: Schema.Int,
  replay_due: Schema.Int,
  resume_through: Schema.NullOr(Schema.Int),
  return_to: Schema.NullOr(Schema.String),
  return_after: Schema.NullOr(Schema.Int),
});

const commandFields = {
  mutation_id: Schema.Int,
  name: Schema.String,
  version: Schema.Int,
  args: Schema.fromJsonString(Schema.Json),
  at: Schema.Int,
};

const CommandRow = Schema.Struct({
  ...commandFields,
  mode: Schema.Literals(["Mutate", "Seal"]),
  writes: Schema.NullOr(Drafts),
  failure: Refusal.Reason.pipe(Schema.fromJsonString, Schema.NullOr),
  sealed: Schema.NullOr(Sealed),
  refused: Refusal.Reason.pipe(Schema.fromJsonString, Schema.NullOr),
  saw: Schema.NullOr(Saw),
  lost: Schema.NullOr(Lost),
});

const RejectedRow = Schema.Struct({
  ...commandFields,
  client_id: Schema.String,
  reason: Schema.fromJsonString(Refusal.Reason),
});

// The engine wrote these rows itself, so a row that doesn't decode is a defect, not a refusal.
const decodeRows = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S) => {
  const decode = Schema.decodeUnknownEffect(Schema.Array(schema));

  return (rows: ReadonlyArray<object>) => Effect.orDie(decode(rows));
};

const decodeMeta = decodeRows(MetaRow);
const decodeCommands = decodeRows(CommandRow);
const decodeRejected = decodeRows(RejectedRow);

const command = (row: typeof CommandRow.Type): Command => ({
  mutationId: row.mutation_id,
  name: row.name,
  version: row.version,
  args: row.args,
  at: row.at,
  mode: row.mode,
  writes: row.writes,
  failure: row.failure,
  sealed: row.sealed,
  refused: row.refused,
  saw: row.saw,
  lost: row.lost,
});

/** A readable command as the push sends it. */
export const asMutate = (
  command: Pick<Command, "mutationId" | "name" | "version" | "args" | "at">,
) =>
  Wire.Mutate.make({
    mutationId: command.mutationId,
    name: command.name,
    version: command.version,
    args: command.args,
    at: DateTime.makeUnsafe(command.at),
  });

/** Creates the device's state on its first start. A later start keeps what is there. */
export const start = Effect.fnUntraced(function* (clientId: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    insert into sync_meta (id, client_id, sync_epoch, last_mutation_id, settled_mutation_id)
    values (1, ${clientId}, null, 0, 0)
    on conflict (id) do nothing
  `;
});

export const meta = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* decodeMeta(
    yield* sql`
      select client_id, sync_epoch, last_mutation_id, settled_mutation_id, replay_due,
        resume_through, return_to, return_after
      from sync_meta where id = 1
    `,
  );

  const row = rows[0];

  if (row === undefined) return yield* Effect.die("The device's meta row is missing");

  return {
    clientId: row.client_id,
    syncEpoch: row.sync_epoch,
    lastMutationId: row.last_mutation_id,
    settledMutationId: row.settled_mutation_id,
    replayDue: row.replay_due === 1,
    resumeThrough: row.resume_through,
    returnTo:
      row.return_to === null || row.return_after === null
        ? null
        : { clientId: row.return_to, after: row.return_after },
  } satisfies Meta;
});

/** One statement however many commands, which on the web is one message to SQLite's worker. */
const insert = Effect.fnUntraced(function* (commands: ReadonlyArray<Command>) {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* Effect.forEach(
    commands,
    Effect.fnUntraced(function* ({
      args,
      writes,
      failure,
      sealed,
      refused,
      saw,
      lost,
      ...command
    }) {
      return {
        ...command,
        args: yield* Effect.fromResult(CanonicalJson.encode(args)),
        writes: writes === null ? null : yield* Effect.orDie(encodeDrafts(writes)),
        failure: failure === null ? null : yield* Effect.orDie(encodeReason(failure)),
        sealed: sealed === null ? null : yield* Effect.orDie(encodeSealed(sealed)),
        refused: refused === null ? null : yield* Effect.orDie(encodeReason(refused)),
        saw: saw === null ? null : yield* Effect.orDie(encodeSaw(saw)),
        lost: lost === null ? null : yield* Effect.orDie(encodeLost(lost)),
      };
    }),
    { concurrency: 1 },
  );

  yield* sql`
    insert into sync_outbox
      (mutation_id, name, version, args, at, mode, writes, failure, sealed, refused, saw, lost)
    select value ->> '$.mutationId', value ->> '$.name', value ->> '$.version', value ->> '$.args',
      value ->> '$.at', value ->> '$.mode', value ->> '$.writes', value ->> '$.failure',
      value ->> '$.sealed', value ->> '$.refused', value ->> '$.saw', value ->> '$.lost'
    from json_each(${yield* Effect.fromResult(CanonicalJson.encode(rows))})
  `;
});

/**
 * Queues commands under the next mutation ids, in their order, and returns the client id and the
 * first of those ids.
 */
export const append = Effect.fnUntraced(function* (
  entries: ReadonlyArray<Omit<Command, "mutationId">>,
) {
  const sql = yield* SqlClient.SqlClient;

  const [meta] = yield* sql<{ readonly client_id: string; readonly last_mutation_id: number }>`
    update sync_meta set last_mutation_id = last_mutation_id + ${entries.length} where id = 1
    returning client_id, last_mutation_id
  `;

  if (meta === undefined) return yield* Effect.die("The device's meta row is missing");
  const first = meta.last_mutation_id - entries.length + 1;
  yield* insert(entries.map((entry, index) => ({ ...entry, mutationId: first + index })));

  return { clientId: meta.client_id, first };
});

/** The commands waiting for the server, oldest first. */
export const pending = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* decodeCommands(
    yield* sql`
      select mutation_id, name, version, args, at, mode, writes, failure, sealed, refused, saw, lost
      from sync_outbox
      order by mutation_id
    `,
  );

  return rows.map(command);
});

/** At most `limit` waiting commands after `mutationId`, oldest first: the next push. */
export const after = Effect.fnUntraced(function* (mutationId: number, limit: number) {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* decodeCommands(
    yield* sql`
      select mutation_id, name, version, args, at, mode, writes, failure, sealed, refused, saw, lost
      from sync_outbox
      where mutation_id > ${mutationId} order by mutation_id limit ${limit}
    `,
  );

  return rows.map(command);
});

export const waiting = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ readonly count: number }>`select count(*) as count from sync_outbox`;

  return row?.count ?? 0;
});

/**
 * Whether a sealed command waits for a run: queued by a build without drafts, restored, or one whose
 * last run gave no verdict.
 */
export const undrafted = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql`
    select 1 from sync_outbox where mode = 'Seal' and writes is null and failure is null limit 1
  `;

  return rows.length > 0;
});

/** How many waiting commands have a mutation id up to `mutationId`. */
export const waitingThrough = Effect.fnUntraced(function* (mutationId: number) {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql<{ readonly count: number }>`
    select count(*) as count from sync_outbox where mutation_id <= ${mutationId}
  `;

  return row?.count ?? 0;
});

export const rejected = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* decodeRejected(
    yield* sql`
      select client_id, mutation_id, name, version, args, at, reason from sync_rejected_command
      order by at, client_id, mutation_id
    `,
  );

  return rows.map((row): Rejected => ({
    clientId: row.client_id,
    mutationId: row.mutation_id,
    name: row.name,
    version: row.version,
    args: row.args,
    at: row.at,
    reason: row.reason,
  }));
});

/**
 * Where {@link file} keeps the command of `mutator` about `entry`. Such a command never got a
 * mutation id, so it stands under a client id of its own, which no device ever has.
 */
export const filedAt = (mutator: string, entry: string) => ({
  clientId: `local:${mutator}:${entry}`,
  mutationId: 1,
});

/** Keeps a command this device refused itself, in place of one filed at the same key before. */
export const file = Effect.fnUntraced(function* (refused: Rejected) {
  const sql = yield* SqlClient.SqlClient;

  // Not canonical JSON, which has no form for the text a command can be refused for.
  const args = yield* Effect.orDie(encodeArgs(refused.args));
  const reason = yield* Effect.orDie(encodeReason(refused.reason));

  yield* sql`
    insert into sync_rejected_command (client_id, mutation_id, name, version, args, at, reason)
    values (${refused.clientId}, ${refused.mutationId}, ${refused.name}, ${refused.version},
      ${args}, ${refused.at}, ${reason})
    on conflict (client_id, mutation_id) do update set
      version = excluded.version, args = excluded.args, at = excluded.at, reason = excluded.reason
  `;
});

const TakenRow = Schema.Struct({
  name: Schema.String,
  version: Schema.Int,
  args: Schema.fromJsonString(Schema.Json),
});

const decodeTaken = decodeRows(TakenRow);

/** Deletes a refusal and returns its command, or `None` when it is gone already. */
export const take = Effect.fnUntraced(function* (clientId: string, mutationId: number) {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* decodeTaken(
    yield* sql`
      delete from sync_rejected_command where client_id = ${clientId} and mutation_id = ${mutationId}
      returning name, version, args
    `,
  );

  return Option.fromNullishOr(row);
});

/**
 * Keeps a `Seal` command's rows from its latest run and what that took away unseen, or the refusal
 * it ended with. Neither, after a run that gave no verdict, holds the push before it until a run
 * gives one.
 */
export const materialize = Effect.fnUntraced(function* (
  mutationId: number,
  writes: ReadonlyArray<Draft> | null,
  failure: Refusal.Reason | null,
  lost: ReadonlyArray<Replaced.Lost> | null = null,
) {
  const sql = yield* SqlClient.SqlClient;
  const text = writes === null ? null : yield* Effect.orDie(encodeDrafts(writes));
  const reason = failure === null ? null : yield* Effect.orDie(encodeReason(failure));
  const taken = lost === null ? null : yield* Effect.orDie(encodeLost(lost));

  yield* sql`
    update sync_outbox set writes = ${text}, failure = ${reason}, lost = ${taken}
    where mutation_id = ${mutationId}
  `;
});

/**
 * Keeps a `Seal` as the push is about to send it. Every resend repeats it, because the server
 * answers a different command under a used id `ClientUnknown`.
 */
export const keepSealed = Effect.fnUntraced(function* (seal: Wire.Seal) {
  const sql = yield* SqlClient.SqlClient;
  const text = yield* Effect.orDie(encodeSealed(seal));

  yield* sql`update sync_outbox set sealed = ${text} where mutation_id = ${seal.mutationId}`;
});

/** In a refusal's reason: a later command undid what this one did, so `settle` files no refusal. */
export const undone = "undone";

/**
 * Refuses a waiting command for good, and forgets what the push sent of it and of those after it,
 * which the server took none of. The caller replays the outbox without its effect.
 */
export const refuse = Effect.fnUntraced(function* (mutationId: number, reason: Refusal.Reason) {
  const sql = yield* SqlClient.SqlClient;
  const text = yield* Effect.orDie(encodeReason(reason));

  yield* sql`update sync_outbox set refused = ${text} where mutation_id = ${mutationId}`;
  yield* sql`update sync_outbox set sealed = null where mutation_id >= ${mutationId}`;
});

/** Gives a waiting command other arguments, on the same terms as {@link refuse}. */
export const amend = Effect.fnUntraced(function* (mutationId: number, args: Schema.Json) {
  const sql = yield* SqlClient.SqlClient;
  const text = yield* CanonicalJson.encode(args).pipe(Effect.fromResult, Effect.orDie);

  yield* sql`update sync_outbox set args = ${text} where mutation_id = ${mutationId}`;
  yield* sql`update sync_outbox set sealed = null where mutation_id >= ${mutationId}`;
});

/**
 * Forgets what the push sent for the commands after `lastMutationId`, which the server didn't
 * process, so they seal again on the rows the pull brought. Whether there were any.
 */
export const forgetSealedAfter = Effect.fnUntraced(function* (lastMutationId: number) {
  const sql = yield* SqlClient.SqlClient;

  const forgotten = yield* sql<{ readonly mutation_id: number }>`
    update sync_outbox set sealed = null
    where mutation_id > ${lastMutationId} and sealed is not null
    returning mutation_id
  `;

  return forgotten.length > 0;
});

/** The command that last wrote each sealed row, of the commands in question. */
export interface Writers {
  /** Remembers that a command wrote the rows, after every command before. */
  readonly wrote: (mutationId: number, rows: ReadonlyArray<Pick<Draft, "space" | "id">>) => void;
  readonly last: (space: string, id: string) => Option.Option<number>;
}

/** Before any command wrote a row. */
export const noWriters = (): Writers => {
  const last = new Map<string, number>();
  const key = (space: string, id: string) => JSON.stringify([space, id]);

  return {
    wrote: (mutationId, rows) => {
      for (const { space, id } of rows) last.set(key(space, id), mutationId);
    },
    last: (space, id) => Option.fromUndefinedOr(last.get(key(space, id))),
  };
};

const encodeRowIds = Schema.encodeEffect(
  Schema.Struct({ space: Schema.String, id: Schema.String }).pipe(
    Schema.Array,
    Schema.fromJsonString,
  ),
);

/** The waiting commands that last wrote `written`. */
export const writers = Effect.fnUntraced(function* (
  written: ReadonlyArray<Pick<Draft, "space" | "id">>,
) {
  const writers = noWriters();

  if (written.length === 0) return writers;
  const sql = yield* SqlClient.SqlClient;
  const wanted = yield* Effect.orDie(encodeRowIds(written));

  const rows = yield* sql<{
    readonly space: string;
    readonly id: string;
    readonly mutation_id: number;
  }>`
    select json_each.value ->> '$.space' as space, json_each.value ->> '$.id' as id,
      max(outbox.mutation_id) as mutation_id
    from sync_outbox as outbox, json_each(outbox.writes)
    where (json_each.value ->> '$.space', json_each.value ->> '$.id') in (
      select value ->> '$.space', value ->> '$.id' from json_each(${wanted})
    )
    group by 1, 2
  `;

  for (const row of rows) writers.wrote(row.mutation_id, [row]);

  return writers;
});

const decodeSettling = decodeRows(
  Schema.Struct({
    mutation_id: Schema.Int,
    failure: Refusal.Reason.pipe(Schema.fromJsonString, Schema.NullOr),
    lost: Schema.NullOr(Lost),
  }),
);

/** How long the device keeps an applied command, for a restore of the server's database. */
export const keepSettledFor = 7 * 24 * 60 * 60 * 1000;

/**
 * How far the device's clock may run ahead of the server's when it tells a command made after the
 * server forgot an id from one the server may have run under it (`Replication`).
 */
export const forgottenMargin = 30 * 24 * 60 * 60 * 1000;

export interface Refused {
  readonly mutationId: number;
  readonly reason: Refusal.Reason;
}

/** The commands of `clientId` that settling took out of the outbox. */
export interface Settled {
  readonly clientId: string;
  readonly applied: ReadonlyArray<number>;
  readonly refused: ReadonlyArray<Refused>;
  /** Whether the applied ones took something away unseen, which is filed now. */
  readonly replaced: boolean;
}

/**
 * Takes every command up to `lastMutationId` but those in `keep` out of the outbox: the refused
 * ones into `sync_rejected_command` with their reasons, but for those `undone` since, the others into `sync_settled_command` and
 * what they took away into `sync_replaced`, and forgets settled commands older than
 * {@link keepSettledFor}. Kept ones stay for a new client id.
 */
export const settle = Effect.fnUntraced(function* (
  lastMutationId: number,
  refusals: ReadonlyArray<Refused>,
  now: number,
  keep: ReadonlySet<number>,
) {
  const sql = yield* SqlClient.SqlClient;
  const { clientId, settledMutationId } = yield* meta;

  // Also on a device that only reads, whose old commands would keep a removed photo.
  yield* sql`delete from sync_settled_command where settled_at < ${now - keepSettledFor}`;
  yield* sql`delete from sync_earlier_command where settled_at < ${now - keepSettledFor}`;

  if (lastMutationId <= settledMutationId) {
    return { clientId, applied: [], refused: [], replaced: false } satisfies Settled;
  }

  const kept = yield* CanonicalJson.encode([...keep]).pipe(Effect.fromResult, Effect.orDie);

  const ids = yield* decodeSettling(
    yield* sql`
      select mutation_id, failure, lost from sync_outbox
      where mutation_id <= ${lastMutationId}
        and mutation_id not in (select value from json_each(${kept}))
      order by mutation_id
    `,
  );

  // A sealed command whose replay refused went out without rows. The server applied it, so the
  // device's own reason is the verdict.
  const reasons = new Map([
    ...ids.flatMap(({ mutation_id, failure }) =>
      failure === null ? [] : [[mutation_id, failure] as const],
    ),
    ...refusals.map((refusal) => [refusal.mutationId, refusal.reason] as const),
  ]);

  const refused = ids.flatMap(({ mutation_id }): Array<Refused> => {
    const reason = reasons.get(mutation_id);

    return reason === undefined ? [] : [{ mutationId: mutation_id, reason }];
  });

  for (const { mutationId, reason } of refused) {
    if (reason[undone] !== true) {
      const text = yield* CanonicalJson.encode(reason).pipe(Effect.fromResult, Effect.orDie);

      yield* sql`
        insert into sync_rejected_command (client_id, mutation_id, name, version, args, at, reason)
        select ${clientId}, mutation_id, name, version, args, at, ${text} from sync_outbox
        where mutation_id = ${mutationId}
      `;
    }

    yield* sql`delete from sync_outbox where mutation_id = ${mutationId}`;
  }

  const applied = ids.filter((each) => !reasons.has(each.mutation_id));
  const lost = applied.flatMap((each) => each.lost ?? []);
  yield* Replaced.file(lost, now);

  yield* sql`
    insert into sync_settled_command (mutation_id, name, version, args, at, mode, settled_at)
    select mutation_id, name, version, args, at, mode, ${now} from sync_outbox
    where mutation_id <= ${lastMutationId}
      and mutation_id not in (select value from json_each(${kept}))
  `;
  yield* sql`
    delete from sync_outbox
    where mutation_id <= ${lastMutationId}
      and mutation_id not in (select value from json_each(${kept}))
  `;
  yield* sql`update sync_meta set settled_mutation_id = ${lastMutationId} where id = 1`;

  return {
    clientId,
    applied: applied.map((each) => each.mutation_id),
    refused,
    replaced: lost.length > 0,
  } satisfies Settled;
});

/**
 * After a restore of the server's database, the settled commands it lost go back into the outbox.
 * What the student saw goes from those that wait: the restored rows are older, and a text they saw
 * and replaced would look like another device's. Returns whether the device then holds every command after `lastMutationId` up to its last. A
 * hole, as a refused command leaves, means the outbox needs a new client id before any push.
 */
export const restore = Effect.fnUntraced(function* (lastMutationId: number, syncEpoch: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`update sync_outbox set saw = null`;
  yield* sql`
    insert into sync_outbox (mutation_id, name, version, args, at, mode)
    select mutation_id, name, version, args, at, mode from sync_settled_command
    where mutation_id > ${lastMutationId}
  `;
  yield* sql`delete from sync_settled_command where mutation_id > ${lastMutationId}`;
  yield* sql`
    update sync_meta set sync_epoch = ${syncEpoch},
      settled_mutation_id = min(settled_mutation_id, ${lastMutationId})
    where id = 1
  `;

  const [run] = yield* sql<{
    readonly low: number | null;
    readonly held: number;
    readonly last: number;
  }>`
    select (select min(mutation_id) from sync_outbox where mutation_id > ${lastMutationId}) as low,
      (select count(*) from sync_outbox where mutation_id > ${lastMutationId}) as held,
      last_mutation_id as last
    from sync_meta where id = 1
  `;

  if (run === undefined) return yield* Effect.die("The device's meta row is missing");

  return (
    run.last >= lastMutationId &&
    run.held === run.last - lastMutationId &&
    (run.held === 0 || run.low === lastMutationId + 1)
  );
});

/**
 * Gives the outbox to `clientId`, numbered from `after + 1` in the same order after `first`, and
 * keeps the settled commands of the old one in `sync_earlier_command`. A new client id starts after
 * 0. An earlier one the device takes back keeps the commands of it the server counts as settled.
 * Returns each waiting command's new mutation id by its old one.
 */
export const renumber = Effect.fnUntraced(function* (
  clientId: string,
  first: ReadonlyArray<Command> = [],
  after = 0,
) {
  const sql = yield* SqlClient.SqlClient;
  const { clientId: from } = yield* meta;
  const commands = yield* pending;

  const [row] = yield* sql<{ readonly retired: number }>`
    select coalesce(max(retired), 0) + 1 as retired from sync_earlier_command
  `;

  yield* sql`
    insert into sync_earlier_command
      (client_id, mutation_id, name, version, args, at, mode, settled_at, retired)
    select ${from}, mutation_id, name, version, args, at, mode, settled_at, ${row?.retired ?? 1}
    from sync_settled_command
  `;
  yield* sql`delete from sync_outbox`;
  yield* sql`delete from sync_settled_command`;
  yield* sql`
    insert into sync_settled_command (mutation_id, name, version, args, at, mode, settled_at)
    select mutation_id, name, version, args, at, mode, settled_at from sync_earlier_command
    where client_id = ${clientId}
  `;
  yield* sql`delete from sync_earlier_command where client_id = ${clientId}`;

  // The arguments were stored canonical, so they encode again. A sealed command seals again under
  // its new id, which the server hasn't seen.
  yield* insert(
    [...first, ...commands].map((each, index) => ({
      ...each,
      mutationId: after + index + 1,
      sealed: null,
    })),
  ).pipe(Effect.catchTags({ "CanonicalJson.Unrepresentable": Effect.die }));

  yield* sql`
    update sync_meta set client_id = ${clientId},
      last_mutation_id = ${after + first.length + commands.length}, settled_mutation_id = ${after},
      resume_through = null, return_to = null, return_after = null
    where id = 1
  `;

  return new Map(
    commands.map((each, index) => [each.mutationId, after + first.length + index + 1]),
  );
});

/** The client ids the device used before its current one and holds settled commands of. */
export const earlier = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql<{ readonly client_id: string }>`
    select client_id from sync_earlier_command group by client_id order by min(retired)
  `;

  return rows.map((row) => row.client_id);
});

const decodeEarlier = decodeRows(
  Schema.Struct({ ...commandFields, mode: Schema.Literals(["Mutate", "Seal"]) }),
);

/** Settled commands of an earlier client id that a restored server no longer holds. */
export interface Taken {
  readonly clientId: string;
  /** How many commands the server counts under the id. */
  readonly count: number;
  /** Those above `count`, in order. */
  readonly commands: ReadonlyArray<Command>;
  /**
   * They follow on from `count` with no hole, and no refusal holds an id after it, so they can go
   * again under their own ids.
   */
  readonly resumable: boolean;
}

/**
 * After a restore of the server, takes the settled commands of earlier client ids that it no
 * longer holds, those above the count it named for their id, out of `sync_earlier_command`: the
 * oldest id's first. Those it holds stay, for a restore to an older backup.
 */
export const takeEarlier = Effect.fnUntraced(function* (counts: ReadonlyMap<string, number>) {
  const sql = yield* SqlClient.SqlClient;
  const taken: Array<Taken> = [];

  for (const clientId of yield* earlier) {
    const count = counts.get(clientId);

    if (count === undefined) continue;

    const rows = yield* decodeEarlier(
      yield* sql`
        select mutation_id, name, version, args, at, mode from sync_earlier_command
        where client_id = ${clientId} and mutation_id > ${count} order by mutation_id
      `,
    );

    if (rows.length === 0) continue;

    yield* sql`
      delete from sync_earlier_command where client_id = ${clientId} and mutation_id > ${count}
    `;

    const [refused] = yield* sql<{ readonly mutation_id: number }>`
      select mutation_id from sync_rejected_command
      where client_id = ${clientId} and mutation_id > ${count} limit 1
    `;

    taken.push({
      clientId,
      count,
      commands: rows.map((row) => ({
        mutationId: row.mutation_id,
        name: row.name,
        version: row.version,
        args: row.args,
        at: row.at,
        mode: row.mode,
        writes: null,
        failure: null,
        sealed: null,
        refused: null,
        saw: null,
        lost: null,
      })),
      resumable:
        refused === undefined && rows.every((row, index) => row.mutation_id === count + index + 1),
    });
  }

  return taken;
});

/**
 * Lets nothing after `mutationId` go out under the current client id, and names where the rest goes
 * (`Meta.resumeThrough`, `Meta.returnTo`).
 */
export const resumeThrough = Effect.fnUntraced(function* (
  mutationId: number,
  returnTo: Meta["returnTo"],
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    update sync_meta set resume_through = ${mutationId},
      return_to = ${returnTo?.clientId ?? null}, return_after = ${returnTo?.after ?? null}
    where id = 1
  `;
});

export const setReplayDue = Effect.fnUntraced(function* (due: boolean) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`update sync_meta set replay_due = ${due ? 1 : 0} where id = 1`;
});

export const setSyncEpoch = Effect.fnUntraced(function* (syncEpoch: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`update sync_meta set sync_epoch = ${syncEpoch} where id = 1`;
});

/** Forgets every command, for a device another device removed. */
export const clear = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`delete from sync_outbox`;
  yield* sql`delete from sync_settled_command`;
  yield* sql`delete from sync_earlier_command`;
  yield* sql`delete from sync_rejected_command`;
  yield* sql`delete from sync_replaced`;
});

/** Starts the device over under a new client id, as on its first start. */
export const reset = Effect.fnUntraced(function* (clientId: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    update sync_meta set client_id = ${clientId}, sync_epoch = null, last_mutation_id = 0,
      settled_mutation_id = 0, resume_through = null, return_to = null, return_after = null
    where id = 1
  `;
});
