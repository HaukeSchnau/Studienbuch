/**
 * Sessions an operator ends from the console in an incident (AVV § 7(2)). A device keeps its
 * entries and outbox and asks to sign in again, as after an expiry. Each token's hash stays with
 * its account (`ended_session`), so the device wipes itself if the account is deleted later. The
 * console runs in a process of its own, so the ids reach the serving one by `NOTIFY`.
 */
import * as PgClient from "@effect/sql-pg/PgClient";
import { Accounts } from "@stu/api/Accounts";
import type { School } from "@stu/core";
import * as Data from "effect/Data";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Schedule from "effect/Schedule";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

export * as Sessions from "./Sessions.ts";

/** Whose sessions end. */
export type Scope = Data.TaggedEnum<{
  Account: { readonly account: string };
  School: { readonly school: School.Id };
  All: {};
}>;

export const Scope = Data.taggedEnum<Scope>();

/** The `LISTEN` channel, whose payload is one ended session's id. */
const channel = "stu_session_ended";

/**
 * How many sessions, of how many accounts, and how many of those accounts can sign in again only
 * with their Notfallkarte: no address and no passkey.
 */
export interface Counted {
  readonly sessions: number;
  readonly accounts: number;
  readonly cardOnly: number;
}

/** A session's account, as `counted` reads it. */
interface Found {
  readonly account: string;
  readonly email: string;
  readonly hasPasskey: boolean;
}

/** The sessions of `scope` that still count, by Better Auth's test: `expiresAt` isn't past. */
const inScope = (sql: SqlClient.SqlClient, scope: Scope) => {
  const { account, school } = Scope.$match(scope, {
    Account: ({ account }) => ({ account, school: null }),
    School: ({ school }) => ({ account: null, school }),
    All: () => ({ account: null, school: null }),
  });

  return sql`
    "expiresAt" >= now()
    and (${account}::text is null or "userId" = ${account})
    and (${school}::text is null
      or "userId" in (select account_id from school_access where school_id = ${school}))
  `;
};

/** The columns of `Found` beside `account`, from `u`, the session's `auth_user` row. */
const signIn = (sql: SqlClient.SqlClient) =>
  sql`u.email, exists (select 1 from auth_passkey p where p."userId" = u.id) as "hasPasskey"`;

const counted = (rows: ReadonlyArray<Found>): Counted => ({
  sessions: rows.length,
  accounts: new Set(rows.map((row) => row.account)).size,
  cardOnly: new Set(
    rows.flatMap((row) =>
      Accounts.isPlaceholder(row.email) && !row.hasPasskey ? [row.account] : [],
    ),
  ).size,
});

/** The sessions `end` would end now. */
export const count = Effect.fn("Sessions.count")(function* (scope: Scope) {
  const sql = yield* SqlClient.SqlClient;

  return counted(
    yield* sql<Found>`
      select u.id as account, ${signIn(sql)}
      from auth_session join auth_user u on u.id = "userId"
      where ${inScope(sql, scope)}
    `,
  );
});

/** What `end` ended: its counts, and the SHA-256 of each ended session's token. */
export interface Ended extends Counted {
  readonly hashes: ReadonlyArray<string>;
}

/**
 * Deletes the sessions of `scope`, keeps each token's hash with its account, and notifies each id
 * on `channel` in one statement, whose notifications Postgres delivers to every listening process
 * once it commits.
 */
export const end = Effect.fn("Sessions.end")(function* (scope: Scope) {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql<Found & { readonly hash: string }>`
    with ended as (
      delete from auth_session where ${inScope(sql, scope)}
      returning id, "userId", encode(sha256(convert_to(token, 'UTF8')), 'hex') as hash
    ), kept as (
      insert into ended_session (token_hash, account_id)
      select hash, "userId" from ended
      on conflict do nothing
    )
    select u.id as account, ${signIn(sql)}, ended.hash, pg_notify(${channel}, ended.id)
    from ended join auth_user u on u.id = ended."userId"
  `;

  return { ...counted(rows), hashes: rows.map((row) => row.hash) } satisfies Ended;
});

/**
 * The ids `end` notifies from any process, for as long as the caller's scope lasts. It returns once
 * `LISTEN` holds, so no end slips past a starting server. A lost connection listens again a second
 * later; a connection whose end it missed meanwhile closes at its next session check.
 */
export const listen = Effect.gen(function* () {
  const pg = yield* PgClient.PgClient;
  const ids = yield* PubSub.unbounded<string>();
  const listening = yield* Deferred.make<void>();

  yield* Effect.scoped(
    Effect.gen(function* () {
      const notifications = yield* pg.listen(channel);
      yield* Deferred.succeed(listening, undefined);

      yield* Stream.fromQueue(notifications).pipe(
        Stream.runForEach((notification) => PubSub.publish(ids, notification.payload)),
      );
    }),
  ).pipe(
    Effect.tapError((error) =>
      Effect.logWarning("LISTEN for ended sessions lost its connection", error),
    ),
    Effect.retry(Schedule.spaced("1 second")),
    Effect.forever,
    Effect.forkScoped,
  );

  yield* Deferred.await(listening);

  return Stream.fromPubSub(ids);
});

/**
 * Tells every listening process of sessions a deletion ended elsewhere, such as a school's exit run
 * from the console, so their connections close at once, as after `end`. Call it after the commit.
 */
export const notify = Effect.fn("Sessions.notify")(function* (ids: ReadonlyArray<string>) {
  const sql = yield* SqlClient.SqlClient;

  if (ids.length === 0) return;

  yield* sql`select pg_notify(${channel}, id) from unnest(${ids}::text[]) as id`;
});
