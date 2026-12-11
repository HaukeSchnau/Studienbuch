/**
 * "Geräte" on the server: an account's devices are its sessions (ADR 0039). Removing one ends its
 * session as a deletion would (`Deletion.endSessions`), so the device wipes itself when it comes
 * back, and makes the account's root key due for renewal.
 */
import { Devices } from "@stu/api/Devices";
import { Ports } from "@stu/sync/server";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { Auth } from "../auth/Auth.ts";
import { FreshSignIn } from "../auth/FreshSignIn.ts";
import { DemoAccounts } from "../demo/DemoAccounts.ts";
import { KeyStore } from "../keys/KeyStore.ts";
import { AccountLock } from "./AccountLock.ts";
import { Deletion } from "./Deletion.ts";

export * as SignedInDevices from "./SignedInDevices.ts";

/** The account's sessions that haven't expired, with `current` marked. */
export const list = Effect.fn("SignedInDevices.list")(function* (account: string, current: string) {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql<{
    readonly id: string;
    readonly createdAt: Date;
    readonly updatedAt: Date;
  }>`
    select id, "createdAt", "updatedAt" from auth_session
    where "userId" = ${account} and "expiresAt" > now()
    order by "createdAt", id
  `;

  return rows.map((row) =>
    Devices.Device.make({
      id: row.id,
      signedInAt: DateTime.fromDateUnsafe(row.createdAt),
      renewedAt: DateTime.fromDateUnsafe(row.updatedAt),
      current: row.id === current,
    }),
  );
});

/**
 * Ends the session `id` of the account, which `session` asks for with a sign-in at most
 * `Keys.freshSignInMinutes` old. Answers the session that ended, which the caller tells the
 * resolver after the commit.
 */
export const remove = Effect.fn("SignedInDevices.remove")(function* (
  account: string,
  session: string,
  id: string,
) {
  const sql = yield* SqlClient.SqlClient;

  // A device leaves by signing out, which asks about its unsent changes first.
  if (id === session) return yield* Devices.NotFound.make();

  // Before the sign-in check, so a tester isn't asked to confirm for a refusal.
  if (yield* DemoAccounts.isDemo(account)) return yield* Devices.DemoAccount.make();

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      // Exclusive, so a push under way commits before the renewal is due, and none after it
      // seals under the old key.
      if (!(yield* AccountLock.hold(account, "update"))) return yield* Devices.SignedOut.make();

      if (!(yield* FreshSignIn.isFresh(account, session))) return yield* Devices.NotFresh.make();

      const ended = yield* Deletion.endSessions(account, "deviceRemoved", Option.some(id));

      if (ended.length === 0) return yield* Devices.NotFound.make();

      yield* KeyStore.removed(account);

      return ended;
    }),
  );
});

export const handlers = Devices.Rpcs.toLayer(
  Effect.gen(function* () {
    const sessions = yield* Ports.SessionResolver;
    const auth = yield* Auth.Service;

    const caller = Effect.fn("SignedInDevices.caller")(function* (headers: Headers.Headers) {
      const session = yield* sessions.resolve(headers);

      if (Option.isNone(session)) return yield* Devices.SignedOut.make();

      return session.value;
    });

    // A failing database fails the call as a defect, without a reason the device could act on.
    return Devices.Rpcs.of({
      "Devices.list": Effect.fn("SignedInDevices.listCall")(
        function* (_, { headers }) {
          const { accountId, sessionId } = yield* caller(headers);

          return yield* list(accountId, sessionId);
        },
        Effect.catchTags({ SqlError: Effect.die }),
      ),
      "Devices.remove": Effect.fn("SignedInDevices.removeCall")(
        function* ({ id }, { headers }) {
          const { accountId, sessionId } = yield* caller(headers);

          // After the commit, so the removed device's sockets close once its session is gone.
          yield* auth.ended(yield* remove(accountId, sessionId, id));
        },
        Effect.catchTags({ SqlError: Effect.die }),
      ),
    });
  }),
);
