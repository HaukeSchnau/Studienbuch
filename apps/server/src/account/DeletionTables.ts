import { boolean, foreignKey, index, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { AuthTables } from "../auth/AuthTables.ts";

export * as DeletionTables from "./DeletionTables.ts";

/**
 * One session of a deleted account or a removed device, so its device learns why the session ended
 * when it comes back within 13 months, and wipes itself. A row names no account: only the SHA-256
 * of the session's token, which only that device holds, the reason and when the row was written.
 * The hourly `retention` job deletes it 13 months later (`Deletion.forgetSessions`).
 */
export const deletedSession = pgTable("deleted_session", {
  /** Hex SHA-256 of `auth_session.token`, the part of the bearer token before its signature. */
  tokenHash: text("token_hash").primaryKey(),
  /** `AccountDeletion.Ending`. */
  reason: text("reason").notNull().default("accountDeleted"),
  /**
   * Whether the account went with its school's exit (`AccountDeletion.WhyEnded`), null where a release
   * that didn't note it wrote the row. Not a `reason`, which that release would fail to read.
   */
  schoolEnded: boolean("school_ended"),
  /** When the deletion or removal wrote the row, also for one it moved from `endedSession`. */
  deletedAt: timestamp("deleted_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * One session the console ended while its account stays, as a lock does (`Containment`). Its
 * device keeps its copy, and if the account is deleted later, the deletion turns the row into a
 * `deletedSession`, so the device wipes itself after all. The row goes with the account, or 90
 * days after its session ended (`Deletion.forgetSessions`).
 */
export const endedSession = pgTable(
  "ended_session",
  {
    /** As `deletedSession.tokenHash`. */
    tokenHash: text("token_hash").primaryKey(),
    accountId: text("account_id").notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({ columns: [table.accountId], foreignColumns: [AuthTables.user.id] }).onDelete(
      "cascade",
    ),
    index("ended_session_account_id_idx").on(table.accountId),
  ],
);
