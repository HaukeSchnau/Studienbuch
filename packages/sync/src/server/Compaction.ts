/**
 * What the sync tables forget, run daily by `apps/server` (sync.md, "Compaction"), on the day each
 * period the privacy notice names ends. The command log keeps an entry `commandDays` after the
 * server answered it, a device unseen for `clientMonths` loses its client id, and a tombstone goes
 * after `tombstoneDays`, raising its space's floor.
 */
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { Ports } from "./Ports.ts";

export * as Compaction from "./Compaction.ts";

/**
 * How long the command log keeps an entry after the server answered it, which a device can't pick
 * up any earlier. Nothing has audit value beyond that: a `Seal` names no mutator, so the server
 * can't tell a signature from other writes.
 */
export const commandDays = 90;

/**
 * How long a device may stay away and keep its client id. Back later, it gets `ClientUnknown` and
 * sends what it hasn't settled again under a new id.
 */
export const clientMonths = 12;

/** How long a tombstone stays: the summer holiday with a wide margin (sync.md, section 1). */
export const tombstoneDays = 180;

/** Rows a statement deleted, counted in the database. */
const counted = (rows: ReadonlyArray<{ readonly count: number }>) => rows[0]?.count ?? 0;

/**
 * The instant every entry `forget` deleted by `now` was answered before: the start of the UTC day
 * `commandDays - 1` days back. A server clock that stepped back dates an entry the prefix takes up
 * to its step later, which the device's 30-day margin covers (`Outbox.forgottenMargin`).
 */
export const forgottenBefore = (now: DateTime.Utc) =>
  DateTime.startOf(DateTime.subtract(now, { days: commandDays - 1 }), "day");

/**
 * Deletes command log entries `commandDays` after their answer, with the row writers they name,
 * and devices unseen for `clientMonths`. A client's entries go as a prefix, so `Pull` names the
 * forgotten ids as a range. One transaction per account, held as a command holds it, so a deletion
 * or a push of the device under way waits or comes first.
 */
export const forget = Effect.fn("Compaction.forget")(function* (now: DateTime.Utc) {
  const sql = yield* SqlClient.SqlClient;
  const accounts = yield* Ports.Accounts;
  const answeredBy = DateTime.formatIsoDateUtc(DateTime.subtract(now, { days: commandDays }));
  const today = DateTime.formatIsoDateUtc(now);

  const due = yield* sql<{ readonly account: string }>`
    select distinct c.account_id as account from sync_client c
    where c.seen_on + make_interval(months => ${clientMonths}) <= ${today}::date
      or exists (
        select 1 from command_log l
        where l.client_id = c.id and (l.processed_at at time zone 'UTC')::date <= ${answeredBy}::date
      )
    order by account
  `;

  const each = Effect.fnUntraced(function* (account: string) {
    if (!(yield* accounts.hold(account))) return { commands: 0, clients: 0 };

    // Who last wrote a row is part of the change the entry records.
    const commands = yield* sql<{ readonly count: number }>`
      with due as (
        select l.client_id, max(l.mutation_id) as through
        from command_log l join sync_client c on c.id = l.client_id
        where c.account_id = ${account}
          and (l.processed_at at time zone 'UTC')::date <= ${answeredBy}::date
        group by l.client_id
      ), gone as (
        delete from command_log l using due d
        where l.client_id = d.client_id and l.mutation_id <= d.through
        returning l.client_id, l.mutation_id
      ), unwritten as (
        update sync_row r set written_by_client = null, written_by_mutation = null
        from gone g
        where r.written_by_client = g.client_id and r.written_by_mutation = g.mutation_id
      )
      select count(*)::int as count from gone
    `;

    const clients = yield* sql<{ readonly count: number }>`
      with gone as (
        delete from sync_client
        where account_id = ${account}
          and seen_on + make_interval(months => ${clientMonths}) <= ${today}::date
        returning id
      ), unwritten as (
        update sync_row set written_by_client = null, written_by_mutation = null
        where written_by_client in (select id from gone)
      )
      select count(*)::int as count from gone
    `;

    return { commands: counted(commands), clients: counted(clients) };
  });

  return yield* Effect.reduce(
    due,
    () => ({ commands: 0, clients: 0 }),
    (total, { account }) =>
      Effect.map(sql.withTransaction(each(account)), (counts) => ({
        commands: total.commands + counts.commands,
        clients: total.clients + counts.clients,
      })),
  );
});

/**
 * Deletes tombstones past `tombstoneDays`, a space at a time under its lock as a write takes it,
 * and raises the space's floor to the highest version deleted.
 */
export const purge = Effect.fn("Compaction.purge")(function* (now: DateTime.Utc) {
  const sql = yield* SqlClient.SqlClient;
  const deletedBy = DateTime.formatIsoDateUtc(DateTime.subtract(now, { days: tombstoneDays }));

  // Records of resets a device abandoned, or that a pull wrote after its account was deleted, go
  // with the rest. A reset paused across this run starts over.
  yield* sql`delete from sync_reset`;

  // Tombstones from before `deleted_on`, or from the release before during a rollback, count
  // from the first purge that sees them, and keep only their ids like any other.
  yield* sql`
    update sync_row set deleted_on = ${DateTime.formatIsoDateUtc(now)}::date, envelope = null
    where deleted_on is null and data is null and ct is null
  `;

  const spaces = yield* sql<{ readonly space: string }>`
    select distinct space_id as space from sync_row where deleted_on <= ${deletedBy}::date
    order by space
  `;

  const each = Effect.fnUntraced(function* (space: string) {
    const locked = yield* sql`select 1 from space where id = ${space} for no key update`;

    if (locked.length === 0) return 0;

    const [gone] = yield* sql<{ readonly count: number; readonly highest: number }>`
      with gone as (
        delete from sync_row
        where space_id = ${space} and data is null and ct is null
          and deleted_on <= ${deletedBy}::date
        returning version
      )
      select count(*)::int as count, coalesce(max(version), 0)::float8 as highest from gone
    `;

    if (gone === undefined || gone.count === 0) return 0;

    yield* sql`update space set floor = greatest(floor, ${gone.highest}) where id = ${space}`;

    return gone.count;
  });

  return yield* Effect.reduce(
    spaces,
    () => 0,
    (total, { space }) => Effect.map(sql.withTransaction(each(space)), (count) => total + count),
  );
});
