/**
 * The key chains and recovery wrappers of accounts (recovery.md, section 7). Each row keeps the
 * `@stu/e2ee` record, statement or seal as the device sent it, in its JSON codec, beside the
 * columns the server looks it up by. The server holds public keys, signatures and sealed root keys
 * only. Deleting an account deletes all of it.
 */
import {
  boolean,
  bytea,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { AuthTables } from "../auth/AuthTables.ts";

export * as KeyTables from "./KeyTables.ts";

const createdAt = () =>
  timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow();

/** One generation of an account's root key: its public keys, self-signature and link. */
export const accountKey = pgTable(
  "account_key",
  {
    accountId: text("account_id").notNull(),
    generation: integer("generation").notNull(),
    /** `AccountKey.Record`. */
    record: jsonb("record").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.accountId, table.generation] }),
    foreignKey({ columns: [table.accountId], foreignColumns: [AuthTables.user.id] }).onDelete(
      "cascade",
    ),
  ],
);

/** One way back to the root key: a device, a passkey's PRF output or a Notfallkarte. */
export const keyWrapper = pgTable(
  "key_wrapper",
  {
    accountId: text("account_id").notNull(),
    /** Chosen by the device that created it, unique within the account. */
    id: text("id").notNull(),
    /** `Wrapper.kindByte`. */
    kind: smallint("kind").notNull(),
    /** The passkey's credential id for a `prf` wrapper, empty for the other kinds. */
    credentialId: text("credential_id").notNull(),
    /** `Wrapper.Statement`. */
    statement: jsonb("statement").notNull(),
    /**
     * The session that added it, so a device's wrapper belongs to the device that made it. `null`
     * for what the demo seed publishes. A device on a new session sends its key again under a new
     * id, bound to that one (`NotebookKeys.reconcile`).
     */
    createdBySession: text("created_by_session"),
    /**
     * For a Notfallkarte the student hasn't confirmed yet, the SHA-256 of the login that confirms it
     * (`KeyStore.confirmCard`). Such a card opens the notebook and counts for nothing. `null` once it
     * is confirmed, for one from an app that confirms none, and for every other kind.
     */
    unconfirmedLogin: text("unconfirmed_login"),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.accountId, table.id] }),
    index("key_wrapper_kind").on(table.accountId, table.kind, table.credentialId),
    index("key_wrapper_session").on(table.createdBySession),
    foreignKey({ columns: [table.accountId], foreignColumns: [AuthTables.user.id] }).onDelete(
      "cascade",
    ),
  ],
);

/**
 * An account whose root key is due for renewal because a device was removed. Its sealed writes
 * wait until a device renews the key (`KeyStore.rotate`), which deletes the row.
 */
export const keyRenewal = pgTable(
  "key_renewal",
  {
    accountId: text("account_id").primaryKey(),
    /**
     * The SHA-256 of each ended session's token whose end made the renewal due, which the renewal
     * keeps, so that sending it again after a restore ends them again (`KeyStore.resend`).
     */
    endedSessions: text("ended_sessions")
      .array()
      .notNull()
      .default(sql`'{}'`),
    /** Read by the release before only, whose renewals then drop the links of ended sessions. */
    dropEndedLinks: boolean("drop_ended_links").notNull().default(true),
    /** When the newest reason to renew came. A session from before it adds nothing (`KeyStore.admit`). */
    dueAt: timestamp("due_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    /** The session whose step was that reason, which may still add its device. None for the console. */
    dueBy: text("due_by"),
  },
  (table) => [
    foreignKey({ columns: [table.accountId], foreignColumns: [AuthTables.user.id] }).onDelete(
      "cascade",
    ),
  ],
);

/**
 * Each renewal of an account's root key the server took, as its devices keep it (`Keys.Kept`): the
 * rotation as sent and what it ended, with the server's receipt. Served with the own seal for 35
 * days, so a device can send it again after a restore took it back (`KeyStore.replay`), and then
 * deleted by the hourly `retention` job (`KeyStore.forgetKept`).
 */
export const keyOperation = pgTable(
  "key_operation",
  {
    accountId: text("account_id").notNull(),
    generation: integer("generation").notNull(),
    /** `Keys.Kept`. */
    kept: jsonb("kept").notNull(),
    /** When the server took it, or took it again after a restore (`KeyStore.keptDays`). */
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.accountId, table.generation] }),
    foreignKey({ columns: [table.accountId], foreignColumns: [AuthTables.user.id] }).onDelete(
      "cascade",
    ),
  ],
);

