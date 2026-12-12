import { foreignKey, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { AuthTables } from "./AuthTables.ts";

export * as LockoutTables from "./LockoutTables.ts";

/**
 * The accounts an operator locked (`Lockouts`). No way in makes a session for one until the
 * operator unlocks it, which deletes its row.
 */
export const lockout = pgTable(
  "account_lockout",
  {
    accountId: text("account_id").primaryKey(),
    /** The operator's tag, such as an incident id (`Lockouts.Reason`). */
    reason: text("reason").notNull(),
    lockedAt: timestamp("locked_at", { withTimezone: true }).notNull().defaultNow(),
    /**
     * The one way in the lock still admits (`Lockouts.Only`), or none. `only` itself is a word
     * PostgreSQL reserves.
     */
    onlyWay: text("only_way"),
  },
  (table) => [
    foreignKey({ columns: [table.accountId], foreignColumns: [AuthTables.user.id] }).onDelete(
      "cascade",
    ),
  ],
);
