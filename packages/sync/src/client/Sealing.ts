/**
 * How an encrypted command leaves the device. Each run keeps the command's rows as drafts with the
 * base they were computed from, and only the push seals them, under the space's current key epoch.
 * A notebook without an epoch gets epoch 0, a key the device makes and boxes to its own account.
 */
import { CryptoSuite, SealedRow, SpaceKey } from "@stu/e2ee";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Attachments } from "../definition/Attachments.ts";
import type { Sync } from "../definition/Sync.ts";
import { Command } from "../protocol/Command.ts";
import { Refusal } from "../protocol/Refusal.ts";
import type { Tx } from "../transaction/Tx.ts";
import { Keyring } from "./Keyring.ts";
import type { Outbox } from "./Outbox.ts";

export * as Sealing from "./Sealing.ts";

const encoder = new TextEncoder();

const encodeWritten = Schema.encodeEffect(
  Schema.Struct({ space: Schema.String, table: Schema.String, id: Schema.String }).pipe(
    Schema.Array,
    Schema.fromJsonString,
  ),
);

/** Whether the draft's ciphertext would exceed what the server stores (`Sync.TooLarge`). */
export const tooLarge = (draft: Outbox.Draft) =>
  draft.data !== null &&
  SealedRow.overhead +
    SealedRow.paddedLength(
      4 + encoder.encode(draft.table).length + encoder.encode(draft.data).length,
    ) >
    Command.maxSealedBytes;

/**
 * `envelope` with the blobs a row of this content names. The list goes out empty too, because the
 * server keeps the one it has for an envelope without any.
 */
export const listing = (envelope: SealedRow.Envelope, data: string) =>
  SealedRow.naming(envelope, Attachments.hashesOf(data));

/** `draft` based on the last of `writers` to write its row, unless a later command is its base. */
export const after = (draft: Outbox.Draft, writers: Outbox.Writers): Outbox.Draft =>
  draft.base._tag === "AfterMutation"
    ? draft
    : Option.match(writers.last(draft.space, draft.id), {
        onNone: () => draft,
        onSome: (mutationId) => ({ ...draft, base: Command.AfterMutation.make({ mutationId }) }),
      });

/**
 * The rows a run wrote, as drafts. `writers` holds the waiting commands before it, so a batch can
 * write one row twice before the server confirmed the first. A row the device can't read refuses
 * the command as `Refusal.Unreadable`, and one whose id a live row of another encrypted table holds
 * in the device's view as `Refusal.IdTaken`.
 */
export const drafts = Effect.fnUntraced(function* (
  definition: Sync.Definition,
  written: ReadonlyArray<Tx.Written>,
  writers: Outbox.Writers,
) {
  const sql = yield* SqlClient.SqlClient;

  if (written.length === 0) return [];

  const sealedTables = definition.tables.flatMap((table) =>
    table.class === "encrypted" ? [table.name] : [],
  );

  // One statement for all rows, since on the web each is a message to SQLite's worker. Only
  // encrypted tables share the server's ids, and naming them makes `heldBy` a key lookup each. The
  // table the last pull opened here counts too, as a newer app's table this build lacks.
  const found = yield* sql<{
    readonly data: string | null;
    readonly version: number | null;
    readonly tbl: string | null;
    readonly heldBy: string | null;
  }>`
    select pending.data, sealed.version, sealed.tbl, (
      select other.tbl from sync_row_view as other
      where other.space = row.value ->> '$.space' and other.id = row.value ->> '$.id'
        and other.tbl in (${sql.csv(sealedTables.map((table) => sql`${table}`))}, sealed.tbl)
        and other.tbl <> row.value ->> '$.table'
      limit 1
    ) as "heldBy"
    from json_each(${yield* Effect.orDie(encodeWritten(written))}) as row
    left join pending_row as pending on pending.space = row.value ->> '$.space'
      and pending.tbl = row.value ->> '$.table' and pending.id = row.value ->> '$.id'
    left join sync_sealed_row as sealed on sealed.space = row.value ->> '$.space'
      and sealed.id = row.value ->> '$.id'
    order by row.key
  `;

  const result: Array<Outbox.Draft> = [];

  for (const [{ space, table, id }, { data, version, tbl, heldBy }] of Arr.zip(written, found)) {
    if (version !== null && tbl === null) return yield* Refusal.Unreadable.make({ space, id });

    if (heldBy !== null) return yield* Refusal.IdTaken.make({ space, id, table, heldBy });

    const base = version === null ? Command.Absent.make({}) : Command.AtVersion.make({ version });
    result.push(after({ space, table, id, data, base }, writers));
  }

  return result;
});

