/**
 * The server engine's Postgres tables. `apps/server`'s drizzle config includes this file, so
 * drizzle-kit generates their migrations with the app's (ADR 0012), and `ServerDatabase` creates
 * them in test databases.
 */
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  customType,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export * as Tables from "./Tables.ts";

/**
 * C collation is UTF-8 byte order like SQLite's. A database created with an ICU or glibc locale
 * would otherwise list rows in another order than the device.
 */
const id = customType<{ data: string }>({ dataType: () => 'text collate "C"' });

const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => "bytea",
});

/** Versions and mutation ids stay far below 2^53, so they travel as JS numbers. */
const counter = (name: string) => bigint(name, { mode: "number" });

/**
 * One row with a random id, which only `SyncEpoch.start` writes: a new one after each restore, so
 * devices notice the rewind (ADR 0021). A migration that writes the row looks like a restore.
 */
export const syncEpoch = pgTable("sync_epoch", {
  id: uuid("id").primaryKey(),
});

/**
 * Each restore epoch the server started on, and when it first did (`SyncEpoch.start`). For 35 days
 * after a start on a restored backup, automatic key renewals wait for a fresh sign-in.
 */
export const restoreStart = pgTable("restore_start", {
  /** `SyncEpoch.current`. */
  epoch: text("epoch").primaryKey(),
  startedAt: timestamp("started_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  /** The mark of `sync_epoch` at that start. Null after a start by a release before the mark. */
  mark: text("mark"),
  /** After a restore, the last heartbeat in the backup: its data goes until then. */
  dataUntil: timestamp("data_until", { withTimezone: true, mode: "date" }),
  /** Null while the server stays closed after a restore (`SyncEpoch.open`). */
  openedAt: timestamp("opened_at", { withTimezone: true, mode: "date" }),
});

/** A unit of sync: a set of rows that the same accounts read. */
export const space = pgTable(
  "space",
  {
    id: id("id").primaryKey(),
    /** The `Sync.spaceKind` name. */
    kind: id("kind").notNull(),
    /**
     * The space this one belongs to, such as a course's or a notebook's school. A membership rule
     * grants a member of a notebook only spaces of the notebook's own parent, and only while the
     * member reads that parent.
     */
    parentId: id("parent_id"),
    /**
     * The id that rows in the parent use for this space, which membership rules name, such as a
     * course's id among its school's rows. Unique per parent and kind, not across parents.
     */
    key: id("key"),
    /**
     * Bumped under the row lock by every commit that writes the space, and stamped on the rows
     * that commit wrote, so version order is commit order (ADR 0019). 0 before the first write.
     */
    version: counter("version").notNull().default(0),
    /** A sealed space's current key epoch, `null` until a member's device opens epoch 0. */
    keyEpoch: integer("key_epoch"),
    /**
     * The highest version whose tombstone `Compaction` purged. A device whose cursor is below it
     * may hold a row deleted since, so it gets the whole space again.
     */
    floor: counter("floor").notNull().default(0),
  },
  (table) => [
    foreignKey({ columns: [table.parentId], foreignColumns: [table.id] }),
    uniqueIndex("space_parent_kind_key").on(table.parentId, table.kind, table.key),
  ],
);

/** Who reads a space, with a role. Membership is the only read rule. */
export const spaceMember = pgTable(
  "space_member",
  {
    spaceId: id("space_id").notNull(),
    accountId: id("account_id").notNull(),
    role: id("role").notNull(),
    /**
     * The space whose rows granted the membership through a `Sync.membershipRule`, such as the
     * notebook whose `Enrollment` lists a course. `null` for memberships that server code added
     * through `Spaces`. A rule only ever removes the memberships it granted itself, and leaving a
     * parent ends the memberships its child spaces granted.
     */
    grantedBy: id("granted_by"),
  },
  (table) => [
    primaryKey({ columns: [table.spaceId, table.accountId] }),
    foreignKey({ columns: [table.spaceId], foreignColumns: [space.id] }).onDelete("cascade"),
    index("space_member_account").on(table.accountId),
    index("space_member_granted_by").on(table.grantedBy),
  ],
);

/** A device's sync identity, bound to the account that registered it. */
export const syncClient = pgTable(
  "sync_client",
  {
    id: id("id").primaryKey(),
    accountId: id("account_id").notNull(),
    /** The last command the server processed, applied or refused. Commands number from 1. */
    lastMutationId: counter("last_mutation_id").notNull(),
    /**
     * The day, in UTC, the device last pushed or pulled. After 12 months `Compaction` deletes the
     * row with every command log entry still waiting for the device.
     */
    seenOn: date("seen_on", { mode: "string" })
      .notNull()
      .default(sql`current_date`),
  },
  (table) => [index("sync_client_account").on(table.accountId)],
);

/**
 * Every synced row (ADR 0018). A readable row keeps its canonical JSON in `data`. A sealed row
 * keeps its envelope and ciphertext and an empty `tbl`, because its table travels inside the
 * ciphertext. A tombstone has neither `data` nor `ct`.
 */
export const syncRow = pgTable(
  "sync_row",
  {
    spaceId: id("space_id").notNull(),
    tbl: id("tbl").notNull(),
    id: id("id").notNull(),
    version: counter("version").notNull(),
    data: jsonb("data"),
    /** A sealed row's `SealedRow.Envelope` as the device sent it, `null` for its tombstone. */
    envelope: jsonb("envelope"),
    ct: bytea("ct"),
    /**
     * The client and command that wrote the row last, so a sealed write whose base is
     * `AfterMutation` can check that nothing wrote the row since. `null` for server writes, and
     * once `Compaction` deleted that command's log entry.
     */
    writtenByClient: id("written_by_client"),
    writtenByMutation: counter("written_by_mutation"),
    /** The day, in UTC, a tombstone was written, `null` for a live row. */
    deletedOn: date("deleted_on", { mode: "string" }),
  },
  (table) => [
    primaryKey({ columns: [table.spaceId, table.tbl, table.id] }),
    foreignKey({ columns: [table.spaceId], foreignColumns: [space.id] }).onDelete("cascade"),
    index("sync_row_space_version").on(table.spaceId, table.version),
    index("sync_row_deleted_on")
      .on(table.deletedOn)
      .where(sql`deleted_on is not null`),
    index("sync_row_written_by")
      .on(table.writtenByClient, table.writtenByMutation)
      .where(sql`written_by_client is not null`),
    // The rows that name a blob, for `Blobs.names`, whose condition repeats this one.
    index("sync_row_blobs")
      .using("gin", sql`(envelope -> 'blobs') jsonb_path_ops`)
      .where(sql`envelope -> 'blobs' <> '[]'::jsonb`),
    // Tombstones a server before `deleted_on` wrote, which `Compaction` dates.
    index("sync_row_undated")
      .on(table.spaceId)
      .where(sql`deleted_on is null and data is null and ct is null`),
  ],
);

/**
 * A reset a device pages through below its space's floor, at the cursor its last page left. Pull
 * continues the reset from there instead of starting it again, while the floor is the one it
 * paged under.
 */
export const syncReset = pgTable(
  "sync_reset",
  {
    clientId: id("client_id").notNull(),
    spaceId: id("space_id").notNull(),
    /** The connection's account, so the account's deletion takes these too. */
    accountId: id("account_id").notNull(),
    version: counter("version").notNull(),
    floor: counter("floor").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.clientId, table.spaceId] }),
    foreignKey({ columns: [table.spaceId], foreignColumns: [space.id] }).onDelete("cascade"),
    index("sync_reset_account").on(table.accountId),
  ],
);

