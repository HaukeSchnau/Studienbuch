/**
 * Accounts an operator locked in an incident (AVV Anlage 1 Nr. 11, GDPR Art. 32). Every way in
 * refuses, or only the one the lock still admits, so the student's device signs in and renews
 * first: Better Auth makes every session through one path, whose hook asks `admitsOn`.
 */
import * as Data from "effect/Data";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import type { Pool } from "pg";

export * as Lockouts from "./Lockouts.ts";

/**
 * Why an account is locked, as a tag such as an incident id: the console prints it and the
 * database keeps it, so it may name nothing about the student.
 */
export const Reason = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9._-]{0,63}$/u));

/**
 * The one way in a lock still admits (`accounts unlock --only`): the account's Notfallkarte, its
 * password, or one passkey by the id `accounts show` prints.
 */
export const Only = Schema.Union([
  Schema.Literals(["card", "password"]),
  Schema.TemplateLiteral(["passkey:", Schema.NonEmptyString]),
]);

/** How a new session came in, by the Better Auth endpoint that made it (`Auth`'s session hook). */
export type Way = Data.TaggedEnum<{
  Card: {};
  Password: {};
  /** By the credential the passkey plugin found and verified the request with. */
  Passkey: { readonly credentialId: string };
  /** A new password replaces its caller's session, which came in by an admitted way already. */
  NewPassword: {};
  /** Every other endpoint, such as an email code, and a session made outside one, as a demo's. */
  Other: {};
}>;

export const Way = Data.taggedEnum<Way>();

export interface Lockout {
  readonly account: string;
  readonly reason: string;
  readonly lockedAt: DateTime.Utc;
  readonly only: Option.Option<typeof Only.Type>;
}

interface Row {
  readonly account: string;
  readonly reason: string;
  readonly lockedAt: Date;
  readonly only: typeof Only.Type | null;
}

const lockoutOf = ({ account, reason, lockedAt, only }: Row): Lockout => ({
  account,
  reason,
  lockedAt: DateTime.fromDateUnsafe(lockedAt),
  only: Option.fromNullishOr(only),
});

/**
 * Records the account's lock, or keeps its earlier one and makes it refuse every way in again.
 * `Containment.lock` ends its sessions after.
 */
export const add = Effect.fn("Lockouts.add")(function* (
  account: string,
  reason: typeof Reason.Type,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    insert into account_lockout (account_id, reason) values (${account}, ${reason})
    on conflict (account_id) do update set only_way = null
  `;
});

/**
 * Notes the lift of a lock that `lifted` returns: the student can sign in again from now, so the
 * inactivity sweep gives the account 30 days from now (`InactiveAccounts.plan`).
 */
const noteLift = (sql: SqlClient.SqlClient, lifted: Statement.Fragment) =>
  sql`
    with lifted as (${lifted})
    insert into account_unlock (account_id) select account_id from lifted
    on conflict (account_id) do update set unlocked_at = excluded.unlocked_at
    returning 1
  `;

/** Lets the locked account sign in only by `only` until it's unlocked, and answers whether it was locked. */
export const admitOnly = Effect.fn("Lockouts.admitOnly")(function* (
  account: string,
  only: typeof Only.Type,
) {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* noteLift(
    sql,
    sql`update account_lockout set only_way = ${only} where account_id = ${account} returning account_id`,
  );

  return rows.length > 0;
});

/** Unlocks the account, and answers whether it was locked. */
export const unlock = Effect.fn("Lockouts.unlock")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* noteLift(
    sql,
    sql`delete from account_lockout where account_id = ${account} returning account_id`,
  );

  return rows.length > 0;
});

const select = (sql: SqlClient.SqlClient) =>
  sql`
    select account_id as account, reason, locked_at as "lockedAt", only_way as only
    from account_lockout
  `;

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

/** Whether a lock whose admitted way is `only` lets a session that came in by `way` stay. */
const admits = (only: string | null, passkey: string | null, way: Way) =>
  only !== null &&
  Way.$match(way, {
    Card: () => only === "card",
    Password: () => only === "password",
    Passkey: () => passkey !== null && only === `passkey:${passkey}`,
    NewPassword: () => true,
    Other: () => false,
  });

/**
 * Whether a new session of the account that came in by `way` may stay: always without a lock,
 * else only by the way the lock admits. On Better Auth's own pool for its session hook: a card
 * sign-in holds a `serve` connection while Better Auth makes its session, so waiting for another
 * could starve that pool.
 */
export const admitsOn = (pool: Pool, account: string, way: Way) =>
  pool
    .query<{ readonly only: string | null; readonly passkey: string | null }>(
      `select l.only_way as only, p.id as passkey from account_lockout l
      left join auth_passkey p on p."userId" = l.account_id and p."credentialID" = $2
      where l.account_id = $1`,
      [account, way._tag === "Passkey" ? way.credentialId : null],
    )
    .then(({ rows: [lock] }) => lock === undefined || admits(lock.only, lock.passkey, way));
