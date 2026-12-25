/**
 * The `Keys` RPC group, for the signed-in account only. Every server answers it, demo accounts
 * included, whose chain the demo seed published.
 */
import { Keys } from "@stu/api/Keys";
import { CryptoSuite, Wrapper } from "@stu/e2ee";
import { Ports } from "@stu/sync/server";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { WaysIn } from "../account/WaysIn.ts";
import { Auth } from "../auth/Auth.ts";
import { KeyStore } from "./KeyStore.ts";
import { Receipts } from "./Receipts.ts";

export * as KeyCalls from "./KeyCalls.ts";

export const handlers = Keys.Rpcs.toLayer(
  Effect.gen(function* () {
    const sessions = yield* Ports.SessionResolver;
    const auth = yield* Auth.Service;
    const sql = yield* SqlClient.SqlClient;

    const caller = Effect.fn("KeyCalls.caller")(function* (headers: Headers.Headers) {
      const session = yield* sessions.resolve(headers);

      if (Option.isNone(session)) return yield* Keys.SignedOut.make();

      return session.value;
    });

    // Tells the sockets of the sessions a key step ended once it commits, even when the request
    // goes away meanwhile.
    const ending = <E, R>(step: Effect.Effect<ReadonlyArray<string>, E, R>) =>
      sql.withTransaction(Effect.flatMap(step, (ended) => sql.afterCommit(auth.ended(ended))));

    // A failing database fails the call as a defect, without a reason the device could act on.
    return Keys.Rpcs.of({
      "Keys.state": Effect.fn("KeyCalls.state")(
        function* (_, { headers }) {
          const { accountId, sessionId } = yield* caller(headers);

          return yield* KeyStore.state(accountId, Option.some(sessionId));
        },
        Effect.catchTags({ SqlError: Effect.die }),
      ),
      "Keys.init": Effect.fn("KeyCalls.init")(
        function* ({ record, wrapper }, { headers }) {
          const session = yield* caller(headers);

          // A first device unlocks with its own wrapper; passkeys and cards follow through
          // `addWrapper`, which checks the sign-in's age.
          if (wrapper.statement.kind !== Wrapper.kindByte.device) {
            return yield* Keys.Invalid.make({ reason: "statement" });
          }

          yield* KeyStore.publishFirst(
            session.accountId,
            record,
            Option.some({ wrapper, session: session.sessionId }),
          );
        },
        Effect.catchTags({ SqlError: Effect.die }),
      ),
      "Keys.addWrapper": Effect.fn("KeyCalls.addWrapper")(
        function* ({ wrapper, login }, { headers }) {
          const session = yield* caller(headers);

          yield* ending(
            KeyStore.addWrapper(
              session.accountId,
              session.sessionId,
              wrapper,
              Option.fromUndefinedOr(login),
            ),
          );
        },
        Effect.catchTags({ SqlError: Effect.die }),
      ),
      "Keys.newCard": Effect.fn("KeyCalls.newCard")(
        function* ({ wrapper, login, signsIn }, { headers }) {
          const { accountId, sessionId } = yield* caller(headers);

          return yield* KeyStore.newCard(accountId, sessionId, wrapper, login, signsIn);
        },
        Effect.catchTags({ SqlError: Effect.die }),
      ),
      "Keys.confirmCard": Effect.fn("KeyCalls.confirmCard")(
        function* ({ login }, { headers }) {
          const session = yield* caller(headers);
          yield* ending(KeyStore.confirmCard(session.accountId, session.sessionId, login));
        },
        Effect.catchTags({ SqlError: Effect.die }),
      ),
      "Keys.fetchSeals": Effect.fn("KeyCalls.fetchSeals")(
        function* ({ method }, { headers }) {
          return yield* KeyStore.fetchSeals((yield* caller(headers)).accountId, method);
        },
        Effect.catchTags({ SqlError: Effect.die }),
      ),
      "Keys.rotate": Effect.fn("KeyCalls.rotate")(
        function* ({ rotation }, { headers }) {
          const { accountId, sessionId } = yield* caller(headers);

          yield* KeyStore.rotate(accountId, sessionId, rotation);
        },
        Effect.catchTags({ SqlError: Effect.die }),
      ),
      "Keys.rotateKept": Effect.fn("KeyCalls.rotateKept")(
        function* ({ rotation }, { headers }) {
          const { accountId, sessionId } = yield* caller(headers);

          return yield* KeyStore.rotateKept(accountId, sessionId, rotation);
        },
        Effect.catchTags({ SqlError: Effect.die }),
      ),
      "Keys.resend": Effect.fn("KeyCalls.resend")(
        function* ({ operations }, { headers }) {
          const { accountId, sessionId } = yield* caller(headers);
          const { resent, ended } = yield* WaysIn.resend(accountId, sessionId, operations);

          // Each renewal committed on its own, so the sockets of what it ended close now.
          yield* auth.ended(ended);

          return resent;
        },
        Effect.catchTags({ SqlError: Effect.die }),
      ),
      "Keys.ownSeal": Effect.fn("KeyCalls.ownSeal")(
        function* (_, { headers }) {
          const { accountId, sessionId } = yield* caller(headers);

          return Option.getOrNull(yield* KeyStore.ownSeal(accountId, sessionId));
        },
        Effect.catchTags({ SqlError: Effect.die }),
      ),
    });
  }),
).pipe(Layer.provide([CryptoSuite.layer, Receipts.layer]));
