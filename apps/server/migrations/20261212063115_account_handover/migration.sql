CREATE TABLE "account_handover" (
	"school_id" text,
	"at" timestamp with time zone,
	"by" text NOT NULL,
	"sha256" text NOT NULL,
	"instruction" text,
	CONSTRAINT "account_handover_pkey" PRIMARY KEY("school_id","at")
);
