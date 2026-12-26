/**
 * The list that lets a deletion survive a restore (ADR 0059). Each deletion of an account, of its part
 * at a school, of its address or of a school notes an entry in its own transaction, under a random
 * number. The job copies the entry out (`DeletionStore`), and the database keeps the number. After a
 * restore, `DeletionRepeat` repeats the entries whose number the database lacks.
 */
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { DeletionStore } from "./DeletionStore.ts";

export * as DeletionList from "./DeletionList.ts";

/**
 * How long an entry stays outside the database, from its deletion on: longer than any backup, whose
 * oldest is 31 days. The bucket's own rule deletes it a day later, for when the server is off. The
 * privacy notice says up to 35 days.
 */
export const keptDays = 32;

/**
 * How long the database keeps the number: longer than the entry, or the entry would look unknown. So
 * an entry older than this that no number belongs to is none the server left there.
 */
export const numberDays = 34;

/** The time up to which an entry is over at `now`. */
export const expired = (now: DateTime.Utc) => DateTime.subtract(now, { days: keptDays });

/** The time up to which the database has forgotten a number at `now`. */
export const forgotten = (now: DateTime.Utc) => DateTime.subtract(now, { days: numberDays });

const encodeEntry = Schema.encodeEffect(Schema.fromJsonString(DeletionStore.Entry));

const decodeEntry = Schema.decodeUnknownEffect(DeletionStore.Entry);

/**
 * Notes a deletion of `at` in the caller's transaction, so that it is on the list exactly when it
 * committed. A deletion by a rule, such as after 13 months away, notes none: its rule applies again.
 */
export const note = Effect.fn("DeletionList.note")(function* (
  entry: DeletionStore.Entry,
  at: DateTime.Utc,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    insert into listed_deletion (at, entry)
    values (${DateTime.toDateUtc(at)}, ${yield* Effect.orDie(encodeEntry(entry))}::jsonb)
  `;
});

/** The marker is from a database that went further than this one, so this one is an older copy. */
export class Ahead extends Schema.TaggedError<Ahead, { readonly brand: unique symbol }>()(
  "DeletionList.Ahead",
  {},
) {}

/** Whether `marker` is later than any this database had written, by the time it last committed. */
export const isAhead = (marker: DeletionStore.Marker, markedAt: Option.Option<DateTime.Utc>) =>
  !Option.exists(markedAt, (at) => DateTime.isLessThanOrEqualTo(marker.at, at));

/** What this database knows of the list. */
export const standing = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql<{
    readonly markedAt: Date | null;
    readonly comparedAt: Date | null;
    readonly repeatDue: boolean;
  }>`
    select marked_at as "markedAt", compared_at as "comparedAt", repeat_due as "repeatDue"
    from deletion_list
  `;

  const time = (at: Date | null | undefined) =>
    Option.map(Option.fromNullishOr(at), DateTime.fromDateUnsafe);

  return {
    markedAt: time(row?.markedAt),
    comparedAt: time(row?.comparedAt),
    repeatDue: row?.repeatDue ?? false,
  };
}).pipe(Effect.withSpan("DeletionList.standing"));

/** Every number this database holds, with its deletion's time and whether its entry was copied out. */
export const numbers = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql<{ readonly id: string; readonly at: Date; readonly copied: boolean }>`
    select id::text as id, at, entry is null as copied from listed_deletion order by at, id
  `;

  return rows.map(({ id, at, copied }) => ({ id, at: DateTime.fromDateUnsafe(at), copied }));
});

/** Whether an entry waits to be copied out. */
export const waits = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  return (yield* sql`select 1 from listed_deletion where entry is not null limit 1`).length > 0;
});

/**
 * Drops what outlived its time in the database, entries that never got out included, as on a server
 * that has no list yet.
 */
export const forget = Effect.fn("DeletionList.forget")(function* (now: DateTime.Utc) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    update listed_deletion set entry = null
    where entry is not null and at <= ${DateTime.toDateUtc(expired(now))}
  `;
  yield* sql`delete from listed_deletion where at <= ${DateTime.toDateUtc(forgotten(now))}`;
});

