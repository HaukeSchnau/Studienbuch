import { date, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/**
 * One row per UTC date the sync tables' compaction ran (`CompactionJob`): how many command log
 * entries, devices and tombstones it deleted, or `null` for a part that failed, with the tag of the
 * first failure.
 */
export const syncCompaction = pgTable("sync_compaction", {
  ranOn: date("ran_on", { mode: "string" }).primaryKey(),
  ranAt: timestamp("ran_at", { withTimezone: true, mode: "date" }).notNull(),
  commands: integer("commands"),
  clients: integer("clients"),
  tombstones: integer("tombstones"),
  failure: text("failure"),
});

export * as CompactionTables from "./CompactionTables.ts";
