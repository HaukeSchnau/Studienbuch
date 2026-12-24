CREATE TABLE `sync_blob` (
	`hash` text PRIMARY KEY,
	`uploaded` integer NOT NULL,
	`ct` blob NOT NULL
);
--> statement-breakpoint
ALTER TABLE `sync_outbox` ADD `refused` text;