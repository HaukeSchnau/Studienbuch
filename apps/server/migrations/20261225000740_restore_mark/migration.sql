ALTER TABLE "restore_start" ADD COLUMN "mark" text;--> statement-breakpoint
ALTER TABLE "restore_start" ADD COLUMN "data_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "restore_start" ADD COLUMN "opened_at" timestamp with time zone;