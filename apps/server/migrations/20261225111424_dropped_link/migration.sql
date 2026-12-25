CREATE TABLE "dropped_link" (
	"account_id" text,
	"credential_id" text,
	"dropped_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dropped_link_pkey" PRIMARY KEY("account_id","credential_id")
);
--> statement-breakpoint
ALTER TABLE "dropped_link" ADD CONSTRAINT "dropped_link_account_id_auth_user_id_fkey" FOREIGN KEY ("account_id") REFERENCES "auth_user"("id") ON DELETE CASCADE;