/**
 * "Geräte" of the release before on the server: an account's devices are its sessions (ADR 0039).
 * Removing one is a removal of that session alone (`WaysIn.remove`), so the device wipes itself
 * when it comes back, and the root key is due for renewal by the next device that holds it.
 */
import { Devices } from "@stu/api/Devices";
import { CryptoSuite } from "@stu/e2ee";
import { Ports } from "@stu/sync/server";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { Auth } from "../auth/Auth.ts";
import { WaysIn } from "./WaysIn.ts";
import { Receipts } from "../keys/Receipts.ts";

export * as SignedInDevices from "./SignedInDevices.ts";

/**
 * Ends the session `id` of the account, which `session` asks for with a sign-in at most
 * `Keys.freshSignInMinutes` old. Answers the session that ended, which the caller tells the
 * resolver after the commit.
 */
export const remove = (account: string, session: string, id: string) =>
  WaysIn.remove(account, session, {
    sessions: [id],
    passkeys: [],
    card: false,
    rotation: Option.none(),
  }).pipe(
    Effect.catchTags({
      // The asking device's own session, which signs out instead.
      "Keys.Invalid": () => Effect.fail(Devices.NotFound.make()),
      "WaysIn.Gone": () => Effect.fail(Devices.NotFound.make()),
      "Keys.SignedOut": () => Effect.fail(Devices.SignedOut.make()),
      "Keys.NotFresh": () => Effect.fail(Devices.NotFresh.make()),
      // Only a removal of a passkey or the card counts the ways in or renews.
      "WaysIn.LastWayIn": Effect.die,
      "Keys.Stale": Effect.die,
    }),
    Effect.map(({ ended }) => ended),
  );

export const handlers = Devices.Rpcs.toLayer(
  Effect.gen(function* () {
    const sessions = yield* Ports.SessionResolver;
    const auth = yield* Auth.Service;

    const caller = Effect.fn("SignedInDevices.caller")(function* (headers: Headers.Headers) {
      const session = yield* sessions.resolve(headers);

      if (Option.isNone(session)) return yield* Devices.SignedOut.make();

      return session.value;
    });

    // A failing database fails the call as a defect. `routes/Busy.ts` answers one that may go again.
    return Devices.Rpcs.of({
      "Devices.list": Effect.fn("SignedInDevices.listCall")(
        function* (_, { headers }) {
          const { accountId, sessionId } = yield* caller(headers);

          return yield* WaysIn.devices(accountId, Option.some(sessionId));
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
).pipe(Layer.provide([CryptoSuite.layer, Receipts.layer]));
