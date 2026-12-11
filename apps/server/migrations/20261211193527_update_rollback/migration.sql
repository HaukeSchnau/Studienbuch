CREATE TABLE "update_rollback" (
	"revision" text PRIMARY KEY,
	"rolled_back_at" timestamp with time zone NOT NULL
);
