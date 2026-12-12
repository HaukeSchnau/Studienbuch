CREATE TABLE "ended_session" (
	"token_hash" text PRIMARY KEY,
	"account_id" text NOT NULL
);
--> statement-breakpoint
CREATE INDEX "ended_session_account_id_idx" ON "ended_session" ("account_id");--> statement-breakpoint
ALTER TABLE "ended_session" ADD CONSTRAINT "ended_session_account_id_auth_user_id_fkey" FOREIGN KEY ("account_id") REFERENCES "auth_user"("id") ON DELETE CASCADE;