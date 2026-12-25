/**
 * ADR 0025's fresh sign-in: adding a passkey or a recovery wrapper, or deleting the account, needs
 * a session at most `Keys.freshSignInMinutes` old, by the database's clock that stamped it.
 */
import { Keys } from "@stu/api/Keys";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

export * as FreshSignIn from "./FreshSignIn.ts";

/** How long a password from "Passwort vergessen?" adds and removes no way in. */
const newPasswordHours = 24;

/**
 * Whether the account's session signed in recently enough to delete the account or change its
 * address. Adding or removing a way in asks for more (`mayChangeWays`).
 */
export const isFresh = Effect.fn("FreshSignIn.isFresh")(function* (
  account: string,
  session: string,
) {
  const sql = yield* SqlClient.SqlClient;

  const fresh = yield* sql`
    select 1 from auth_session
    where id = ${session} and "userId" = ${account}
      and "createdAt" > now() - make_interval(mins => ${Keys.freshSignInMinutes})
  `;

  return fresh.length > 0;
});

/**
 * Whether the account's session may add or remove a card, a passkey or a device: a fresh sign-in,
 * and not by a password reset within the last day. Whoever holds an unlocked phone usually has its
 * mail app too, so the code of a reset doesn't tell them from the student. A session whose way in
 * nobody wrote down counts as one by password.
 */
export const mayChangeWays = Effect.fn("FreshSignIn.mayChangeWays")(function* (
  account: string,
  session: string,
) {
  const sql = yield* SqlClient.SqlClient;

  if (!(yield* isFresh(account, session))) return false;

  if (Option.isNone(yield* newPasswordUntil(account))) return true;

  const proven = yield* sql`
    select 1 from auth_session where id = ${session} and way in ('passkey', 'card')
  `;

  return proven.length > 0;
});

/**
 * Notes that "Passwort vergessen?" sets the password of the account with `email`, on a connection of
 * its own. A reset that fails after it only makes the old password wait a day.
 */
export const passwordResetting = Effect.fn("FreshSignIn.passwordResetting")(function* (
  email: string,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`update auth_user set "passwordResetAt" = now() where email = ${email.toLowerCase()}`;
});

/** Until when the account's password adds and removes no way in, after a reset. */
export const newPasswordUntil = Effect.fn("FreshSignIn.newPasswordUntil")(function* (
  account: string,
) {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql<{ readonly until: Date }>`
    select "passwordResetAt" + make_interval(hours => ${newPasswordHours}) as until
    from auth_user
    where id = ${account}
      and "passwordResetAt" > now() - make_interval(hours => ${newPasswordHours})
  `;

  return Option.map(Option.fromUndefinedOr(row), ({ until }) => DateTime.fromDateUnsafe(until));
});
