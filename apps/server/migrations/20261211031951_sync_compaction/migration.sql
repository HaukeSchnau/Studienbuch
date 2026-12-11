CREATE TABLE "sync_compaction" (
	"ran_on" date PRIMARY KEY,
	"ran_at" timestamp with time zone NOT NULL,
	"commands" integer,
	"clients" integer,
	"tombstones" integer,
	"failure" text
);
--> statement-breakpoint
CREATE TABLE "sync_reset" (
	"client_id" text collate "C",
	"space_id" text collate "C",
	"account_id" text collate "C" NOT NULL,
	"version" bigint NOT NULL,
	"floor" bigint NOT NULL,
	CONSTRAINT "sync_reset_pkey" PRIMARY KEY("client_id","space_id")
);
--> statement-breakpoint
ALTER TABLE "space" ADD COLUMN "floor" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "sync_client" ADD COLUMN "seen_on" date DEFAULT current_date NOT NULL;--> statement-breakpoint
ALTER TABLE "sync_row" ADD COLUMN "deleted_on" date;--> statement-breakpoint
CREATE INDEX "sync_reset_account" ON "sync_reset" ("account_id");--> statement-breakpoint
CREATE INDEX "sync_row_deleted_on" ON "sync_row" ("deleted_on") WHERE deleted_on is not null;--> statement-breakpoint
CREATE INDEX "sync_row_written_by" ON "sync_row" ("written_by_client","written_by_mutation") WHERE written_by_client is not null;--> statement-breakpoint
CREATE INDEX "sync_row_undated" ON "sync_row" ("space_id") WHERE deleted_on is null and data is null and ct is null;--> statement-breakpoint
ALTER TABLE "sync_reset" ADD CONSTRAINT "sync_reset_space_id_space_id_fkey" FOREIGN KEY ("space_id") REFERENCES "space"("id") ON DELETE CASCADE;