/**
 * Compares the list with the database and deletes what is over on both sides. Answers how many entries
 * one side has and the other lacks. In a database nobody restored, that is always none.
 */
export const tidy = Effect.fn("DeletionList.tidy")(function* (
  store: DeletionStore.Store,
  now: DateTime.Utc,
) {
  const sql = yield* SqlClient.SqlClient;
  // Before the database, whose numbers are always there first.
  const { ids, strangers } = yield* store.names;
  const known = yield* numbers;
  const over = expired(now);
  const isOver = ({ at }: { readonly at: DateTime.Utc }) => DateTime.isLessThanOrEqualTo(at, over);

  yield* Effect.forEach(
    known.filter((number) => isOver(number) && ids.has(number.id)),
    ({ id }) => store.remove(id),
    { concurrency: 4, discard: true },
  );

  yield* forget(now);
  yield* sql`
    insert into deletion_list (compared_at) values (${DateTime.toDateUtc(now)})
    on conflict ("only") do update set compared_at = excluded.compared_at
  `;

  const here = new Set(known.map(({ id }) => id));

  return {
    unknown: strangers + [...ids].filter((id) => !here.has(id)).length,
    missing: known.filter((number) => number.copied && !isOver(number) && !ids.has(number.id))
      .length,
  };
});

/** Copies the waiting entries out. From then on the database keeps only their number and time. */
const copy = Effect.fn("DeletionList.copy")(function* (store: DeletionStore.Store) {
  const sql = yield* SqlClient.SqlClient;

  const waiting = yield* sql<{ readonly id: string; readonly at: Date; readonly entry: unknown }>`
    select id::text as id, at, entry from listed_deletion where entry is not null order by at, id
  `;

  yield* Effect.forEach(
    waiting,
    Effect.fnUntraced(function* ({ id, at, entry }) {
      yield* store.put(id, {
        at: DateTime.fromDateUnsafe(at),
        // Only `note` writes it.
        entry: yield* Effect.orDie(decodeEntry(entry)),
      });
      yield* sql`update listed_deletion set entry = null where id = ${id}::uuid`;
    }),
    { concurrency: 4, discard: true },
  );
});

/**
 * Copies the waiting entries out, then renews the marker, which names every entry that is out and in
 * its time. Answers the marker's time. The database commits that time before the marker is written,
 * so a marker ahead of it shows a restore. Until the repeat is due (`DeletionRepeat`), that one stays,
 * or a server that started before `prepare` would wipe out the sign.
 */
export const write = Effect.fn("DeletionList.write")(function* (
  store: DeletionStore.Store,
  now: DateTime.Utc,
) {
  const sql = yield* SqlClient.SqlClient;
  const { markedAt, repeatDue } = yield* standing;

  // First, so that no entry goes out while the marker can't follow. One that isn't ours says nothing.
  const marker = yield* store.marker.pipe(
    Effect.catchTags({ "DeletionStore.NotOurs": () => Effect.succeedNone }),
  );

  yield* copy(store);

  if (!repeatDue && Option.exists(marker, (it) => isAhead(it, markedAt)))
    return yield* Ahead.make();

  // Never back, even when the host's clock is set back.
  const [marked] = yield* sql<{ readonly at: Date }>`
    insert into deletion_list as list (marked_at) values (${DateTime.toDateUtc(now)})
    on conflict ("only") do update
      set marked_at = greatest(excluded.marked_at, list.marked_at + interval '1 millisecond')
    returning marked_at as at
  `;

  const at = marked === undefined ? now : DateTime.fromDateUnsafe(marked.at);
  const over = expired(now);

  yield* store.mark({
    at,
    entries: (yield* numbers).flatMap((number) =>
      number.copied && DateTime.isGreaterThan(number.at, over)
        ? [{ id: number.id, at: number.at }]
        : [],
    ),
  });

  return at;
});
