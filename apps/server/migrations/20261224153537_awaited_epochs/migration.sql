ALTER TABLE "key_resent" ADD COLUMN "awaited_epochs" jsonb DEFAULT '{}' NOT NULL;--> statement-breakpoint
-- Until this release, the renewals sent again held these epochs in `key_operation`, which now
-- goes after 35 days. Each account's rows take the epochs its spaces are still below.
UPDATE "key_resent" SET "awaited_epochs" = "waiting"."epochs"
FROM (
	SELECT "account_id", jsonb_object_agg("space_id", "key_epoch") AS "epochs"
	FROM (
		SELECT "o"."account_id", "s"."id" AS "space_id", max(("box" ->> 'keyEpoch')::int) AS "key_epoch"
		FROM "key_operation" "o"
		CROSS JOIN LATERAL jsonb_array_elements("o"."kept" -> 'rotation' -> 'boxes') AS "box"
		JOIN "space" "s" ON "s"."id" = "box" ->> 'space'
		WHERE "s"."key_epoch" IS NULL OR "s"."key_epoch" < ("box" ->> 'keyEpoch')::int
		GROUP BY "o"."account_id", "s"."id"
	) "below"
	GROUP BY "account_id"
) "waiting"
WHERE "key_resent"."account_id" = "waiting"."account_id";
