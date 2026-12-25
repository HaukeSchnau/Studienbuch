/**
 * The Notfallkarte's sign-in for an account that signed up without an address, also after it added
 * one (ADR 0050). A card login is a Better Auth account row, whose `accountId` is the SHA-256 of
 * the login the device derives from the card's 128 bits, so a dump can't be searched for it.
 */
import { Accounts } from "@stu/api/Accounts";
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Hex from "effect/encoding/Hex";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { Database } from "../infra/database/Database.ts";
import { AccountLock } from "../account/AccountLock.ts";

export * as CardLogins from "./CardLogins.ts";

/** The `providerId` of a card login. */
export const provider = Accounts.cardLogin;

/** The `accountId` a login is stored under: the hex SHA-256 of its 32 bytes. */
export const digest = Effect.fn("CardLogins.digest")(function* (login: string) {
  const crypto = yield* Crypto.Crypto;
  // `Accounts.Login` checked the text, so it decodes. A login that didn't must never share a row.
  const bytes = yield* Base64Url.decode(login).pipe(Effect.fromResult, Effect.orDie);

  return Hex.encode(yield* Effect.orDie(crypto.digest("SHA-256", bytes)));
});

/**
 * Holds the card a sign-up sends, by its login's `accountId`, until the caller's transaction ends,
 * before its other locks (`docs/internals/sign-up-locks.md`), so a retry that overlaps the first
 * sign-up with the card finds the account it made. A key collision only makes two cards wait.
 */
export const holdSignUp = Effect.fn("CardLogins.holdSignUp")(function* (accountId: string) {
  const sql = yield* SqlClient.SqlClient;
  const key = `studienbuch.card:${accountId}`;

  // The first may wait for its school's publish, and the retry for all of the first.
  yield* Database.waitLonger;
  yield* sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
});

/**
 * The account whose card the login is from. Holds the account and the login for share until the
 * caller's transaction ends (`AccountLock`), so `replace` can't retire it meanwhile.
 */
export const owner = Effect.fn("CardLogins.owner")(function* (login: string) {
  return yield* AccountLock.holdLoginOwner(provider, yield* digest(login));
});

/**
 * Runs `signIn` for the account whose card the login is from, or answers none. The login stays
 * held until `signIn` made its session, so a new card retires it either before, and the login is
 * unknown, or after, and ends that session (`replace`).
 */
export const signingIn = <A, E, R>(
  login: string,
  signIn: (account: string) => Effect.Effect<A, E, R>,
) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    sql.withTransaction(
      // `signIn` waits for Better Auth on its own pool while this transaction idles.
      Effect.andThen(
        Database.waitLonger,
        Effect.flatMap(owner(login), (account) =>
          Option.isNone(account) ? Effect.succeedNone : Effect.asSome(signIn(account.value)),
        ),
      ),
    ),
  );

/**
 * `signingIn` for somebody who types the card. It notes first that the card was used, whether or not
 * their app then confirms it, so `replace` ends their session. The note is a statement of its own
 * that holds nothing while it waits, since two sign-ins that share the login couldn't both write it.
 * Without a note nobody signs in: a login that is added just then is known at the next try.
 */
export const signInWith = Effect.fn("CardLogins.signInWith")(function* <A, E, R>(
  login: string,
  signIn: (account: string) => Effect.Effect<A, E, R>,
) {
  const sql = yield* SqlClient.SqlClient;

  const noted = yield* sql`
    update auth_account set used = true
    where "providerId" = ${provider} and "accountId" = ${yield* digest(login)}
    returning 1
  `;

  return noted.length === 0 ? Option.none<A>() : yield* signingIn(login, signIn);
});

/**
 * Notes that somebody opens the notebook with one of the account's cards, which may be on a session
 * they had before. In the caller's transaction, which holds the account for update (`AccountLock`).
 */
export const opening = Effect.fn("CardLogins.opening")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    update auth_account set used = true where "userId" = ${account} and "providerId" = ${provider}
  `;
});

/**
 * Whether the account's Notfallkarte signs in: it has a card login, which an address added later
 * leaves alone, or it has no address, so its first card gets one.
 */
export const signsIn = Effect.fn("CardLogins.signsIn")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql<{ readonly email: string; readonly login: boolean }>`
    select u.email, exists (
      select 1 from auth_account a where a."userId" = u.id and a."providerId" = ${provider}
    ) as login
    from auth_user u where u.id = ${account}
  `;

  return row !== undefined && (row.login || Accounts.isPlaceholder(row.email));
});

/**
 * Whether a card the student confirmed signs in to the account. Nobody may have the code of one that
 * waits (`key_wrapper.unconfirmed_login`), so it is no way in that anything may rely on.
 */
export const confirmed = Effect.fn("CardLogins.confirmed")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql`
    select 1 from auth_account a
    where a."userId" = ${account} and a."providerId" = ${provider} and not exists (
      select 1 from key_wrapper w
      where w.account_id = ${account} and w.unconfirmed_login = a."accountId"
    )
  `;

  return row !== undefined;
});

/** A session that ended, and the SHA-256 of its token, which a renewal keeps (`Keys.Ended`). */
export interface Ended {
  readonly id: string;
  readonly hash: string;
}

/**
 * Gives the account a card login beside those it has, by its `digest`, in the caller's transaction.
 * Answers false, and changes nothing, when the login is another account's.
 */
export const add = Effect.fn("CardLogins.add")(function* (account: string, accountId: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    insert into auth_account (id, "accountId", "providerId", "userId")
    values (${Hex.encode(yield* Effect.orDie((yield* Crypto.Crypto).randomBytes(16)))},
      ${accountId}, ${provider}, ${account})
    on conflict ("providerId", "accountId") do nothing
  `;

  const [row] = yield* sql<{ readonly userId: string }>`
    select "userId" from auth_account where "providerId" = ${provider} and "accountId" = ${accountId}
  `;

  return row?.userId === account;
});

/**
 * Makes the login the account's only card login, in the caller's transaction, and answers the
 * sessions it ended. Answers none, and changes nothing, when the login is another account's.
 * `unconfirmed` are the digests of the logins whose card never counted.
 */
export const replace = Effect.fn("CardLogins.replace")(function* (
  account: string,
  login: string,
  session: string,
  unconfirmed: ReadonlyArray<string> = [],
) {
  const sql = yield* SqlClient.SqlClient;
  const accountId = yield* digest(login);

  if (!(yield* add(account, accountId))) return Option.none<ReadonlyArray<Ended>>();

  const retired = yield* sql<{ readonly login: string; readonly used: boolean | null }>`
    delete from auth_account
    where "userId" = ${account} and "providerId" = ${provider} and "accountId" <> ${accountId}
    returning "accountId" as login, used
  `;

  // As far as anyone knows, nobody has the code of a card that never counted and was never used.
  if (retired.every(({ login: old, used }) => unconfirmed.includes(old) && used !== true)) {
    return Option.some<ReadonlyArray<Ended>>([]);
  }

  // Whoever found the old card may have signed in with it, so a new card signs out every other
  // device, as a new password does. These rows pass no Better Auth hook.
  const ended = yield* sql<Ended>`
    delete from auth_session where "userId" = ${account} and id <> ${session}
    returning id, encode(sha256(convert_to(token, 'UTF8')), 'hex') as hash
  `;

  return Option.some(ended);
});
