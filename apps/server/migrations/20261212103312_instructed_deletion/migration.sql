CREATE TABLE "instructed_deletion" (
	"instruction" text,
	"at" timestamp with time zone DEFAULT now(),
	"by" text NOT NULL,
	CONSTRAINT "instructed_deletion_pkey" PRIMARY KEY("at","instruction")
);
