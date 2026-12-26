/**
 * The engine's own tables on the device, the same for every domain: drizzle-kit reads this file
 * as a second schema path next to the device schema. Their names start with `sync_` because
 * SQLite compares names without case, and a synced table named `Space` would collide.
 */
import { blob, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

export * as EngineTables from "./EngineTables.ts";

/**
 * The device's own state, one row: the client id the server knows it by, the restore epoch of its
 * last pull, the last mutation id it gave a command and the last one it settled.
 */
export const sync_meta = sqliteTable("sync_meta", {
  id: integer().primaryKey(),
  client_id: text().notNull(),
  sync_epoch: text(),
  last_mutation_id: integer().notNull(),
  settled_mutation_id: integer().notNull(),
  /** 1 after a page changed base rows the overlay hasn't been replayed on yet. */
  replay_due: integer().notNull().default(0),
  /** The generation of the account's root key that `DeviceSecrets` holds as `root-key`. */
  key_generation: integer().notNull().default(0),
  /** The formats the build that started last opened sealed rows and boxes with (`Keyring.opens`). */
  opened_with: text(),
  /**
   * Set while the device sends again, under a client id it took back after a restore, the
   * commands that settled under it: the last of them. Nothing after it goes out under that id.
   */
  resume_through: integer(),
  /**
   * The client id the device held before it took one back, and that id's count on the restored
   * server, when the commands after `resume_through` go back to it once those before it settled.
   */
  return_to: text(),
  return_after: integer(),
});

/**
 * The spaces the account reads, as the last pull listed them. `version` is the device's cursor,
 * `null` until the space's first patch. `synced_at` and `first_synced_at` are the epoch milliseconds
 * of the last and the first pull that left the space whole. A snapshot due, as after a restore,
 * clears only `synced_at`, and the space's rows wait.
 */
export const sync_space = sqliteTable("sync_space", {
  id: text().primaryKey(),
  kind: text().notNull(),
  role: text().notNull(),
  version: integer(),
  key_epoch: integer(),
  synced_at: integer(),
  first_synced_at: integer(),
  /** 1 from a restore of the server until the space is whole again: older rows may come. */
  restored: integer().notNull().default(0),
});

/**
 * Commands the server hasn't settled, in plaintext: the mutator's name, version and arguments as
 * canonical JSON, and when the user acted. Only the push seals a `Seal` command.
 */
export const sync_outbox = sqliteTable("sync_outbox", {
  mutation_id: integer().primaryKey(),
  name: text().notNull(),
  version: integer().notNull(),
  args: text().notNull(),
  at: integer().notNull(),
  mode: text({ enum: ["Mutate", "Seal"] }).notNull(),
  /** A `Seal` command's rows as its last run left them, in plaintext, which the push seals. */
  writes: text(),
  /** The refusal of a `Seal` command's last run. The push sends it without rows. */
  failure: text(),
  /**
   * The `Seal` as the push first sent it, which every resend repeats byte for byte until a `Stale`
   * answer, because the server answers a different command under a used id `ClientUnknown`.
   */
  sealed: text(),
  /**
   * The device's own refusal of a command whose blob the server will never have, which every later
   * run keeps, unlike `failure`: the rows would run fine, and only the upload can't.
   */
  refused: text(),
  /**
   * What the student saw and left in the rows a `Seal` command wrote (`Replaced.Saw`), `null` from a
   * build before it or once a restore of the server took back what they saw.
   */
  saw: text(),
  /** What the command's last run took away unseen (`Replaced.Lost`), filed once it settles. */
  lost: text(),
});

/**
 * The ciphertexts of the files the device's rows name, by hash (`BlobCache`). `uploaded` is 0 for one
 * the device made until the server took it.
 */
export const sync_blob = sqliteTable("sync_blob", {
  hash: text().primaryKey(),
  // Before the bytes, which SQLite would read through to reach a column behind them.
  uploaded: integer().notNull(),
  ct: blob({ mode: "buffer" }).notNull(),
});

/**
 * Values of encrypted rows that a replay on this device took away unseen (`Replaced`), until the
 * student restores one or lets it go: `data` is the row with the value, `part` where in it that
 * stands (`Restore.pathOf`), and `at` when it was filed. The newest of an entry and part stays.
 */
export const sync_replaced = sqliteTable(
  "sync_replaced",
  {
    space: text().notNull(),
    tbl: text().notNull(),
    id: text().notNull(),
    part: text().notNull(),
    data: text().notNull(),
    at: integer().notNull(),
  },
  (row) => [primaryKey({ columns: [row.space, row.tbl, row.id, row.part] })],
);

/**
 * The keys of encrypted spaces this device opened, one per space and key epoch. `made_here` is 1
 * for an epoch-0 key the device made itself, which it drops once the server lists an epoch.
 */
export const sync_space_key = sqliteTable(
  "sync_space_key",
  {
    space: text().notNull(),
    key_epoch: integer().notNull(),
    key: blob({ mode: "buffer" }).notNull(),
    made_here: integer().notNull().default(0),
  },
  (row) => [primaryKey({ columns: [row.space, row.key_epoch] })],
);

/**
 * The key boxes that delivered each epoch key: the box's signature as its row's JSON holds it, and
 * the key it delivered. A key seals and goes into a renewal's history only while one of its boxes
 * is listed (`Keyring.currentKey`). The key column makes a key an older build replaced, which
 * writes no rows here, count for none of the old key's boxes.
 */
export const sync_key_box = sqliteTable(
  "sync_key_box",
  {
    space: text().notNull(),
    key_epoch: integer().notNull(),
    signature: text().notNull(),
    key: blob({ mode: "buffer" }).notNull(),
  },
  (row) => [primaryKey({ columns: [row.space, row.key_epoch, row.signature] })],
);

/**
 * The renewals of the account's root key the server took, as it answered them with its receipt, by
 * the generation each made, for 35 days after `kept_at`. After a restore of the server took one
 * back, the device sends it again (`SyncClient.toResend`).
 */
export const sync_key_operation = sqliteTable("sync_key_operation", {
  generation: integer().primaryKey(),
  operation: text().notNull(),
  kept_at: integer().notNull(),
});

/**
 * The hold after a rejoin of the server's key chain, one row while it stands (`Rejoin`): `kept` has
 * the renewals the device kept on the chain it left, as `sync_key_operation` held them, and
 * `renewal` the record the student's review renews to, `null` until it names one.
 */
export const sync_rejoin = sqliteTable("sync_rejoin", {
  id: integer().primaryKey(),
  kept: text().notNull(),
  renewal: text(),
});

/**
 * Every encrypted row the device holds. An opened one names its table, so its base row can be
 * found again. A parked one keeps its envelope and ciphertext until its key arrives or an update
 * knows its format.
 */
export const sync_sealed_row = sqliteTable(
  "sync_sealed_row",
  {
    space: text().notNull(),
    id: text().notNull(),
    version: integer().notNull(),
    tbl: text(),
    envelope: text(),
    ct: blob({ mode: "buffer" }),
  },
  (row) => [primaryKey({ columns: [row.space, row.id] })],
);

/**
 * Commands the server applied, kept for 7 days after `settled_at`, so that after a restore of the
 * server's database (`Sync.EpochChanged`) the device can send them again.
 */
export const sync_settled_command = sqliteTable("sync_settled_command", {
  mutation_id: integer().primaryKey(),
  name: text().notNull(),
  version: integer().notNull(),
  args: text().notNull(),
  at: integer().notNull(),
  mode: text({ enum: ["Mutate", "Seal"] }).notNull(),
  settled_at: integer().notNull(),
});

/**
 * The same, for the client ids the device used before its current one, which a new client id
 * numbers again from 1. `retired` counts the moves to a new client id, so the oldest id's commands
 * go first.
 */
export const sync_earlier_command = sqliteTable(
  "sync_earlier_command",
  {
    client_id: text().notNull(),
    mutation_id: integer().notNull(),
    name: text().notNull(),
    version: integer().notNull(),
    args: text().notNull(),
    at: integer().notNull(),
    mode: text({ enum: ["Mutate", "Seal"] }).notNull(),
    settled_at: integer().notNull(),
    retired: integer().notNull(),
  },
  (row) => [primaryKey({ columns: [row.client_id, row.mutation_id] })],
);

/**
 * Commands the server or the device refused, with the reason as JSON, until the user dismisses or
 * redoes them. Keyed by the client id they were sent under, because a new client id numbers again
 * from 1. One the device refused before it was queued stands at `Outbox.filedAt`.
 */
export const sync_rejected_command = sqliteTable(
  "sync_rejected_command",
  {
    client_id: text().notNull(),
    mutation_id: integer().notNull(),
    name: text().notNull(),
    version: integer().notNull(),
    args: text().notNull(),
    at: integer().notNull(),
    reason: text().notNull(),
  },
  (row) => [primaryKey({ columns: [row.client_id, row.mutation_id] })],
);
