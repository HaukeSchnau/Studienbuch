CREATE TABLE "school_exit" (
	"school_id" text PRIMARY KEY,
	"avv_signed_on" date,
	"choice" text NOT NULL,
	"instructed_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"recorded_by" text NOT NULL,
	"recorded_at" timestamp with time zone NOT NULL,
	"exported_at" timestamp with time zone,
	"export_sha256" text,
	"deleting_since" timestamp with time zone,
	"planned" jsonb,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "school_exit_choice" CHECK ("choice" in ('return', 'delete'))
);
