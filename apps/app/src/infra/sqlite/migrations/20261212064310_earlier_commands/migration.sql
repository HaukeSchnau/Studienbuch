CREATE TABLE `sync_earlier_command` (
	`client_id` text NOT NULL,
	`mutation_id` integer NOT NULL,
	`name` text NOT NULL,
	`version` integer NOT NULL,
	`args` text NOT NULL,
	`at` integer NOT NULL,
	`mode` text NOT NULL,
	`settled_at` integer NOT NULL,
	`retired` integer NOT NULL,
	CONSTRAINT `sync_earlier_command_pk` PRIMARY KEY(`client_id`, `mutation_id`)
);
--> statement-breakpoint
ALTER TABLE `sync_meta` ADD `resume_through` integer;--> statement-breakpoint
ALTER TABLE `sync_meta` ADD `return_to` text;--> statement-breakpoint
ALTER TABLE `sync_meta` ADD `return_after` integer;