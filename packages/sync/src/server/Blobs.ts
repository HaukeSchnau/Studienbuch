/**
 * The files rows hold, as ciphertexts in the bucket. A row's envelope lists its blobs, and that list
 * decides when one goes and who downloads it, besides the account that uploaded it, so knowing a hash
 * grants nothing. Uploads, new names and deletions of a blob lock its hash, after any account or space.
 */
import { SealedBlob } from "@stu/e2ee";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import * as Stream from "effect/Stream";
import type { Connection } from "../protocol/Connection.ts";
import { Ports } from "./Ports.ts";

export * as Blobs from "./Blobs.ts";

/**
 * How long a blob stays after the last row that named it went, so that a restored backup finds the
 * blobs its rows name. A backup is forgotten in the first nightly run after 30 days, so none is
 * older than 31. The privacy notice gives the deletion 35 days, `collect`'s daily run included.
 */
export const keptDays = 32;

/**
 * The least an object without a row stays once found, however old it is. A server started on an empty
 * or a wrong database finds every photo so, and an operator has these days to stop it.
 */
export const adoptedDays = 2;

/** How much an account with photos may store: about 2,500 of them, to stop abuse and no student. */
export const quotaBytes = 1024 * 1024 * 1024;

/**
 * How long a deletion the bucket didn't confirm may still take the object. More than the ten minutes
 * we give it, because a server that stops leaves only the note from before it went out.
 */
const removalSettles = Duration.minutes(15);

/** Blobs per statement and per page, so that none takes long. */
const pageSize = 1_000;

/** The bytes aren't the blob they were sent as: another hash, or a length no device makes. */
export class NotTheBlob extends Schema.TaggedError<NotTheBlob, { readonly brand: unique symbol }>()(
  "Blobs.NotTheBlob",
  {},
) {}

/** The account's blobs would pass what `Ports.BlobQuota` lets it store. */
export class QuotaFull extends Schema.TaggedError<QuotaFull, { readonly brand: unique symbol }>()(
  "Blobs.QuotaFull",
  {},
) {}

/** `Ports.BlobQuota` lets the account store nothing. */
export class NotAllowed extends Schema.TaggedError<NotAllowed, { readonly brand: unique symbol }>()(
  "Blobs.NotAllowed",
  {},
) {}

/** The account isn't in the space it uploads for, as after a school left. */
export class NotMember extends Schema.TaggedError<NotMember, { readonly brand: unique symbol }>()(
  "Blobs.NotMember",
  {},
) {}

/** The account was deleted while its request ran. */
export class AccountGone extends Schema.TaggedError<
  AccountGone,
  { readonly brand: unique symbol }
>()("Blobs.AccountGone", {}) {}

/** Blobs whose object the bucket didn't delete. The next run tries them again. */
export class Incomplete extends Schema.TaggedError<Incomplete, { readonly brand: unique symbol }>()(
  "Blobs.Incomplete",
  { blobs: Schema.Int },
) {}

/** Whether the live row `r` names the blob `hash`. The first condition is `sync_row_blobs`' own. */
const names = (sql: SqlClient.SqlClient, hash: Statement.Fragment) => sql`
  r.envelope -> 'blobs' <> '[]'::jsonb and r.envelope -> 'blobs' @> jsonb_build_array(${hash})
  and r.ct is not null
`;

const keyOf = (hash: string) => `studienbuch.blob:${hash}`;

/** Locks the blobs until the transaction ends, in one order for every caller. */
export const lock = Effect.fn("Blobs.lock")(function* (hashes: Iterable<string>) {
  const sql = yield* SqlClient.SqlClient;

  for (const hash of [...new Set(hashes)].sort()) {
    yield* sql`select pg_advisory_xact_lock(hashtextextended(${keyOf(hash)}, 0))`;
  }
});

/** `lock` for one blob, or false at once while another transaction holds it. */
const tryLock = Effect.fnUntraced(function* (hash: string) {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql<{ readonly locked: boolean }>`
    select pg_try_advisory_xact_lock(hashtextextended(${keyOf(hash)}, 0)) as locked
  `;

  return row?.locked === true;
});

/**
 * Fails while a deletion the bucket didn't confirm may still take one of the objects, even one written
 * again since. The device tries again later. The caller holds the locks.
 */
