CREATE TABLE "blob" (
	"hash" text collate "C" NOT NULL,
	"account_id" text collate "C",
	"bytes" integer NOT NULL,
	"uploaded_at" timestamp with time zone NOT NULL,
	"unreferenced_since" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX "blob_hash_account" ON "blob" ("hash","account_id");--> statement-breakpoint
CREATE INDEX "blob_account" ON "blob" ("account_id");--> statement-breakpoint
CREATE INDEX "blob_unreferenced_since" ON "blob" ("unreferenced_since") WHERE unreferenced_since is not null;--> statement-breakpoint
CREATE INDEX "sync_row_blobs" ON "sync_row" USING gin ((envelope -> 'blobs') jsonb_path_ops) WHERE envelope -> 'blobs' <> '[]'::jsonb;