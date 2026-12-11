import { pgTable, text, timestamp } from "drizzle-orm/pg-core";

export * as UpdatesTables from "./UpdatesTables.ts";

/**
 * Releases whose update an operator rolled back (`console updates roll-back`): while the running
 * revision has a row, phones get its rollBackToEmbedded directive instead of its update.
 */
export const updateRollback = pgTable("update_rollback", {
  revision: text("revision").primaryKey(),
  rolledBackAt: timestamp("rolled_back_at", { withTimezone: true, mode: "date" }).notNull(),
});
