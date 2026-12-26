import { sql } from "drizzle-orm";
import { boolean, check, jsonb, pgTable, timestamp, uuid } from "drizzle-orm/pg-core";

export * as DeletionListTables from "./DeletionListTables.ts";

/**
 * Each deletion that has to survive a restore (`DeletionList`), under the random number that names
 * its entry outside the database too. The deletion's own transaction writes the row, so a backup
 * holds the number exactly when it holds the deletion.
 */
export const listedDeletion = pgTable("listed_deletion", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** When the deletion happened, from which both this row's time and its entry's run. */
  at: timestamp("at", { withTimezone: true, mode: "date" }).notNull(),
  /** `DeletionList.Entry`, null once the job copied it out: then only number and time stay. */
  entry: jsonb("entry"),
});

/** What this database knows of the list as a whole: one row, which `DeletionRepeat.start` adds. */
export const deletionList = pgTable(
  "deletion_list",
  {
    only: boolean("only").primaryKey().default(true),
    /**
     * The time in the list's marker, committed before the marker is written. A marker with a later
     * time was written by a database that went further than this one, so this one was restored.
     */
    markedAt: timestamp("marked_at", { withTimezone: true, mode: "date" }),
    /** When the job last compared the list with the database and deleted what is over. */
    comparedAt: timestamp("compared_at", { withTimezone: true, mode: "date" }),
    /** Whether the deletions since a backup wait to be repeated. Only a finished repeat clears it. */
    repeatDue: boolean("repeat_due").notNull().default(false),
  },
  (table) => [check("deletion_list_one_row", sql`${table.only}`)],
);
