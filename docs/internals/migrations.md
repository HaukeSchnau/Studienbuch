# Migrations a rollback survives

The server's migrations are below; the device's have their own section at the end.

A bad release is undone by deploying the release before it, without restoring the database. That
release then runs on the newer schema: `prepare` finds nothing to apply, and `serve` accepts a
database ahead of its code (`apps/server/src/infra/database/Migrations.ts`). So no migration may
remove or tighten what the release before still reads, writes or deletes.

## Expand, then contract

Replacing a shape, such as a column, takes four releases, each a pull request that beta ran
before the next merges:

1. **Expand.** Add the new shape beside the old one, write both, keep reading the old one, and
   backfill the new one. A rollback to the release before finds the old shape current.
2. **Switch reads.** Read the new shape and keep writing both. The migration backfills again,
   because a rollback past step 1 left rows the release before wrote only in the old shape.
3. **Stop.** Neither read nor write the old shape, loosening it (`DROP NOT NULL`) if writes need
   that. A rollback to step 2 still finds the new shape current.
4. **Contract.** Drop or tighten the old shape, under a comment that names step 3:

   ```sql
   -- contract: #<step 3> stopped writing retired_card.public_key
   ALTER TABLE "retired_card" DROP COLUMN "public_key";
   ```

Simpler changes skip steps. A column that becomes required needs step 1 (always write it and
backfill) and then step 4 naming it, whose migration backfills again before `SET NOT NULL`, for
rows a rollback past step 1 left empty. A new table needs nothing, unless a foreign key from it
would make a delete of the release before fail: a key to an older table, or to a new table such a
delete cascades into. Give the key `ON DELETE CASCADE` (`SET NULL` fails on a required column), or
add it in a later release under a marker naming the release that deletes the new rows first.

After a rollback, merge no contract until beta runs the step it names again. The check can't see
a rollback.

## The check

`vp run check:migrations` runs in CI's `quick-checks` (its `migrations` part) and in
`vp run check:changed` when migrations change. It reads every migration main lacks and flags each
statement on a table that existed before: any `DROP` except `DROP NOT NULL`, a dropped default,
`RENAME`, `SET NOT NULL`, a type change, a new constraint or unique index, a new `NOT NULL` column
without a default, and a new table's foreign key without `ON DELETE CASCADE` to an older table,
or to a new table that deletes in an older one cascade into.

A flagged statement passes when the comment above it, after the `--> statement-breakpoint` before
it, reads `-- contract: #<n>`, and a commit Calder deployed to beta (its `calder/deploy-beta`
status on Gitea) contains pull request n's merge. Merged alone isn't enough: until beta deploys
it, the release a rollback lands on may predate it. Whether n really stopped using the old shape
is for the review. drizzle-kit writes no comments, so add the marker to the generated
`migration.sql` by hand. `vp run migrations:rebase` keeps it.

## Migrations from before the rule

- `20261117185447_accounts_without_address` (#132) gave every access code a limit and set
  `max_uses` to NOT NULL in the same release, and added a unique index on `auth_account`. The
  release before could mint a code without a limit, which fails on that schema. Done in two steps,
  #132 would have written a limit on every new code and backfilled the old ones, and a later pull
  request would have backfilled again, set NOT NULL and added the index under `-- contract: #132`.
- `20261118060638_retired_card_digest` replaced `retired_card.public_key` with `digest` in one
  migration. It passes because #133 created the table too, so no earlier release knew it. Had the
  table shipped before, it would have taken the four steps above.
- `school_access.notebook_id` references `space` without a cascading delete. Account deletion
  deletes notebook spaces, so the release before `school_access` fails to delete an account that
  has a row there. The check flags the keys from `school_access`, `access_code` and
  `processing_agreement` to school spaces too, though no release deletes a school yet.

## Device migrations

Each device's account database runs the app's migrations in `apps/app/src/infra/sqlite/migrations`
when it opens. A rollback opens it with an older build, which runs none of them: a web rollback
serves the release before, and `updates roll-back` sends a phone to the bundle its store binary
was installed with, which can be many releases older than its database (ADR 0041). So the older
build reads the schema exactly as the newer one left it.

- **Views and their indexes come from the running build.** Every synced table is a view over
  `base_row` and `pending_row`, and holds no data. `DeviceDatabase.migrate` drops and re-creates,
  in the migration's transaction, each view and row-table index of its definition whose SQL in
  `sqlite_schema` differs from its own (`DeviceSchema.derived`), and leaves the ones it doesn't
  name. Drizzle-kit sees the views as `.existing()` and the row tables without indexes, so a
  migration never carries them.
- **Migrations only expand, with no contract step.** Add tables, and columns that are nullable or
  have a default; a null then means "written by a build that didn't know this column", which the
  newer code reads. Never drop, rename, retype or tighten, never let drizzle-kit copy a table
  (`__new_`), and never edit or delete a migration main has: a revert keeps the folder and fixes
  forward. A column that falls out of use stays. A phone's rollback target has no bound, so no
  marker passes a finding here; if the rule ever costs something real, change it in its own PR.
- **The engine's JSON columns change only additively.** `Outbox.decodeRows` decodes `mode`,
  `writes`, `failure` and `sealed` with closed schemas and dies on what it doesn't know, which
  stops the replay and the push. A new field is fine; a new union member, such as a third command
  mode, goes in a new column or table.
- **Fields stay in a synced table's definition.** Store binaries from before views left the
  migrations never rebuild them and read the views their last migration wrote. Until the server's
  contract minimum excludes those binaries, a field never leaves a synced table's definition and
  never changes kind (`->>` against `->`), or such a build reads a view without its column.
  `apps/app/src/infra/sqlite/Schema.test.ts` lists every field with its kind and fails when one
  goes or changes; a new field joins the list.

`vp run check:migrations` reads this folder too and fails, with no marker that passes, on a
migration main has that this tree changed, or lacks though its history had it (Gitea's history
tells a revert from a branch behind main), and in a migration main lacks on any `DROP`, `RENAME`,
`__new_` copy, `NOT NULL` column without a default, `CREATE VIEW`, `CREATE UNIQUE INDEX` or index
on `base_row` or `pending_row`. When drizzle-kit writes a view's or a row index's `DROP` or
`CREATE`, as it did once for `20261211214658_views_from_code`, delete those lines and keep its
`snapshot.json`. That migration holds a comment and `SELECT 1`: it drops nothing, because an older
build on a database it ran must still find every view, and it isn't empty, which expo-sqlite may
not prepare.
