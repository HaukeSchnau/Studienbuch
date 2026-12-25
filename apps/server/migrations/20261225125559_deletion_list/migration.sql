CREATE TABLE "deletion_list" (
	"only" boolean PRIMARY KEY DEFAULT true,
	"marked_at" timestamp with time zone,
	"compared_at" timestamp with time zone,
	"repeat_due" boolean DEFAULT false NOT NULL,
	CONSTRAINT "deletion_list_one_row" CHECK ("only")
);
--> statement-breakpoint
CREATE TABLE "listed_deletion" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"at" timestamp with time zone NOT NULL,
	"entry" jsonb
);
