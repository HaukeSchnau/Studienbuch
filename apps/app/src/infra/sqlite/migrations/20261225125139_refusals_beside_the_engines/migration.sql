-- The ticks and deletes this device refused itself move beside the engine's refusals, each at the
-- key `Outbox.filedAt` gives it, where a card shows, retries and dismisses it like any other. A tick
-- gets today as its day, as a retry gave it before. The table stays for an older build.
INSERT INTO `sync_rejected_command` (`client_id`, `mutation_id`, `name`, `version`, `args`, `at`, `reason`)
SELECT 'local:' || `held`.`name` || ':' || `held`.`homework`, 1, `held`.`name`, 1,
	CASE `held`.`name`
		WHEN 'homework.delete' THEN json_object('notebook', `notebook`.`id`, 'id', `held`.`homework`)
		ELSE json_object('notebook', `notebook`.`id`, 'id', `held`.`homework`, 'doneOn',
			CASE WHEN `held`.`refusal` ->> '$.done' THEN date('now', 'localtime') END)
	END,
	unixepoch() * 1000, json_object('_tag', `held`.`refusal` ->> '$.reason')
FROM (
	SELECT `homework`, `refusal`,
		CASE `kind` WHEN 'HomeworkState.NotDeleted' THEN 'homework.delete' ELSE 'homework.setDone' END AS `name`
	FROM `homework_local_refusal`
) AS `held`, (SELECT `id` FROM `base_row` WHERE `tbl` = 'Notebook' LIMIT 1) AS `notebook`;
--> statement-breakpoint
DELETE FROM `homework_local_refusal` WHERE EXISTS (SELECT 1 FROM `base_row` WHERE `tbl` = 'Notebook');
