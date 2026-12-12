/**
 * What an operator does from the console to contain an account in an incident (AVV § 7(2), GDPR
 * Art. 32): end its sessions, or lock it. Both make its key renewal due, which the student's device
 * makes, so the console never picks a way in for the student (ADR 0047).
 */
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { Lockouts } from "../auth/Lockouts.ts";
import { Sessions } from "../auth/Sessions.ts";
import { KeyStore } from "../keys/KeyStore.ts";
import { AccountLock } from "./AccountLock.ts";

export * as Containment from "./Containment.ts";

/**
 * Ends the account's sessions and makes its key renewal due, under the account's lock, so a push
 * or a renewal under way finishes first. That renewal drops the passkey links of sessions that
 * ended. It makes it due with no session left too; `due` says whether one is (`KeyStore.removed`).
 */
export const endSessions = Effect.fn("Containment.endSessions")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* AccountLock.hold(account, "update");
      const ended = yield* Sessions.end(Sessions.Scope.Account({ account }));
      yield* KeyStore.removed(account, ended.hashes, true);

      return { ...ended, due: yield* KeyStore.renewalDue(account) };
    }),
  );
});

/**
 * Locks the account, or keeps its earlier lock, then ends its sessions. The lock commits first, so
 * a session a sign-in makes meanwhile either finds it (`Lockouts.isLockedOn`) or ends here: never
 * call it inside a transaction. Running it again finishes what an interrupted run left.
 */
export const lock = Effect.fn("Containment.lock")(function* (
  account: string,
  reason: typeof Lockouts.Reason.Type,
) {
  yield* Lockouts.add(account, reason);

  return yield* endSessions(account);
});
