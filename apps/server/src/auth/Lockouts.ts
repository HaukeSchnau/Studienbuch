/**
 * Accounts an operator locked in an incident, such as a stolen password or a copied Notfallkarte
 * (AVV § 7(2), GDPR Art. 32). A lock ends the account's sessions, and until the operator unlocks
 * it, every way in refuses: Better Auth makes every session through one path, whose hook asks
 * `isLockedOn`. The devices keep their entries and outboxes, as after `Sessions.end`.
 */
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { Pool } from "pg";
import { Sessions } from "./Sessions.ts";

export * as Lockouts from "./Lockouts.ts";

/**
 * Why an account is locked, as a tag such as an incident id: the console prints it and the
 * database keeps it, so it may name nothing about the student.
 */
export const Reason = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9._-]{0,63}$/u));

export interface Lockout {
  readonly account: string;
  readonly reason: string;
  readonly lockedAt: DateTime.Utc;
}

interface Row {
  readonly account: string;
  readonly reason: string;
  readonly lockedAt: Date;
}

const lockoutOf = ({ account, reason, lockedAt }: Row): Lockout => ({
  account,
  reason,
  lockedAt: DateTime.fromDateUnsafe(lockedAt),
});

/**
 * Locks the account, or keeps its earlier lock, and ends its sessions. The lock commits before the
 * sessions end, so a session that a sign-in makes meanwhile either finds the lock in `isLockedOn` or
 * ends here: never call it inside a transaction. Running it again ends what an interrupted run left.
 */
export const lock = Effect.fn("Lockouts.lock")(function* (
  account: string,
  reason: typeof Reason.Type,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    insert into account_lockout (account_id, reason) values (${account}, ${reason})
    on conflict (account_id) do nothing
  `;

  return yield* Sessions.end(Sessions.Scope.Account({ account }));
});

/** Unlocks the account, and answers whether it was locked. */
export const unlock = Effect.fn("Lockouts.unlock")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`delete from account_lockout where account_id = ${account} returning 1`;

  return rows.length > 0;
});

const select = (sql: SqlClient.SqlClient) =>
  sql`select account_id as account, reason, locked_at as "lockedAt" from account_lockout`;

/** The account's lock, if it has one. */
export const find = Effect.fn("Lockouts.find")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<Row>`${select(sql)} where account_id = ${account}`;

  return Option.map(Option.fromNullishOr(row), lockoutOf);
});

/** Every lock, the oldest first. */
export const list = Effect.fn("Lockouts.list")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<Row>`${select(sql)} order by locked_at, account_id`;

  return rows.map(lockoutOf);
});

/**
 * Whether the account is locked, on Better Auth's own pool for its session hook: a card sign-in
 * holds a `serve` connection while Better Auth makes its session, so waiting for another could
 * starve that pool.
 */
export const isLockedOn = (pool: Pool, account: string) =>
  pool
    .query("select 1 from account_lockout where account_id = $1", [account])
    .then(({ rowCount }) => (rowCount ?? 0) > 0);
