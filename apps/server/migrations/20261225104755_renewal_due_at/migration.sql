ALTER TABLE "key_renewal" ADD COLUMN "due_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "key_renewal" ADD COLUMN "due_by" text;