ALTER TABLE "auth_account" ADD COLUMN "used" boolean;--> statement-breakpoint
ALTER TABLE "auth_session" ADD COLUMN "way" text;--> statement-breakpoint
ALTER TABLE "auth_user" ADD COLUMN "passwordResetAt" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "key_wrapper" ADD COLUMN "unconfirmed_login" text;