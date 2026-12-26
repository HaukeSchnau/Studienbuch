CREATE TABLE `sync_replaced` (
	`space` text NOT NULL,
	`tbl` text NOT NULL,
	`id` text NOT NULL,
	`part` text NOT NULL,
	`data` text NOT NULL,
	`at` integer NOT NULL,
	CONSTRAINT `sync_replaced_pk` PRIMARY KEY(`space`, `tbl`, `id`, `part`)
);
--> statement-breakpoint
ALTER TABLE `sync_outbox` ADD `saw` text;--> statement-breakpoint
ALTER TABLE `sync_outbox` ADD `lost` text;--> statement-breakpoint
ALTER TABLE `sync_space` ADD `restored` integer DEFAULT 0 NOT NULL;