import { foreignKey, index, pgTable, text } from "drizzle-orm/pg-core";
import { AuthTables } from "../auth/AuthTables.ts";

export * as DeletionTables from "./DeletionTables.ts";

/**
 * One session of a deleted account or a removed device, so its device learns why the session ended
 * whenever it comes back, and wipes itself. A row names no account and no time: only the SHA-256
 * of the session's token, which only that device holds, and the reason.
 */
export const deletedSession = pgTable("deleted_session", {
  /** Hex SHA-256 of `auth_session.token`, the part of the bearer token before its signature. */
  tokenHash: text("token_hash").primaryKey(),
  /** `AccountDeletion.Ending`. */
  reason: text("reason").notNull().default("accountDeleted"),
});

/**
 * One session the console ended while its account stays, as a lock does (`Sessions.end`). Its
 * device keeps its copy, and if the account is deleted later, the deletion turns the row into a
 * `deletedSession`, so the device wipes itself after all. The row goes with the account.
 */
export const endedSession = pgTable(
  "ended_session",
  {
    /** As `deletedSession.tokenHash`. */
    tokenHash: text("token_hash").primaryKey(),
    accountId: text("account_id").notNull(),
  },
  (table) => [
    foreignKey({ columns: [table.accountId], foreignColumns: [AuthTables.user.id] }).onDelete(
      "cascade",
    ),
    index("ended_session_account_id_idx").on(table.accountId),
  ],
);
