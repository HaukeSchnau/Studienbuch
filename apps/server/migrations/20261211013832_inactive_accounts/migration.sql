CREATE TABLE "account_activity" (
	"account_id" text PRIMARY KEY,
	"active_on" date NOT NULL,
	"warned_for" date
);
--> statement-breakpoint
CREATE TABLE "inactivity_sweep" (
	"swept_on" date PRIMARY KEY,
	"swept_at" timestamp with time zone NOT NULL,
	"deleted" integer,
	"warned" integer,
	"failed" integer,
	"failure" text
);
--> statement-breakpoint
ALTER TABLE "account_activity" ADD CONSTRAINT "account_activity_account_id_auth_user_id_fkey" FOREIGN KEY ("account_id") REFERENCES "auth_user"("id") ON DELETE CASCADE;--> statement-breakpoint
-- Expired sessions are gone, so no row says when an existing account was last used. Each starts
-- counting today, in core's `School.defaultTimeZone`, as `InactiveAccounts.seen` dates a day.
INSERT INTO "account_activity" ("account_id", "active_on")
SELECT "id", (now() AT TIME ZONE 'Europe/Berlin')::date FROM "auth_user";
