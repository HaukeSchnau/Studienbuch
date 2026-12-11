CREATE TABLE "pending_card" (
	"session_id" text PRIMARY KEY,
	"login" text NOT NULL,
	"statement" jsonb NOT NULL,
	"seal" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "pending_card" ADD CONSTRAINT "pending_card_session_id_auth_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "auth_session"("id") ON DELETE CASCADE;