/**
 * The next key epoch of every sealed space of an account, opened in the transaction that renews
 * its root key (`KeyStore.rotate` in `apps/server`), whose caller holds the account exclusively.
 * The new boxes carry the older keys, so the new root key alone reads the whole history.
 */
import { type AccountKey, CryptoSuite, SpaceKey } from "@stu/e2ee";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Decision } from "./Decision.ts";
import { Pokes } from "./Pokes.ts";
import { SealCommand } from "./SealCommand.ts";

export * as Rekey from "./Rekey.ts";

/** The device read other spaces, epochs or members than the server holds now. */
export class Stale extends Schema.TaggedError<Stale, { readonly brand: unique symbol }>()(
  "Rekey.Stale",
  {},
) {}

/** A box isn't the renewal's own: another author or generation, or a signature that fails. */
export class Forged extends Schema.TaggedError<Forged, { readonly brand: unique symbol }>()(
  "Rekey.Forged",
  {},
) {}

/**
 * Locks the sealed spaces `account` is a member of, in the order a `Seal` locks them, and answers
 * each one's current key epoch.
 */
export const lock = Effect.fn("Rekey.lock")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql<{ readonly id: string }>`
    select s.id from space s join space_member m on m.space_id = s.id
    where m.account_id = ${account} and s.key_epoch is not null
  `;

  const locked = yield* Decision.lockRows(
    account,
    rows.map((row) => row.id),
  );

  // Only a renewal moves a space's epoch past 0, and none ends it.
  return new Map(
    [...locked].flatMap(([space, row]) => (row.keyEpoch === null ? [] : [[space, row.keyEpoch]])),
  );
});

/**
 * Writes `boxes`, which open the next key epoch of each space `lock` answered, and pokes the
 * spaces' members on commit. Each space takes one box per member at its current epoch plus one, sealed by
 * `account` at the generation of `record`, which signs it, and the account's own box is sealed to
 * that generation. Answers the spaces' new versions.
 */
export const open = Effect.fn("Rekey.open")(function* (
  account: string,
  epochs: ReadonlyMap<string, number>,
  boxes: ReadonlyArray<SpaceKey.KeyBox>,
  record: AccountKey.Record,
) {
  const opened: Array<{ readonly space: string; readonly opened: number }> = [];

  if (boxes.some((box) => !epochs.has(box.space))) return yield* Stale.make();

  for (const [space, epoch] of epochs) {
    const ofSpace = boxes.filter((box) => box.space === space);

    if (!(yield* SealCommand.opensNext(space, epoch + 1, ofSpace, ofSpace))) {
      return yield* Stale.make();
    }

    opened.push({ space, opened: epoch + 1 });
  }

  for (const box of boxes) {
    const toNewKey = box.recipient !== account || box.recipientGeneration === record.generation;

    const known =
      box.format === SpaceKey.format && box.suite === CryptoSuite.id && box.author === account;

    if (!toNewKey || !known || !(yield* SpaceKey.verifyBox(box, record))) {
      return yield* Forged.make();
    }
  }

  const advanced = yield* SealCommand.commit(opened, yield* SealCommand.boxPuts(boxes), null);

  yield* Pokes.notify({ spaces: advanced, accounts: [] });

  return advanced;
});
