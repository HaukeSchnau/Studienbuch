/**
 * How an encrypted command leaves the device. Each run keeps the command's rows as drafts with the
 * base they were computed from, and only the push seals them, under the space's current key epoch.
 * A notebook without an epoch gets epoch 0, a key the device makes and boxes to its own account.
 */
import { CryptoSuite, SealedRow, SpaceKey } from "@stu/e2ee";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import type { Sync } from "../definition/Sync.ts";
import { Command } from "../protocol/Command.ts";
import { Refusal } from "../protocol/Refusal.ts";
import type { Tx } from "../transaction/Tx.ts";
import { Keyring } from "./Keyring.ts";
import type { Outbox } from "./Outbox.ts";

export * as Sealing from "./Sealing.ts";

const encoder = new TextEncoder();

/** Whether the draft's ciphertext would exceed what the server stores (`Sync.TooLarge`). */
export const tooLarge = (draft: Outbox.Draft) =>
  draft.data !== null &&
  SealedRow.overhead +
    SealedRow.paddedLength(
      4 + encoder.encode(draft.table).length + encoder.encode(draft.data).length,
    ) >
    Command.maxSealedBytes;

/**
 * The rows a run wrote, as drafts. `writer` names the waiting command that last wrote a row, so a
 * batch can write one row twice before the server confirmed the first. A row the device can't
 * read refuses the command as `Refusal.Unreadable`, and one whose id a live row of another
 * encrypted table holds in the device's view as `Refusal.IdTaken`.
 */
export const drafts = Effect.fnUntraced(function* <E, R>(
  definition: Sync.Definition,
  written: ReadonlyArray<Tx.Written>,
  writer: (space: string, id: string) => Effect.Effect<Option.Option<number>, E, R>,
) {
  const sql = yield* SqlClient.SqlClient;
  const result: Array<Outbox.Draft> = [];

  const sealedTables = definition.tables.flatMap((table) =>
    table.class === "encrypted" ? [table.name] : [],
  );

  for (const row of written) {
    const [pending] = yield* sql<{ readonly data: string | null }>`
      select data from pending_row where space = ${row.space} and tbl = ${row.table} and id = ${row.id}
    `;

    const [stored] = yield* sql<{ readonly version: number; readonly tbl: string | null }>`
      select version, tbl from sync_sealed_row where space = ${row.space} and id = ${row.id}
    `;

    if (stored !== undefined && stored.tbl === null) {
      return yield* Refusal.Unreadable.make({ space: row.space, id: row.id });
    }

    // Only encrypted tables share the server's ids, and naming them makes this a key lookup each.
    // The table the last pull opened here counts too, as a newer app's table this build lacks.
    const others = sealedTables.concat(stored?.tbl ?? []).filter((table) => table !== row.table);

    const [taken] =
      others.length === 0
        ? []
        : yield* sql<{ readonly tbl: string }>`
            select tbl from sync_row_view
            where space = ${row.space} and ${sql.in("tbl", others)} and id = ${row.id}
            limit 1
          `;

    if (taken !== undefined) {
      const { space, table, id } = row;

      return yield* Refusal.IdTaken.make({ space, id, table, heldBy: taken.tbl });
    }

    const earlier = yield* writer(row.space, row.id);

    const base = Option.isSome(earlier)
      ? Command.AfterMutation.make({ mutationId: earlier.value })
      : stored === undefined
        ? Command.Absent.make({})
        : Command.AtVersion.make({ version: stored.version });

    result.push({ ...row, data: pending?.data ?? null, base });
  }

  return result;
});

/**
 * Why a sealed command can't go out yet: no account keys, no current key for the space's epoch
 * (`Keyring.currentKey`), no drafts while its space comes back whole or before a run's verdict, an
 * older listed epoch than a key the device holds (`old-epoch`), or a rejoin before the student's
 * review (`rejoined`, `Rejoin`). The push stops before it, and the round retries.
 */
export type Blocked = "locked" | "key-missing" | "held" | "old-epoch" | "rejoined";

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

    writes.push({ space: draft.space, id: draft.id, base: draft.base, ...sealed });
  }

  return Command.Seal.make({ mutationId: command.mutationId, at, writes, boxes, links: [] });
});
