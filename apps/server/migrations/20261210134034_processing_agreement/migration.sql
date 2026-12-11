CREATE TABLE "processing_agreement" (
	"school_id" text PRIMARY KEY,
	"signed_on" date,
	"set_by" text NOT NULL,
	"set_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "processing_agreement" ADD CONSTRAINT "processing_agreement_school_id_space_id_fkey" FOREIGN KEY ("school_id") REFERENCES "space"("id");