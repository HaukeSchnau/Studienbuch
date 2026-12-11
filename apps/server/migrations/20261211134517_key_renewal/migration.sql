CREATE TABLE "key_renewal" (
	"account_id" text PRIMARY KEY,
	"due_since" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "key_renewal" ADD CONSTRAINT "key_renewal_account_id_auth_user_id_fkey" FOREIGN KEY ("account_id") REFERENCES "auth_user"("id") ON DELETE CASCADE;