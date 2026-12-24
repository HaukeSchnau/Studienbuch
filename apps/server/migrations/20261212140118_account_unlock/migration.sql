CREATE TABLE "account_unlock" (
	"account_id" text PRIMARY KEY,
	"unlocked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "account_unlock" ADD CONSTRAINT "account_unlock_account_id_auth_user_id_fkey" FOREIGN KEY ("account_id") REFERENCES "auth_user"("id") ON DELETE CASCADE;