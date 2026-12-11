import { date, foreignKey, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { AuthTables } from "../auth/AuthTables.ts";

export * as InactiveAccountsTables from "./InactiveAccountsTables.ts";

/**
 * The day each account last signed in or sent a request with its session (`Inactivity.dateAt`),
 * which the privacy notice names, and the deletion day its warning mail named.
 */
export const accountActivity = pgTable(
  "account_activity",
  {
    accountId: text("account_id").primaryKey(),
    activeOn: date("active_on", { mode: "string" }).notNull(),
    /** The deletion day the last warning mail named, which may be later than the rule's. */
    warnedFor: date("warned_for", { mode: "string" }),
    /**
     * The deletion day a warning mail named whose address took no mail. The mail goes again until
     * then, and `warnedFor` stays for mail the server took.
     */
    refusedFor: date("refused_for", { mode: "string" }),
  },
  (table) => [
    foreignKey({ columns: [table.accountId], foreignColumns: [AuthTables.user.id] }).onDelete(
      "cascade",
    ),
  ],
);

/** Each date's inactivity sweep: how many accounts it deleted and warned, or what failed. */
export const inactivitySweep = pgTable("inactivity_sweep", {
  sweptOn: date("swept_on", { mode: "string" }).primaryKey(),
  sweptAt: timestamp("swept_at", { withTimezone: true, mode: "date" }).notNull(),
  deleted: integer("deleted"),
  warned: integer("warned"),
  /** Accounts whose deletion or mail failed, which the next date tries again. */
  failed: integer("failed"),
  failure: text("failure"),
});
