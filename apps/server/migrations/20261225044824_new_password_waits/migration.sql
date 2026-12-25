ALTER TABLE "auth_account" ADD COLUMN "passwordResetAt" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "auth_session" ADD COLUMN "way" text;