const settled = Effect.fnUntraced(function* (hashes: ReadonlyArray<string>) {
  const sql = yield* SqlClient.SqlClient;
  const since = DateTime.subtractDuration(yield* DateTime.now, removalSettles);

  const unsettled = yield* sql`
    select 1 from blob
    where hash = any(${hashes}::text[]) and remove_failed_at > ${DateTime.toDateUtc(since)} limit 1
  `;

  if (unsettled.length > 0) return yield* Ports.BucketUnavailable.make();
});

/** A time a device or an operator gave, as Postgres takes it: never later than now, nor before 1970. */
const past = (at: DateTime.Utc) =>
  Effect.map(DateTime.now, (now) =>
    DateTime.toDateUtc(DateTime.max(DateTime.makeUnsafe(0), DateTime.min(at, now))),
  );

/**
 * Stores an upload for the account. It writes the object every time: the bytes are the same, and a
 * write keeps an object that a deletion was about to take. Until a row names the blob, its time runs
 * from its command's, so a photo removed again before the server heard of either goes in time too.
 */
export const put = Effect.fn("Blobs.put")(function* (
  account: string,
  hash: string,
  ct: Uint8Array,
  from: Connection.Upload,
) {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* Ports.BlobStore;
  const accounts = yield* Ports.Accounts;
  const quota = (yield* Ports.BlobQuota).bytesOf(account);

  if (!SealedBlob.isSealedLength(ct.length) || (yield* SealedBlob.hashOf(ct)) !== hash) {
    return yield* NotTheBlob.make();
  }

  yield* sql.withTransaction(
    Effect.gen(function* () {
      if (!(yield* accounts.hold(account))) return yield* AccountGone.make();

      const member = yield* sql`
        select 1 from space_member where space_id = ${from.space} and account_id = ${account}
      `;

      if (member.length === 0) return yield* NotMember.make();

      // Before the bucket: a device tries again while that is unavailable, and sends nothing else.
      if (quota === 0) return yield* NotAllowed.make();

      if (Option.isNone(store)) return yield* Ports.BucketUnavailable.make();
      yield* lock([hash]);
      yield* settled([hash]);

      const [stored] = yield* sql<{ readonly bytes: number }>`
        select coalesce(sum(bytes), 0)::float8 as bytes from blob
        where account_id = ${account} and hash <> ${hash}
      `;

      if ((stored?.bytes ?? 0) + ct.length > quota) return yield* QuotaFull.make();
      yield* store.value.put(hash, ct);

      yield* sql`
        insert into blob (hash, account_id, bytes) values (${hash}, ${account}, ${ct.length})
        on conflict (hash, account_id) do nothing
      `;
      yield* sql`
        update blob b set unreferenced_since = ${yield* past(from.at)}
        where b.hash = ${hash}
          and not exists (select 1 from sync_row r where ${names(sql, sql`b.hash`)})
      `;
    }),
  );
});

/** The blobs of `hashes` that a live row in a space the account reads names. */
const readable = Effect.fnUntraced(function* (account: string, hashes: ReadonlyArray<string>) {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql<{ readonly hash: string }>`
    select h.hash from unnest(${hashes}::text[]) as h(hash)
    where exists (
      select 1 from sync_row r join space_member m on m.space_id = r.space_id
      where m.account_id = ${account} and ${names(sql, sql`h.hash`)}
    )
  `;

  return new Set(rows.map((row) => row.hash));
});

/** The blobs of `hashes` the account uploaded, whether or not a row still names them. */
const uploaded = Effect.fnUntraced(function* (account: string, hashes: ReadonlyArray<string>) {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql<{ readonly hash: string }>`
    select hash from blob where account_id = ${account} and hash = any(${hashes}::text[])
  `;

  return new Set(rows.map((row) => row.hash));
});

/**
 * A blob's ciphertext, or `None` alike for one that doesn't exist and one of someone else's. Its own
 * account gets it as long as it is kept: a phone may have deleted its entry before it saw the photo,
 * which it then shows on a card (ADR 0060).
 */
export const get = Effect.fn("Blobs.get")(function* (account: string, hash: string) {
  const store = yield* Ports.BlobStore;

  if (Option.isNone(store)) return yield* Ports.BucketUnavailable.make();

  return (yield* readable(account, [hash])).has(hash) ||
    (yield* uploaded(account, [hash])).has(hash)
    ? yield* store.value.get(hash)
    : Option.none<Uint8Array>();
});

/**
 * Which of `hashes` the account may not name in a row yet: it neither uploaded the blob nor can
 * download it, or the bucket lacks the object. The bucket decides about the bytes, because a
 * restored database can hold a `blob` row whose object went since. The caller holds the locks.
 */
