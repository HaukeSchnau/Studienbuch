import { Demo } from "@stu/api/Demo";
import { Keys } from "@stu/api/Keys";
import type { AccountKey } from "@stu/e2ee";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as RpcClient from "effect/rpc/RpcClient";
import * as Schema from "effect/Schema";

import { ServerCall } from "../../infra/api/ServerCall.ts";

// The `Keys` RPC group and `Demo.rootKey` as the signed-in account. Every call needs the server, so
// each can fail with `Unreachable`. `layer` calls it over the RPC protocol; tests answer from memory.

export * as KeyServer from "./KeyServer.ts";

/** The call got no answer, and `why`: the device is offline, or the server is busy or failed. */
export class Unreachable extends Schema.TaggedError<
  Unreachable,
  { readonly brand: unique symbol }
>()("KeyServer.Unreachable", {
  why: ServerCall.Why.pipe(Schema.withConstructorDefault(Effect.succeed("offline" as const))),
}) {}

export class Service extends Context.Service<
  Service,
  {
    readonly state: Effect.Effect<Keys.State, Unreachable | Keys.SignedOut>;
    readonly init: (
      record: AccountKey.Record,
      wrapper: Keys.Sealed,
    ) => Effect.Effect<
      void,
      Unreachable | Keys.SignedOut | Keys.ChainExists | Keys.KeysLost | Keys.Invalid
    >;
    /** `login` goes with a card's wrapper (`NotebookKeys.cardLogin`). */
    readonly addWrapper: (
      wrapper: Keys.Sealed,
      login: Option.Option<Redacted.Redacted>,
    ) => Effect.Effect<
      void,
      Unreachable | Keys.SignedOut | Keys.Invalid | Keys.Stale | Keys.NotFresh
    >;
    /**
     * "Notfallkarte erstellen": the card counts from `confirmCard` on, and `staged` says that the
     * student types it back first (`Keys.newCard`). `signsIn` asks for that where the account's card
     * doesn't sign in yet, and only `staged` says that the server took it so.
     */
    readonly newCard: (
      wrapper: Keys.Sealed,
      login: Redacted.Redacted,
      signsIn: boolean,
    ) => Effect.Effect<
      "added" | "staged",
      Unreachable | Keys.SignedOut | Keys.Invalid | Keys.Stale | Keys.NotFresh
    >;
    /** The student has the new card with this `login` (`Keys.confirmCard`). */
    readonly confirmCard: (
      login: Redacted.Redacted,
    ) => Effect.Effect<
      void,
      Unreachable | Keys.SignedOut | Keys.Invalid | Keys.Stale | Keys.NotFresh
    >;
    readonly fetchSeals: (
      method: Keys.Method,
    ) => Effect.Effect<Keys.Seals, Unreachable | Keys.SignedOut | Keys.TooManyAttempts>;
    /** An automatic renewal, answered as the server keeps it (`Keys.rotateKept`). */
    readonly rotate: (
      rotation: Keys.Rotation,
    ) => Effect.Effect<
      Keys.Kept,
      Unreachable | Keys.SignedOut | Keys.Invalid | Keys.Stale | Keys.NotFresh
    >;
    /** Sends renewals again that a restore of the server took back, oldest first (`Keys.resend`). */
    readonly resend: (
      renewals: ReadonlyArray<Keys.Kept>,
    ) => Effect.Effect<Keys.Resent, Unreachable | Keys.SignedOut>;
    /** The root key the server derives for a demo account (ADR 0027). None for any other account. */
    readonly demoRootKey: Effect.Effect<
      Option.Option<Redacted.Redacted<Uint8Array>>,
      Unreachable | Keys.SignedOut
    >;
  }
>()("@stu/app/features/keys/KeyServer/Service") {}

/**
 * Every key call may go again: a repeat finds the same record, wrapper, card or renewal under the
 * same id and changes nothing (`KeyStore`), and a fetch the server gave up on isn't counted.
 * `resend` commits renewal by renewal, and one that went through before answers `applied`.
 */
const answered = ServerCall.patiently((why) => Unreachable.make({ why }));

/** `Service` over the RPC protocol, which carries the session's token. */
export const layer = Layer.effect(Service)(
  Effect.gen(function* () {
    const client = yield* RpcClient.make(Keys.Rpcs.merge(Demo.Rpcs));

    return Service.of({
      state: client["Keys.state"]().pipe(answered),
      init: (record, wrapper) => client["Keys.init"]({ record, wrapper }).pipe(answered),
      addWrapper: (wrapper, login) =>
        client["Keys.addWrapper"]({
          wrapper,
          login: Option.getOrUndefined(Option.map(login, Redacted.value)),
        }).pipe(answered),
      newCard: (wrapper, login, signsIn) =>
        client["Keys.newCard"]({
          wrapper,
          login: Redacted.value(login),
          confirms: true,
          signsIn,
        }).pipe(answered),
      confirmCard: (login) =>
        client["Keys.confirmCard"]({ login: Redacted.value(login) }).pipe(answered),
      fetchSeals: (method) => client["Keys.fetchSeals"]({ method }).pipe(answered),
      rotate: (rotation) => client["Keys.rotateKept"]({ rotation }).pipe(answered),
      resend: (operations) => client["Keys.resend"]({ operations }).pipe(answered),
      demoRootKey: client["Demo.rootKey"]().pipe(
        Effect.map(({ rootKey }) => Option.some(Redacted.make(rootKey))),
        Effect.catchTags({
          "Demo.NotDemo": () => Effect.succeedNone,
          "Demo.SignedOut": () => Effect.fail(Keys.SignedOut.make()),
        }),
        answered,
      ),
    });
  }),
);
