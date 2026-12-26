/**
 * ADR 0025's fresh sign-in: adding or removing a way in, changing the address or deleting the
 * account needs a session at most `Keys.freshSignInMinutes` old, by the database's clock that
 * stamped it. For a day after a reset, the password makes none (ADR 0056).
 */
import { Keys } from "@stu/api/Keys";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

export * as FreshSignIn from "./FreshSignIn.ts";

/** How long a password from "Passwort vergessen?" makes no fresh sign-in. */
export const newPasswordHours = 24;

/**
 * Whether the account's session is a fresh sign-in, and not one by a password that a reset set
 * within the last day. Whoever holds an unlocked phone usually has its mail app too, so the code of
 * a reset doesn't tell them from the student. A session whose way in nobody wrote down counts as
 * one by password.
 */
export const isFresh = Effect.fn("FreshSignIn.isFresh")(function* (
  account: string,
  session: string,
) {
  const sql = yield* SqlClient.SqlClient;

  const [recent] = yield* sql`
    select 1 from auth_session
    where id = ${session} and "userId" = ${account}
      and "createdAt" > now() - make_interval(mins => ${Keys.freshSignInMinutes})
  `;

  return recent !== undefined && Option.isNone(yield* unprovenUntil(account, session));
});

/** Until when `session` may be anybody's who read the reset's mail: never one by passkey or card. */
export const unprovenUntil = Effect.fn("FreshSignIn.unprovenUntil")(function* (
  account: string,
  session: string,
) {
  const sql = yield* SqlClient.SqlClient;

  const [byKey] = yield* sql`
    select 1 from auth_session
    where id = ${session} and "userId" = ${account} and way in ('passkey', 'card')
  `;

  return byKey === undefined ? yield* newPasswordUntil(account) : Option.none<DateTime.Utc>();
});

/** Until when the account's password makes no fresh sign-in, after a reset. */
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
