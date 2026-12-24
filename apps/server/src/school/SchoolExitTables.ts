import { sql } from "drizzle-orm";
import { check, date, jsonb, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

export * as SchoolExitTables from "./SchoolExitTables.ts";

/**
 * A school's exit (`SchoolExit`): its instruction, the deletion day and, once it ran, the proof.
 * It names the school and operators, nothing else, and has no foreign key, because it outlives
 * the school's rows as the copy of the Löschbestätigung, until the end of the sixth year after
 * `deleted_at`'s, when the hourly `retention` job deletes it (`SchoolExit.forgetRecords`).
 */
export const schoolExit = pgTable(
  "school_exit",
  {
    schoolId: text("school_id").primaryKey(),
    /** The School row's name when the deletion started, which the letter is addressed to. */
    schoolName: text("school_name"),
    /** Copied from `processing_agreement` at `record`; null for a school without an AVV. */
    avvSignedOn: date("avv_signed_on", { mode: "string" }),
    /** What happens to the school's data: handed back first, or deleted only. */
    choice: text("choice").notNull(),
    /** The day of the school's instruction in Textform. */
    instructedOn: date("instructed_on", { mode: "string" }).notNull(),
    /** The deletion day. */
    endsOn: date("ends_on", { mode: "string" }).notNull(),
    recordedBy: text("recorded_by").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true, mode: "date" }).notNull(),
    /** The last archive handed back, null until one is made. */
    exportedAt: timestamp("exported_at", { withTimezone: true, mode: "date" }),
    exportSha256: text("export_sha256"),
    /** Set when the deletion first runs; from then on no cancel and no new record. */
    deletingSince: timestamp("deleting_since", { withTimezone: true, mode: "date" }),
    /** Counts by category, taken when the deletion starts. */
    planned: jsonb("planned"),
    /** Null until nothing names the school any more. */
    deletedAt: timestamp("deleted_at", { withTimezone: true, mode: "date" }),
    /** The operator who ran the deletion to its end. */
    deletedBy: text("deleted_by"),
  },
  (table) => [check("school_exit_choice", sql`${table.choice} in ('return', 'delete')`)],
);

/**
 * Each run of the accounts export (`SchoolExport.handOverAccounts`): the proof that a school's
 * account data went out, and the reason the next run needs `--again`. It outlives a cancelled exit
 * and the school, so the deletion leaves it, until the end of the sixth year after `at`'s, when the
 * hourly `retention` job deletes it (`SchoolExit.forgetRecords`). It names no student.
 */
export const accountHandover = pgTable(
  "account_handover",
  {
    schoolId: text("school_id").notNull(),
    at: timestamp("at", { withTimezone: true, mode: "date" }).notNull(),
    by: text("by").notNull(),
    /** The archive's SHA-256. */
    sha256: text("sha256").notNull(),
    /** The reference of the school's written instruction naming the addresses; null without. */
    instruction: text("instruction"),
  },
  (table) => [primaryKey({ columns: [table.schoolId, table.at] })],
);
