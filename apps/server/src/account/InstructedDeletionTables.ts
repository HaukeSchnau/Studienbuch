import { pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

export * as InstructedDeletionTables from "./InstructedDeletionTables.ts";

/**
 * Each account deleted from the console on its school's instruction (`InstructedDeletion`): the
 * proof that Urbs acted on the controller's instruction (Art. 28(3)(a)). It names the instruction
 * and the operator, not the account, and goes after six years (`InstructedDeletion.forget`).
 */
export const instructedDeletion = pgTable(
  "instructed_deletion",
  {
    /** The reference of the school's instruction in Textform, such as its date and file number. */
    instruction: text("instruction").notNull(),
    at: timestamp("at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    by: text("by").notNull(),
  },
  (table) => [primaryKey({ columns: [table.at, table.instruction] })],
);