export const missing = Effect.fn("Blobs.missing")(function* (
  account: string,
  hashes: ReadonlyArray<string>,
) {
  const store = yield* Ports.BlobStore;

  if (Option.isNone(store) || hashes.length === 0) return hashes;
  yield* settled(hashes);

  const known = new Set([
    ...(yield* uploaded(account, hashes)),
    ...(yield* readable(account, hashes)),
  ]);

  return yield* Effect.filter(
    hashes,
    (hash) =>
      known.has(hash) ? Effect.map(store.value.holds(hash), (held) => !held) : Effect.succeed(true),
    { concurrency: 4 },
  );
});

/** Notes that a row names the blobs now. The caller holds their locks. */
export const named = Effect.fn("Blobs.named")(function* (hashes: ReadonlyArray<string>) {
  const sql = yield* SqlClient.SqlClient;

  if (hashes.length === 0) return;

  yield* sql`
    update blob set unreferenced_since = null
    where hash = any(${hashes}::text[]) and unreferenced_since is not null
  `;
});

/**
 * Notes that a row stopped naming the blobs `at` a time, for those no other live row names, after
 * the caller wrote the row. `at` is when the student removed the photo, by their device's clock, so
 * neither an offline phone nor a restore that has the device send it again starts the time over.
 */
export const dropped = Effect.fn("Blobs.dropped")(function* (
  hashes: ReadonlyArray<string>,
  at: DateTime.Utc,
) {
  const sql = yield* SqlClient.SqlClient;

  if (hashes.length === 0) return;

  yield* sql`
    update blob b set unreferenced_since = ${yield* past(at)}
    where b.hash = any(${hashes}::text[])
      and not exists (select 1 from sync_row r where ${names(sql, sql`b.hash`)})
  `;
});

/**
 * Before the caller deletes `spaces`, in its transaction: the blobs only their rows name lose the
 * account that uploaded them at once, and go `keptDays` after `at`, the day the spaces end.
 */
export const leave = Effect.fn("Blobs.leave")(function* (
  spaces: ReadonlyArray<string>,
  at: DateTime.Utc,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    update blob b set unreferenced_since = ${yield* past(at)}, account_id = null
    where b.hash in (
        select jsonb_array_elements_text(r.envelope -> 'blobs') from sync_row r
        where r.space_id = any(${spaces}::text[]) and r.ct is not null
          and r.envelope -> 'blobs' <> '[]'::jsonb
      )
      and not exists (
        select 1 from sync_row r
        where r.space_id <> all(${spaces}::text[]) and ${names(sql, sql`b.hash`)}
      )
  `;
});

/** Clears the account from every blob it uploaded, in the transaction that deletes it. */
export const forget = Effect.fn("Blobs.forget")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`update blob set account_id = null where account_id = ${account}`;
});

/**
 * Clears the account from the blobs no row names, in the transaction that ends its part at a school:
 * nothing says any more which space a removed photo was in. A command that still waits for such an
 * upload has its device upload it again.
 */
export const forgetUnnamed = Effect.fn("Blobs.forgetUnnamed")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    update blob set account_id = null
    where account_id = ${account} and unreferenced_since is not null
  `;
});

/**
 * Gives the objects without a `blob` row one, as a restored backup or an upload whose commit failed
 * leaves them. Their time runs from their upload, which is no later than any removal a restore took
 * back, but for `adoptedDays`. A blob someone uploads or names now is left to them.
 */
const adopt = Effect.fnUntraced(function* (bucket: Ports.Bucket, now: DateTime.Utc) {
  const sql = yield* SqlClient.SqlClient;
  const earliest = DateTime.subtract(now, { days: keptDays - adoptedDays });
  let adopted = 0;

  const one = ({ hash, bytes, storedAt }: Ports.StoredBlob) =>
    sql.withTransaction(
      Effect.gen(function* () {
        if (!(yield* tryLock(hash))) return;
        const since = DateTime.toDateUtc(DateTime.max(storedAt, earliest));

        const added = yield* sql`
          insert into blob (hash, account_id, bytes, unreferenced_since)
          select ${hash}, null, ${bytes}, ${since}::timestamptz
          where not exists (select 1 from blob where hash = ${hash})
          returning 1
        `;

        adopted += added.length;
      }),
    );

  yield* bucket.list.pipe(
    Stream.grouped(pageSize),
    Stream.runForEach(
      Effect.fnUntraced(function* (stored) {
        const known = yield* sql<{ readonly hash: string }>`
          select distinct hash from blob where hash = any(${stored.map(({ hash }) => hash)}::text[])
        `;

        const hashes = new Set(known.map((row) => row.hash));

        yield* Effect.forEach(
          stored.filter(({ hash }) => !hashes.has(hash)),
          one,
          { concurrency: 1, discard: true },
        );
      }),
    ),
  );

  return adopted;
});

