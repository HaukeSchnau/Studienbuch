ALTER TABLE `sync_space` ADD `first_synced_at` integer;--> statement-breakpoint
-- A space the device held whole, or holds from before a restore, has its first rows already.
UPDATE `sync_space` SET `first_synced_at` = coalesce(`synced_at`, 0)
WHERE `synced_at` IS NOT NULL
	OR EXISTS (SELECT 1 FROM `base_row` WHERE `space` = `sync_space`.`id` AND `version` = 0)
	OR EXISTS (SELECT 1 FROM `sync_sealed_row` WHERE `space` = `sync_space`.`id` AND `version` = 0);