/**
 * Why a sealed command can't go out yet, which stops the push before it. `held`: no drafts before a
 * run's verdict, or while its space comes back whole. `old-epoch`: the server lists an older epoch
 * than a key here. `rejoined`: before the student's review (`Rejoin`). `uploading`: a blob goes first.
 */
export type Blocked = "locked" | "key-missing" | "held" | "old-epoch" | "rejoined" | "uploading";

/**
 * Seals a command's drafts for the push. `opening` holds the spaces this batch already opens epoch
 * 0 in, so only the first command that writes there carries the box.
 */
export const seal = Effect.fnUntraced(function* (
  command: Outbox.Command,
  actor: string,
  keyring: Keyring.Keyring,
  opening: Set<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const writes: Array<Command.SealedWrite> = [];
  const boxes: Array<SpaceKey.KeyBox> = [];
  const at = DateTime.makeUnsafe(command.at);

  if (command.writes === null && command.failure === null) return "held" satisfies Blocked;

  // A command whose last run refused leaves without rows: its id is used, and the device shows
  // its own reason once the id settles.
  const drafts = command.failure === null ? (command.writes ?? []) : [];

  for (const draft of drafts) {
    const [space] = yield* sql<{ readonly key_epoch: number | null }>`
      select key_epoch from sync_space where id = ${draft.space}
    `;

    const [held] = yield* sql<{ readonly newest: number | null }>`
      select max(key_epoch) as newest from sync_space_key
      where space = ${draft.space} and made_here = 0
    `;

    const epoch = space?.key_epoch ?? 0;
    const opened = space !== undefined && space.key_epoch !== null;

    // A renewal opened a newer epoch than the server lists. Whoever holds an older one, as a lost
    // phone does, could read what goes out under it, so nothing does until it lists the newest.
    // Every delivered key counts, current or not: a server can't lower the floor by hiding a box.
    if ((held?.newest ?? 0) > epoch) return "old-epoch" satisfies Blocked;

    const stored = opened
      ? yield* Keyring.currentKey(draft.space, epoch)
      : yield* Keyring.spaceKey(draft.space, epoch);

    if (opened && Option.isNone(stored)) return "key-missing" satisfies Blocked;

    // Epoch 0 of a notebook nobody wrote yet: the device's own key, boxed to its own account, so a
    // locked device makes none. It keeps the key before it leaves, so a resent command seals under
    // the same key.
    const account = opened ? Option.none<Keyring.Account>() : yield* keyring.account;

    if (!opened && Option.isNone(account)) return "locked" satisfies Blocked;

    const key = Option.isSome(stored) ? stored.value : yield* SpaceKey.generate;

    if (Option.isSome(account)) {
      if (Option.isNone(stored)) yield* Keyring.keepOwn(draft.space, key);

      if (!opening.has(draft.space)) {
        boxes.push(
          yield* SpaceKey.box(
            draft.space,
            [{ epoch: 0, key }],
            account.value.record,
            account.value.keys,
          ).pipe(Effect.orDie),
        );
        opening.add(draft.space);
      }
    }

    const sealed =
      draft.data === null
        ? {
            envelope: SealedRow.Envelope.make({
              format: SealedRow.format,
              suite: CryptoSuite.id,
              keyEpoch: epoch,
              author: actor,
            }),
            ct: null,
          }
        : yield* SealedRow.seal(
            { space: draft.space, id: draft.id, table: draft.table, json: draft.data },
            actor,
            epoch,
            key,
          ).pipe(Effect.orDie);

    const envelope = draft.data === null ? sealed.envelope : listing(sealed.envelope, draft.data);

    writes.push({ space: draft.space, id: draft.id, base: draft.base, envelope, ct: sealed.ct });
  }

  return Command.Seal.make({ mutationId: command.mutationId, at, writes, boxes, links: [] });
});
