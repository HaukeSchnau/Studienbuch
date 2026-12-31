/**
 * The device's own copies of its rows' files, as ciphertexts in `sync_blob`: those it made, from the
 * transaction of their command on, and those it downloaded. Which blobs a row names is read from the
 * row's content (`Attachments`), never from an envelope. Every function runs on the caller's
 * connection, inside its transaction where it has one.
 */
import type { SealedBlob } from "@stu/e2ee";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Attachments } from "../definition/Attachments.ts";
import { Restore } from "../definition/Restore.ts";
import type { Refusal } from "../protocol/Refusal.ts";
import { Outbox } from "./Outbox.ts";

export * as BlobCache from "./BlobCache.ts";

/** A row's attachments as the table `file`, one per file, and the blob each names. */
const files = (sql: SqlClient.SqlClient, json: "data" | "draft") =>
  json === "data"
    ? sql`json_each(data, ${`$.${Attachments.field}`}) as file`
    : sql`json_each(draft.value ->> '$.data', ${`$.${Attachments.field}`}) as file`;

/** `null` for a file of a shape this build doesn't know, on whose value `->>` would fail. */
const named = (sql: SqlClient.SqlClient) =>
  sql`case when file.type = 'object' then file.value ->> '$.blob' end`;

/** The waiting commands and the blobs the rows of their last run name, each with that row. */
const waiting = (sql: SqlClient.SqlClient) => sql`
  select outbox.mutation_id, outbox.at, draft.value ->> '$.space' as space,
    draft.value ->> '$.id' as id, ${named(sql)} as hash
  from sync_outbox as outbox, json_each(outbox.writes) as draft, ${files(sql, "draft")}
`;

