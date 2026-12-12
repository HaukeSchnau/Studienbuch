ALTER TABLE "school_exit" ADD COLUMN "deleted_by" text;--> statement-breakpoint
ALTER TABLE "command_log" ADD COLUMN "space_ids" text[];