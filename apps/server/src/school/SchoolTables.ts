import { Tables } from "@stu/sync/server";
import { sql } from "drizzle-orm";
import {
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { AuthTables } from "../auth/AuthTables.ts";

export * as SchoolTables from "./SchoolTables.ts";

/**
 * Zugang: an account may use a school, through its notebook there. One per account and school, so
 * an account has one notebook per school however often it is admitted.
 */
export const schoolAccess = pgTable(
  "school_access",
  {
    accountId: text("account_id").notNull(),
    schoolId: text("school_id").notNull(),
    notebookId: text("notebook_id").notNull(),
    admittedAt: timestamp("admitted_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.accountId, table.schoolId] }),
    unique("school_access_notebook").on(table.notebookId),
    foreignKey({ columns: [table.accountId], foreignColumns: [AuthTables.user.id] }).onDelete(
      "cascade",
    ),
    foreignKey({ columns: [table.schoolId], foreignColumns: [Tables.space.id] }),
    // Deleting any space, such as a deleted account's notebook, looks up rows naming it here.
    index("school_access_school").on(table.schoolId),
    foreignKey({ columns: [table.notebookId], foreignColumns: [Tables.space.id] }),
  ],
);

/** Zugangscode: admits accounts of one kind to a school. Only the code's SHA-256 reaches the database. */
export const accessCode = pgTable(
  "access_code",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: text("school_id").notNull(),
    kind: text("kind").notNull(),
    secretHash: text("secret_hash").notNull().unique(),
    /** Every code has a limit, because an account without an address costs no inbox (D97). */
    maxUses: integer("max_uses").notNull(),
    /** Admissions so far: a confirmed address, or a sign-up without an address. */
    uses: integer("uses").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }),
    revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    index("access_code_school").on(table.schoolId),
    foreignKey({ columns: [table.schoolId], foreignColumns: [Tables.space.id] }),
  ],
);

/**
 * A held use of a code while a sign-up is under way, named by a random token the device keeps.
 * `signUps` counts the accounts the token created, at most a few, so a mistyped address can be
 * corrected but a leaked token mints no stream of accounts and mail. A reservation is spent once,
 * by the first of its accounts to confirm its address.
 */
export const accessReservation = pgTable(
  "access_reservation",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    codeId: uuid("code_id").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    signUps: integer("sign_ups").notNull().default(0),
    spentAt: timestamp("spent_at", { withTimezone: true, mode: "date" }),
    spentBy: text("spent_by"),
    /**
     * The account a passkey sign-up made with the spent use, until its admission commits, since
     * Better Auth makes it in its own transaction. Unspent: the account that confirmed its address
     * with this reservation while only its school's exit stopped the admission (`admitKept`).
     */
    pendingAccount: text("pending_account"),
  },
  (table) => [
    index("access_reservation_code").on(table.codeId),
    // Reservations stay as long as their code, and an account's deletion clears its spends.
    index("access_reservation_spent_by")
      .on(table.spentBy)
      .where(sql`spent_by is not null`),
    index("access_reservation_pending")
      .on(table.pendingAccount)
      .where(sql`pending_account is not null`),
    foreignKey({ columns: [table.codeId], foreignColumns: [accessCode.id] }).onDelete("cascade"),
  ],
);

/**
 * The reservations sign-ups for an account's address carried, until the address is confirmed.
 * Anyone may sign up any address, so the confirming device names which of them admits it, and
 * which password it must confirm with. A confirmation keeps those at a school whose exit is on
 * record, without their passwords, so the exit deletes the account if no school admitted it.
 */
export const accessSignUp = pgTable(
  "access_sign_up",
  {
    accountId: text("account_id").notNull(),
    reservationId: uuid("reservation_id").notNull(),
    /** The hash of the password the last sign-up with this reservation chose (D88). */
    passwordHash: text("password_hash"),
  },
  (table) => [
    primaryKey({ columns: [table.accountId, table.reservationId] }),
    foreignKey({ columns: [table.accountId], foreignColumns: [AuthTables.user.id] }).onDelete(
      "cascade",
    ),
    foreignKey({
      columns: [table.reservationId],
      foreignColumns: [accessReservation.id],
    }).onDelete("cascade"),
  ],
);

/** The day a school signed its AVV (`ProcessingAgreement`), and who last set or cleared it. */
export const processingAgreement = pgTable(
  "processing_agreement",
  {
    schoolId: text("school_id").primaryKey(),
    signedOn: date("signed_on", { mode: "string" }),
    setBy: text("set_by").notNull(),
    setAt: timestamp("set_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [foreignKey({ columns: [table.schoolId], foreignColumns: [Tables.space.id] })],
);
