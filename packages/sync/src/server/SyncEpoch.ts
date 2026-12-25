/**
 * The restore epoch (ADR 0021), and how `prepare` notices a restore (ADR 0054). PostgreSQL's system
 * identifier and timeline, which the epoch carries, stay the same when a dump goes back onto the
 * same server. So each start also records the mark of `sync_epoch`, which every dump changes.
 */
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

export * as SyncEpoch from "./SyncEpoch.ts";

/** The epoch every pull reports and every push and pull must carry. */
export const current = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql<{ readonly epoch: string | null }>`
    select (select id::text from sync_epoch)
      || ':' || (select system_identifier::text from pg_control_system())
      || ':' || (select timeline_id::text from pg_control_checkpoint()) as epoch
  `;

  return row?.epoch === undefined || row.epoch === null
    ? yield* Effect.die("sync_epoch holds no id. prepare writes it.")
    : row.epoch;
});

/**
 * How this copy of the database stands to the starts it records. The mark is the table's OID with
 * its row's `xmin`: PostgreSQL gives a new one of either whenever a dump is written back, and
 * neither a restart nor `VACUUM FULL` changes them.
 */
const standing = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const epoch = yield* current;

  const [row] = yield* sql<{
    readonly mark: string;
    readonly started: boolean;
    readonly unmarked: boolean;
    readonly recorded: boolean;
    readonly opened: boolean;
    readonly dataUntil: Date | null;
  }>`
    with here as (select 'sync_epoch'::regclass::oid::text || '/' || xmin::text as mark from sync_epoch)
    select here.mark,
      coalesce(s.mark = here.mark, false) as started,
      s.epoch is not null and s.mark is null as unmarked,
      exists (select from restore_start) as recorded,
      s.opened_at is not null as opened,
      s.data_until as "dataUntil"
    from here left join restore_start s on s.epoch = ${epoch}
  `;

  return row === undefined
    ? yield* Effect.die("sync_epoch holds no id. prepare writes it.")
    : { epoch, ...row };
});

/**
 * Records that the server starts on this copy of the database, after `prepare`'s migrations. After
 * a restore, which it returns, it writes a new epoch, notes `heartbeat`, the last one the backup
 * holds, and closes the server. One transaction, so a run that stops halfway leaves the restore.
 */
export const start = Effect.fn("SyncEpoch.start")(function* (
  heartbeat: Option.Option<DateTime.Utc>,
) {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      // Two `prepare` runs at once would each see an empty table, or the same restore.
      yield* sql`lock table sync_epoch in exclusive mode`;

      const written = yield* sql`
        insert into sync_epoch (id)
        select gen_random_uuid() where not exists (select from sync_epoch) returning id
      `;

      const { epoch, mark, started, unmarked, recorded } = yield* standing;

      if (started) return false;

      if (written.length > 0) {
        yield* sql`
          insert into restore_start (epoch, mark, opened_at) values (${epoch}, ${mark}, now())
        `;

        return false;
      }

      // The last start was by a release before the mark. A backup made under one looks the same.
      if (unmarked) {
        yield* sql`
          update restore_start set mark = ${mark}, opened_at = now() where epoch = ${epoch}
        `;
        yield* Effect.logWarning(
          "The database had no restore mark yet. After a restore, follow docs/operations/restore.md",
        );

        return false;
      }

      // A backup from before 12.12.2026 records no start, and what follows a restore looks for one.
      if (!recorded) {
        yield* sql`insert into restore_start (epoch, started_at) values (${epoch}, to_timestamp(0))`;
      }

      yield* sql`update sync_epoch set id = gen_random_uuid()`;
      const restored = yield* standing;
      yield* sql`
        insert into restore_start (epoch, mark, data_until)
        values (
          ${restored.epoch}, ${restored.mark},
          ${Option.getOrNull(Option.map(heartbeat, DateTime.toDateUtc))}
        )
      `;

      return true;
    }),
  );
});

/** The database came back from a backup, or was never prepared, and `start` hasn't run on it. */
export class NotStarted extends Schema.TaggedError<NotStarted, { readonly brand: unique symbol }>()(
  "SyncEpoch.NotStarted",
  {},
) {
  override get message() {
    return "The database came back from a backup and prepare hasn't run since. Run prepare first.";
  }
}

/**
 * The restore this server is closed after, with the last heartbeat in its backup, until `open`.
 * Fails while `start` hasn't run on this copy of the database.
 */
export const closed = Effect.gen(function* () {
  const { started, opened, dataUntil } = yield* standing;

  if (!started) return yield* NotStarted.make();

  return opened
    ? Option.none()
    : Option.some({ dataUntil: Option.map(Option.fromNullOr(dataUntil), DateTime.fromDateUnsafe) });
}).pipe(Effect.withSpan("SyncEpoch.closed"));

/** The server is closed after a restore, until an operator opens it (`open`). */
export class Closed extends Schema.TaggedError<Closed, { readonly brand: unique symbol }>()(
  "SyncEpoch.Closed",
  {},
) {
  override get message() {
    return "The server stays closed after a restore until `console restore open --confirm`.";
  }
}

/**
 * Fails while no device may connect. `serve` asks before it answers anyone, because the host
 * restarts it without `prepare`.
 */
export const requireOpen = Effect.gen(function* () {
  if (Option.isSome(yield* closed)) return yield* Closed.make();
});

/** Lets the server start again after a restore. */
export const open = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`update restore_start set opened_at = now() where epoch = ${yield* current}`;
}).pipe(Effect.withSpan("SyncEpoch.open"));
