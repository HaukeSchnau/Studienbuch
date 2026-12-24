/**
 * What an operator does from the console to contain an account in an incident (AVV Anlage 1 Nr. 11,
 * GDPR Art. 32): remove a lost device the student names, end its sessions, or lock it. Each makes
 * its key renewal due, which the student's device makes, so the console never picks a way in for
 * the student (ADR 0047).
 */
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { Lockouts } from "../auth/Lockouts.ts";
import { Sessions } from "../auth/Sessions.ts";
import { KeyStore } from "../keys/KeyStore.ts";
import { AccountLock } from "./AccountLock.ts";
import { WaysIn } from "./WaysIn.ts";

export * as Containment from "./Containment.ts";

/**
 * Removes the account's devices the student named, so each wipes itself at its next connection,
 * and makes the key renewal due without them (`WaysIn.removeDevices`). The console runs in a
 * process of its own, so the ended ids reach the serving one by `NOTIFY` after the commit.
 */
export const removeDevices = Effect.fn("Containment.removeDevices")(function* (
  account: string,
  sessions: ReadonlyArray<string>,
) {
  const ended = yield* WaysIn.removeDevices(account, sessions);
  yield* Sessions.notify(ended);

  return { ended, due: yield* KeyStore.renewalDue(account) };
});

/**
 * Ends the account's sessions and makes its key renewal due, under the account's lock, so a push
 * or a renewal under way finishes first. That renewal drops the passkey links of sessions that
 * ended. It makes it due with no session left too; `due` says whether one is (`KeyStore.removed`).
 * Each token's hash stays with the account 90 days, so a deletion in that time wipes its device.
 */
export const endSessions = Effect.fn("Containment.endSessions")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* AccountLock.hold(account, "update");
      const ended = yield* Sessions.end(Sessions.Scope.Account({ account }));
      yield* KeyStore.removed(account, ended.hashes, true);

      yield* sql`
        insert into ended_session (token_hash, account_id)
        select unnest(${ended.hashes}::text[]), ${account}
        on conflict do nothing
      `;

      return { ...ended, due: yield* KeyStore.renewalDue(account) };
    }),
  );
});

/**
 * Locks the account, or keeps its earlier lock and makes it refuse every way in again, then ends
 * its sessions. The lock commits first, so a session a sign-in makes meanwhile either finds it
 * (`Lockouts.admitsOn`) or ends here: never call it inside a transaction. Running it again finishes
 * what an interrupted run left.
 */
export const lock = Effect.fn("Containment.lock")(function* (
  account: string,
  reason: typeof Lockouts.Reason.Type,
) {
  yield* Lockouts.add(account, reason);

  return yield* endSessions(account);
});
