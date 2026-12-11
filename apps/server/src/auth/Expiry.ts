/**
 * The hourly `expiry` job's deletions, which the privacy notice's "Speicherdauer" promises: sign-ups
 * nobody can finish any more, as anyone with an access code can sign up anyone's address, then
 * sessions and short-lived values past `expiresAt`. Better Auth refuses those from that moment but
 * deletes them only when a request reads them, so a session unused for 90 days would stay.
 */
import { Accounts } from "@stu/api/Accounts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Deletion } from "../account/Deletion.ts";
import { DemoAccounts } from "../demo/DemoAccounts.ts";
import { Jobs } from "../infra/jobs/Jobs.ts";
import { AccessCodes } from "../school/AccessCodes.ts";

export * as Expiry from "./Expiry.ts";

/**
 * Unconfirmed accounts at `now`, or `account` if it is one, with a real address and no open
 * reservation, stored code, session or notebook, whose password is a reservation's lifetime old:
 * a confirmation sets it again just before its address counts (`Auth`'s `prove`). No demo account.
 */
const unfinishable = Effect.fn("Expiry.unfinishable")(function* (
  now: DateTime.Utc,
  account?: string,
) {
  const sql = yield* SqlClient.SqlClient;

  const settled = DateTime.toDateUtc(
    DateTime.subtractDuration(now, AccessCodes.reservationLifetime),
  );

  const rows = yield* sql<{ readonly id: string; readonly email: string }>`
    select u.id, u.email from auth_user u
    where not u."emailVerified" and ${account === undefined ? sql`true` : sql`u.id = ${account}`}
      and exists (
        select 1 from auth_account a
        where a."userId" = u.id and a."providerId" = 'credential' and a."updatedAt" <= ${settled}
      )
      and not exists (
        select 1 from access_sign_up s join access_reservation r on r.id = s.reservation_id
        where s.account_id = u.id and r.expires_at > ${DateTime.toDateUtc(now)}
      )
      and not exists (
        select 1 from auth_verification v
        where v.identifier = 'email-verification-otp-' || lower(u.email)
      )
      and not exists (select 1 from auth_session s where s."userId" = u.id)
      and not exists (select 1 from school_access x where x.account_id = u.id)
    order by u.id
  `;

  return yield* Effect.filter(rows, ({ id, email }) =>
    Accounts.isPlaceholder(email)
      ? Effect.succeed(false)
      : Effect.map(DemoAccounts.isDemo(id), (demo) => !demo),
  );
});

/** Under the deletion's lock, the account's sign-up could still be finished, so it stays. */
export class Finishable extends Schema.TaggedError<Finishable, { readonly brand: unique symbol }>()(
  "Expiry.Finishable",
  {},
) {}

/**
 * The guard of a sign-up's deletion, which runs under the account's lock: a confirmation that
 * passed its password step first keeps the account, and one that comes later finds it gone.
 */
export const unfinished = Effect.fn("Expiry.unfinished")(function* (
  account: string,
  now: DateTime.Utc,
) {
  if ((yield* unfinishable(now, account)).length === 0) return yield* Finishable.make();
});

/**
 * Deletes the sign-ups nobody can finish, then the rows that expired before `now`, by Better
 * Auth's own test: a session counts while `expiresAt` isn't before now, and its cleanup deletes
 * values whose `expiresAt` is. A session's connections closed at its expiry already, so the
 * resolver needs no word of these deletions.
 */
export const sweep = Effect.fn("Expiry.sweep")(function* (now: DateTime.Utc) {
  const sql = yield* SqlClient.SqlClient;
  const before = DateTime.toDateUtc(now);

  // Sign-ups first, so a code that expired since the last run keeps its account through this one.
  for (const { id } of yield* unfinishable(now)) {
    yield* Deletion.run(id, unfinished(id, now)).pipe(
      Effect.catchTags({ "Expiry.Finishable": () => Effect.void }),
      Effect.catchCause((cause) =>
        Effect.logWarning(
          "A sign-up nobody finished wasn't deleted, and the next run tries again",
        ).pipe(Effect.annotateLogs({ account: id, failure: Jobs.failureTag(cause) })),
      ),
    );
  }

  yield* sql`delete from auth_session where "expiresAt" < ${before}`;
  yield* sql`delete from auth_verification where "expiresAt" < ${before}`;
});
