/**
 * Deletes the sessions and short-lived values (email codes, passkey challenges) past their
 * `expiresAt`, which Better Auth refuses from that moment and otherwise deletes only when a request
 * happens to read them: a session unused for 90 days would stay for good. `main.ts` runs it every
 * full hour as the `expiry` job. The privacy notice's "Speicherdauer" promises this deletion.
 */
import { School } from "@stu/core";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export * as Expiry from "./Expiry.ts";

/**
 * Deletes the rows that expired before `now`, by Better Auth's own test: a session counts while
 * `expiresAt` isn't before now, and its cleanup deletes values whose `expiresAt` is. Their
 * connections closed at expiry, so the resolver needs no word. A session's day goes on first to
 * `account_activity`, so a sign-in without a request still counts (`InactiveAccounts`).
 */
export const sweep = Effect.fn("Expiry.sweep")(function* (now: DateTime.Utc) {
  const sql = yield* SqlClient.SqlClient;
  const before = DateTime.toDateUtc(now);

  // Before the deletion and in its own statement, so a crash between them loses no day, and no lock
  // is held across both, which a deletion that takes the account's lock first could wait on.
  yield* sql`
    insert into account_activity (account_id, active_on)
    select "userId", max(("updatedAt" at time zone ${School.defaultTimeZone})::date)
    from auth_session where "expiresAt" < ${before}
    group by "userId"
    on conflict (account_id) do update set active_on = excluded.active_on
    where account_activity.active_on < excluded.active_on
  `;

  yield* sql`delete from auth_session where "expiresAt" < ${before}`;
  yield* sql`delete from auth_verification where "expiresAt" < ${before}`;
});
