CREATE TABLE `sync_key_box` (
	`space` text NOT NULL,
	`key_epoch` integer NOT NULL,
	`signature` text NOT NULL,
	`key` blob NOT NULL,
	CONSTRAINT `sync_key_box_pk` PRIMARY KEY(`space`, `key_epoch`, `signature`)
);
--> statement-breakpoint
CREATE TABLE `sync_key_operation` (
	`generation` integer PRIMARY KEY,
	`operation` text NOT NULL,
	`kept_at` integer NOT NULL
);