/** Notes that a deletion of the object is open from now on. */
const note = Effect.fnUntraced(function* (hash: string) {
  const sql = yield* SqlClient.SqlClient;
  const now = DateTime.toDateUtc(yield* DateTime.now);

  yield* sql`update blob set remove_failed_at = ${now} where hash = ${hash}`;
});

/**
 * Whether one blob's time is over at `cutoff` and no row names it after all: a mark only says when to
 * look. Notes the deletion before the bucket hears of it, so phones wait (`settled`) also when the
 * server stops in between. Fails while an earlier one may still take the object.
 */
const claim = Effect.fnUntraced(function* (hash: string, cutoff: Date) {
  const sql = yield* SqlClient.SqlClient;

  yield* lock([hash]);

  const [state] = yield* sql<{ readonly due: boolean; readonly live: boolean }>`
    select coalesce(bool_and(b.unreferenced_since <= ${cutoff}), false) as due,
      exists (select 1 from sync_row r where ${names(sql, sql`${hash}::text`)}) as live
    from blob b where b.hash = ${hash}
  `;

  if (state?.live === true) {
    yield* named([hash]);

    return false;
  }

  if (state?.due !== true) return false;
  yield* settled([hash]);
  yield* note(hash);

  return true;
});

/**
 * Deletes one blob whose time is over, and answers whether it went. The object goes first, because a
 * row left without one is harmless, as a new name asks the bucket.
 */
const removeDue = Effect.fnUntraced(function* (bucket: Ports.Bucket, hash: string, cutoff: Date) {
  const sql = yield* SqlClient.SqlClient;

  if (!(yield* sql.withTransaction(claim(hash, cutoff)))) return false;
  // It may land from now on, however long it took to fail.
  yield* bucket.remove(hash).pipe(Effect.tapError(() => note(hash)));
  yield* sql`delete from blob where hash = ${hash}`;

  return true;
});

/** Marks the blobs no live row names that no deletion marked. */
const mark = Effect.fnUntraced(function* (now: DateTime.Utc) {
  const sql = yield* SqlClient.SqlClient;
  let after = "";

  for (;;) {
    const page = yield* sql<{ readonly hash: string }>`
      select distinct hash from blob where unreferenced_since is null and hash > ${after}
      order by hash limit ${pageSize}
    `;

    const last = page.at(-1);

    if (last === undefined) return;
    after = last.hash;

    yield* sql`
      update blob b set unreferenced_since = ${DateTime.toDateUtc(now)}
      where b.hash = any(${page.map(({ hash }) => hash)}::text[]) and b.unreferenced_since is null
        and not exists (select 1 from sync_row r where ${names(sql, sql`b.hash`)})
    `;
  }
});

/** What a run of `collect` did. */
export interface Collected {
  readonly adopted: number;
  readonly deleted: number;
}

/**
 * The daily cleanup: adopts objects without a row, marks blobs no live row names that nothing
 * marked, as a release before blobs leaves them, and deletes those unnamed for `keptDays`. A blob
 * the bucket won't delete stops no other, and fails the run at its end. `None` without a bucket.
 */
export const collect = Effect.fn("Blobs.collect")(function* (now: DateTime.Utc) {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* Ports.BlobStore;

  if (Option.isNone(store)) return Option.none<Collected>();
  const adopted = yield* adopt(store.value, now);

  yield* mark(now);
  const cutoff = DateTime.toDateUtc(DateTime.subtract(now, { days: keptDays }));

  const due = yield* sql<{ readonly hash: string }>`
    select distinct hash from blob where unreferenced_since <= ${cutoff} order by hash
  `;

  const [went, failed] = yield* Effect.partition(
    due,
    ({ hash }) =>
      removeDue(store.value, hash, cutoff).pipe(
        Effect.tapError((error) => Effect.logWarning("A blob wasn't deleted", error)),
      ),
    { concurrency: 4 },
  );

  if (failed.length > 0) return yield* Incomplete.make({ blobs: failed.length });

  return Option.some<Collected>({ adopted, deleted: went.filter(Boolean).length });
});