/**
 * Every command the server processed, the audit trail and the durable source of refusals: a pull
 * reads the refusals above the device's settled id from here, in the same snapshot as its rows.
 * `Compaction` deletes an entry 90 days after the server processed it.
 */
export const commandLog = pgTable(
  "command_log",
  {
    clientId: id("client_id").notNull(),
    mutationId: counter("mutation_id").notNull(),
    /** The connection's account. */
    accountId: id("account_id").notNull(),
    /** `Mutate` or `Seal`. */
    kind: id("kind").notNull(),
    /**
     * The mutator's name and version for `Mutate`. `null` for `Seal`, which names no mutator, and
     * for a command past `Bounds`, whose name or version may not fit.
     */
    name: id("name"),
    version: integer("version"),
    /**
     * `Mutate`: the arguments as sent, which only readable tables' mutators take, or once the
     * school of their spaces left, only their size (`argsBytes`). `Seal`: per write its space, id,
     * base, envelope, ciphertext size and SHA-256, and the boxes' and links' ids. Never content.
     */
    detail: jsonb("detail").notNull(),
    /**
     * The spaces a `Mutate` whose arguments `detail` keeps writes, so they can go when those
     * spaces' school leaves. `null` for other entries, and for those logged before the column.
     */
    spaceIds: text("space_ids").array(),
    /**
     * The SHA-256 of the command's JSON with sorted keys, which tells a command sent again from a
     * different one under the same id. `null` for commands logged before the column existed.
     */
    sha256: id("sha256"),
    applied: boolean("applied").notNull(),
    /** A refused command's `Refusal.Reason`, `null` when applied. */
    reason: jsonb("reason"),
    /** When the user acted, by the device's clock. */
    at: timestamp("at", { withTimezone: true, mode: "date" }).notNull(),
    /** When the server processed the command, and answered it in the push's response. */
    processedAt: timestamp("processed_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.clientId, table.mutationId] }),
    foreignKey({ columns: [table.clientId], foreignColumns: [syncClient.id] }).onDelete("cascade"),
  ],
);

/**
 * The blobs in the bucket, one row per blob and account that uploaded it (`Blobs`). Which rows name
 * a blob is in their envelopes only.
 */
export const blob = pgTable(
  "blob",
  {
    hash: id("hash").notNull(),
    /**
     * Whose quota the blob counts against. `null` once that account, or its notebook that held the
     * blob, was deleted, and for an object found in the bucket without a row.
     */
    accountId: id("account_id"),
    bytes: integer("bytes").notNull(),
    /**
     * Since when no live row names the blob, by the clock of the device that removed it, `null`
     * while one does. `Blobs.collect` deletes the blob `Blobs.keptDays` later.
     */
    unreferencedSince: timestamp("unreferenced_since", { withTimezone: true, mode: "date" }),
    /** When the bucket last didn't confirm the object's deletion, which may still happen (`settled`). */
    removeFailedAt: timestamp("remove_failed_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    uniqueIndex("blob_hash_account").on(table.hash, table.accountId),
    index("blob_account").on(table.accountId),
    index("blob_unreferenced_since")
      .on(table.unreferencedSince)
      .where(sql`unreferenced_since is not null`),
  ],
);

/** Every table, in an order that creates referenced tables first. */
export const all = {
  syncEpoch,
  restoreStart,
  space,
  spaceMember,
  syncClient,
  syncRow,
  syncReset,
  commandLog,
  blob,
};
