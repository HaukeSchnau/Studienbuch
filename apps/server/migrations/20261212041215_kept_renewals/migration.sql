CREATE TABLE "key_operation" (
	"account_id" text,
	"generation" integer,
	"kept" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "key_operation_pkey" PRIMARY KEY("account_id","generation")
);
--> statement-breakpoint
CREATE TABLE "key_resent" (
	"account_id" text,
	"epoch" text,
	"dropped_card" boolean DEFAULT false NOT NULL,
	CONSTRAINT "key_resent_pkey" PRIMARY KEY("account_id","epoch")
);
--> statement-breakpoint
CREATE TABLE "restore_start" (
	"epoch" text PRIMARY KEY,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "key_renewal" ADD COLUMN "ended_sessions" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "key_operation" ADD CONSTRAINT "key_operation_account_id_auth_user_id_fkey" FOREIGN KEY ("account_id") REFERENCES "auth_user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "key_resent" ADD CONSTRAINT "key_resent_account_id_auth_user_id_fkey" FOREIGN KEY ("account_id") REFERENCES "auth_user"("id") ON DELETE CASCADE;