/**
 * The passkeys that opened the notebook when a renewal last left their links out (`KeyStore.renew`),
 * so the app can ask the student to use each once more. It counts only while no link opens the
 * notebook with the passkey, so nothing deletes a row before the account goes.
 */
export const droppedLink = pgTable(
  "dropped_link",
  {
    accountId: text("account_id").notNull(),
    /** The passkey's credential id, as `key_wrapper` has it. */
    credentialId: text("credential_id").notNull(),
    droppedAt: timestamp("dropped_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.accountId, table.credentialId] }),
    foreignKey({ columns: [table.accountId], foreignColumns: [AuthTables.user.id] }).onDelete(
      "cascade",
    ),
  ],
);

/** The accounts a device sent renewals again for since the server started on a restore epoch. */
export const keyResent = pgTable(
  "key_resent",
  {
    accountId: text("account_id").notNull(),
    epoch: text("epoch").notNull(),
    /** The re-send dropped a Notfallkarte made in the time the restore took back (`Keys.State`). */
    droppedCard: boolean("dropped_card").notNull().default(false),
    /**
     * By space id, the newest key epoch the renewals sent again had opened. Renewals stay due until
     * the space reaches it (`KeyStore.belowResent`), and then `KeyStore.forgetKept` drops it.
     */
    awaitedEpochs: jsonb("awaited_epochs").notNull().default({}),
  },
  (table) => [
    primaryKey({ columns: [table.accountId, table.epoch] }),
    foreignKey({ columns: [table.accountId], foreignColumns: [AuthTables.user.id] }).onDelete(
      "cascade",
    ),
  ],
);

/**
 * The Notfallkarten a newer card retired, so a device that sends one again after a lost answer
 * can't make it the account's card once more.
 */
export const retiredCard = pgTable(
  "retired_card",
  {
    accountId: text("account_id").notNull(),
    /** SHA-256 of the card's wrapper public key: 32 bytes, whatever the key's size. */
    digest: bytea("digest").notNull(),
    retiredAt: timestamp("retired_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.accountId, table.digest] }),
    foreignKey({ columns: [table.accountId], foreignColumns: [AuthTables.user.id] }).onDelete(
      "cascade",
    ),
  ],
);

/**
 * A new card that will sign in in place of another (`CardLogins.signsIn`) and waits for its
 * read-back (`KeyStore.newCard`), checked as `key_wrapper` would take it. It signs in nowhere and retires nothing until the session
 * that made it confirms it, and goes with that session.
 */
export const pendingCard = pgTable("pending_card", {
  sessionId: text("session_id")
    .primaryKey()
    .references(() => AuthTables.session.id, { onDelete: "cascade" }),
  /** The card login's SHA-256, as `auth_account` keeps it once confirmed (`CardLogins.digest`). */
  login: text("login").notNull(),
  /** `Wrapper.Statement`. */
  statement: jsonb("statement").notNull(),
  /** `Wrapper.Seal`. */
  seal: jsonb("seal").notNull(),
  createdAt: createdAt(),
});

/** The root key of one generation, sealed to one wrapper's public key. */
export const keyWrapperSeal = pgTable(
  "key_wrapper_seal",
  {
    accountId: text("account_id").notNull(),
    wrapperId: text("wrapper_id").notNull(),
    generation: integer("generation").notNull(),
    /** `Wrapper.Seal`. */
    seal: jsonb("seal").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.accountId, table.wrapperId, table.generation] }),
    foreignKey({
      columns: [table.accountId, table.wrapperId],
      foreignColumns: [keyWrapper.accountId, keyWrapper.id],
    }).onDelete("cascade"),
  ],
);

/**
 * What happened to an account's keys. M1 records seal fetches only, for `Keys.fetchSeals`'s daily
 * limit and so that on request we can list them for the student, who may spot one that wasn't
 * theirs; no screen shows them. The `expiry` job deletes them after 12 months.
 */
export const recoveryEvent = pgTable(
  "recovery_event",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: text("account_id").notNull(),
    /** `sealsFetched`. */
    kind: text("kind").notNull(),
    /** The kind of wrapper whose seals were fetched: `prf` or `code`. */
    method: text("method").notNull(),
    /** The passkey's credential id for `prf`. */
    credentialId: text("credential_id"),
    at: timestamp("at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    index("recovery_event_account").on(table.accountId, table.at),
    foreignKey({ columns: [table.accountId], foreignColumns: [AuthTables.user.id] }).onDelete(
      "cascade",
    ),
  ],
);
