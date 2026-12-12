import { pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

export * as InstructedDeletionTables from "./InstructedDeletionTables.ts";

/**
 * Each deletion of an account's part at a school from the console on that school's instruction
 * (`InstructedDeletion`): the proof that Urbs acted on the controller's instruction (Art. 28(3)(a)).
 * It names the instruction, the school and the operator, not the account. It outlives the school's
 * exit, and goes after six years (`InstructedDeletion.forget`).
 */
export const instructedDeletion = pgTable(
  "instructed_deletion",
  {
    /** The reference of the school's instruction in Textform, such as its date and file number. */
    instruction: text("instruction").notNull(),
    /** The instructing school, or none in a record from before the per-school deletion. */
    schoolId: text("school_id"),
    at: timestamp("at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    by: text("by").notNull(),
  },
  (table) => [primaryKey({ columns: [table.at, table.instruction] })],
);