/** Keeps a blob: one the device made, which it still has to upload, or one it downloaded. */
export const keep = Effect.fnUntraced(function* (
  { hash, ct }: Pick<SealedBlob.Sealed, "hash" | "ct">,
  from: "made" | "downloaded",
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    insert into sync_blob (hash, ct, uploaded) values (${hash}, ${ct}, ${from === "made" ? 0 : 1})
    on conflict (hash) do nothing
  `;
});

export const read = Effect.fnUntraced(function* (hash: string) {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql<{ readonly ct: Uint8Array }>`
    select ct from sync_blob where hash = ${hash}
  `;

  return Option.map(Option.fromNullishOr(row), ({ ct }) => new Uint8Array(ct));
});

/** The waiting commands whose rows name a blob the server doesn't have yet. */
export const uploading = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql<{ readonly mutation_id: number }>`
    select distinct named.mutation_id from (${waiting(sql)}) as named
    join sync_blob as blob on blob.hash = named.hash
    where blob.uploaded = 0
  `;

  return new Set(rows.map((row) => row.mutation_id));
});

/** The blob to upload next: the one the oldest waiting command needs, with where and when it was made. */
export const nextUpload = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql<{
    readonly hash: string;
    readonly ct: Uint8Array;
    readonly space: string;
    readonly at: number;
  }>`
    select blob.hash, blob.ct, named.space, named.at from (${waiting(sql)}) as named
    join sync_blob as blob on blob.hash = named.hash
    where blob.uploaded = 0
    order by named.mutation_id limit 1
  `;

  return Option.map(Option.fromNullishOr(row), ({ hash, ct, space, at }) => ({
    hash,
    ct: new Uint8Array(ct),
    from: { space, at: DateTime.makeUnsafe(at) },
  }));
});

export const uploaded = Effect.fnUntraced(function* (hash: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`update sync_blob set uploaded = 1 where hash = ${hash}`;
});

/**
 * The server lacks these blobs, so the ones the device holds go up again. Answers those it doesn't
 * hold, which it can never send.
 */
export const missing = Effect.fnUntraced(function* (hashes: ReadonlyArray<string>) {
  const sql = yield* SqlClient.SqlClient;

  const held = yield* sql<{ readonly hash: string }>`
    update sync_blob set uploaded = 0 where ${sql.in("hash", hashes)} returning hash
  `;

  const found = new Set(held.map((row) => row.hash));

  return hashes.filter((hash) => !found.has(hash));
});

const decodeRestore = Schema.decodeUnknownOption(Schema.fromJsonString(Restore.Args));

/**
 * Refuses the oldest waiting command whose rows name a blob the server will never have, and drops
 * what the push sealed from there on, for the caller's replay. `none` without such a command.
 * A `Restore` goes on `without` a blob the user took off again or that is `gone`, one that neither the
 * server nor another try brings back: the server deletes a file weeks before its card ends.
 */
export const refuse = Effect.fnUntraced(function* (
  hash: string,
  reason: Refusal.Reason,
  gone: boolean,
) {
  const sql = yield* SqlClient.SqlClient;

  const [command] = yield* sql<{
    readonly mutation_id: number;
    readonly name: string;
    readonly args: string;
  }>`
    select mutation_id, name, args from sync_outbox
    where mutation_id = (
      select min(mutation_id) from (${waiting(sql)}) as named where named.hash = ${hash}
    )
  `;

  if (command === undefined) return "none" as const;

  // Those that a later change of the user's own took off the row again, or that went with the row.
  const undone = (yield* sql<{ readonly hash: string }>`
    select named.hash from (${waiting(sql)}) as named
    where named.mutation_id = ${command.mutation_id} and exists (
      select 1 from sync_outbox as later, json_each(later.writes) as draft
      where draft.value ->> '$.space' = named.space and draft.value ->> '$.id' = named.id
        and later.mutation_id > (
          select max(mutation_id) from (${waiting(sql)}) as last
          where last.hash = named.hash and last.space = named.space and last.id = named.id
        )
    )
  `).map((row) => row.hash);

  const restored = Restore.isOne(command.name) ? decodeRestore(command.args) : Option.none();

  if (Option.isSome(restored)) {
    const { row, ...args } = restored.value;

    // All of them at once: what a refused command still names comes back with a retry.
    const left = [...undone, ...(gone ? [hash] : [])].reduce(Attachments.without, row);

    if (left !== row) {
      yield* Outbox.amend(command.mutation_id, { ...args, row: left });

      return "without" as const;
    }
  }

  // Its arguments name the blob it brought. Another's text would be gone with it, without a word.
  const isUndone = undone.includes(hash) && command.args.includes(hash);

  yield* Outbox.refuse(
    command.mutation_id,
    isUndone ? { ...reason, [Outbox.undone]: true } : reason,
  );

  return "refused" as const;
});

const isHash = Schema.is(Attachments.Ref.fields.blob);

/**
 * The blobs the device lacks: those the server's rows name, in the rows' order, each with the newest
 * version of a row that names it, then those only a replaced entry names (`Replaced`), at version 0.
 */
export const wanted = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql<{ readonly hash: string | null; readonly version: number }>`
    select ${named(sql)} as hash, base_row.version
    from base_row
    join sync_sealed_row as sealed on sealed.space = base_row.space and sealed.id = base_row.id
      and sealed.tbl = base_row.tbl,
      ${files(sql, "data")}
    where not exists (select 1 from sync_blob where sync_blob.hash = ${named(sql)})
    union all
    select ${named(sql)}, 0 from sync_replaced as kept, ${files(sql, "data")}
    where not exists (select 1 from sync_blob where sync_blob.hash = ${named(sql)})
  `;

  const wanted = new Map<string, number>();

  for (const { hash, version } of rows) {
    if (isHash(hash)) wanted.set(hash, Math.max(version, wanted.get(hash) ?? 0));
  }

  return wanted;
});

/**
 * Deletes the blobs nothing on the device names any more. A command names one while it waits, for
 * the 7 days a restore of the server may ask for it again, and while its refusal can be redone, and
 * a replaced entry while the student can take it back (`Replaced`), also before its command settled.
 * A parked row may name any, so nothing goes while one waits for its key.
 */
export const sweep = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const [any] = yield* sql`
    select 1 from sync_blob
    where not exists (select 1 from sync_sealed_row where tbl is null) limit 1
  `;

  if (any === undefined) return;

  const inCommands = (table: string, column = "args") =>
    sql`not exists (
      select 1 from ${sql(table)} as command where instr(command.${sql(column)}, blob.hash) > 0
    )`;

  yield* sql`
    delete from sync_blob where hash in (
      select blob.hash from sync_blob as blob
      where ${inCommands("sync_outbox")} and ${inCommands("sync_settled_command")}
        and ${inCommands("sync_earlier_command")} and ${inCommands("sync_rejected_command")}
        and ${inCommands("sync_outbox", "lost")}
        and not exists (select 1 from sync_replaced as kept where instr(kept.data, blob.hash) > 0)
        and blob.hash not in (
          select ${named(sql)} from base_row, ${files(sql, "data")}
          where tbl in (select distinct tbl from sync_sealed_row) and ${named(sql)} is not null
          union
          select ${named(sql)} from pending_row, ${files(sql, "data")}
          where ${named(sql)} is not null
        )
    )
  `;
});

/** Of `blobs`, one the rows of `writes` don't name, which their mutator dropped by a bug. */
export const unnamed = (
  blobs: ReadonlyArray<SealedBlob.Sealed>,
  writes: ReadonlyArray<Outbox.Draft>,
) => {
  const inRows = new Set(
    writes.flatMap(({ data }) => (data === null ? [] : Attachments.hashesOf(data))),
  );

  return blobs.find(({ hash }) => !inRows.has(hash));
};
