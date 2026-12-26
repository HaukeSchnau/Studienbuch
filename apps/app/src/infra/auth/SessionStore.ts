import { Ports } from "@stu/sync/client";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { DeviceSessions } from "../keychain/DeviceSessions.ts";
import type { Keychain } from "../keychain/Keychain.ts";
import { AuthApi } from "./AuthApi.ts";

// Which account this device is signed in as. The token sits in `DeviceSessions`, so the app knows
// at start which database to open without asking the network. A device holds one account at a
// time: `Account.keep` refuses a second. A public computer's session stays in this run's memory.

export * as SessionStore from "./SessionStore.ts";

/** The device's one attempt (`Account.attempt`). */
export interface Attempt {
  /** Whether a sign-in, sign-up or sign-out that may change the account runs. */
  readonly running: boolean;
  /** Grows at each sign-out, which supersedes an attempt that began before it (`Account.keep`). */
  readonly generation: number;
}

/**
 * The signed-in account. `token` is `None` once the server ended the session: the account and its
 * data stay on the device until it signs in again or signs out.
 */
export interface Signed {
  readonly accountId: string;
  readonly token: Option.Option<Redacted.Redacted>;
  /**
   * Signed in as a persona: with a password at a demo account's address (`Demo.isDemoSignIn`), or
   * with "Anmelden als" (`Account.signInAsPersona`).
   */
  readonly demo: boolean;
  /** `Device.PublicComputer` for the account, fixed while the device holds it. */
  readonly publicComputer: boolean;
  /**
   * The server deleted the account because Studienbuch ended at its school, and its entries wait
   * here until the student has saved them (`holdAtSchoolEnd`). It has no `token` then.
   */
  readonly schoolEnded: boolean;
}

export class Service extends Context.Service<
  Service,
  {
    readonly current: Effect.Effect<Option.Option<Signed>>;
    /** The account now, then each change. */
    readonly changes: Stream.Stream<Option.Option<Signed>>;
    /**
     * Keeps a new session, in memory only when `publicComputer`. An account the device holds
     * already stays where it is.
     */
    readonly signedIn: (
      session: DeviceSessions.Session,
      publicComputer: boolean,
    ) => Effect.Effect<void, Keychain.Unavailable>;
    /**
     * The server ended the session of `token`. The device stops using it until the account signs
     * in again; a newer token from a sign-in since stays. The stored token stays, so after a
     * restart the server says so once more.
     */
    readonly ended: (token: Redacted.Redacted) => Effect.Effect<void>;
    /**
     * Holds the account at its school's end, also after a restart, until `forget`: without a
     * session, and for the one screen that saves its entries. Nothing if the device holds another
     * account or none. When the keychain refuses, this run holds it already, and a second call
     * keeps it for the next start.
     */
    readonly holdAtSchoolEnd: (accountId: string) => Effect.Effect<void, Keychain.Unavailable>;
    /** Forgets the account, at sign-out, and answers its token for the server to end. */
    readonly forget: Effect.Effect<Option.Option<Redacted.Redacted>, Keychain.Unavailable>;
    /**
     * The device's one attempt. It sits here, in the device's layers, so the sign-in screens and
     * an account's own steps share it.
     */
    readonly attempt: SubscriptionRef.SubscriptionRef<Attempt>;
  }
>()("@stu/app/infra/auth/SessionStore/Service") {}

/**
 * Whether `accountId` keeps its session and secrets in memory only: as the device holds it
 * already, else as `chosen` for an account it doesn't hold yet.
 */
export const publicComputerFor = (
  held: Option.Option<Signed>,
  accountId: string,
  chosen: boolean,
) =>
  Option.match(
    Option.filter(held, (signed) => signed.accountId === accountId),
    { onNone: () => chosen, onSome: (signed) => signed.publicComputer },
  );

export const layer = Layer.effect(Service)(
  Effect.gen(function* () {
    const sessions = yield* DeviceSessions.Service;

    const stored = Option.map(
      Option.fromIterable(yield* sessions.all),
      ({ accountId, token, demo, schoolEnded }): Signed => ({
        accountId,
        token: schoolEnded ? Option.none() : Option.some(token),
        demo,
        publicComputer: false,
        schoolEnded,
      }),
    );

    const ref = yield* SubscriptionRef.make(stored);
    const attempt = yield* SubscriptionRef.make<Attempt>({ running: false, generation: 0 });

    return {
      attempt,
      current: SubscriptionRef.get(ref),
      changes: SubscriptionRef.changes(ref),
      signedIn: Effect.fn("SessionStore.signedIn")(function* (
        { accountId, token, demo }: DeviceSessions.Session,
        chosen: boolean,
      ) {
        const publicComputer = publicComputerFor(
          yield* SubscriptionRef.get(ref),
          accountId,
          chosen,
        );

        if (!publicComputer) yield* sessions.set({ accountId, token, demo });

        yield* SubscriptionRef.set(
          ref,
          Option.some({
            accountId,
            token: Option.some(token),
            demo,
            publicComputer,
            schoolEnded: false,
          }),
        );
      }),
      ended: (gone) =>
        SubscriptionRef.update(
          ref,
          Option.map((signed) =>
            sameToken(signed.token, Option.some(gone))
              ? { ...signed, token: Option.none() }
              : signed,
          ),
        ),
      holdAtSchoolEnd: Effect.fn("SessionStore.holdAtSchoolEnd")(function* (accountId: string) {
        const current = yield* SubscriptionRef.get(ref);

        if (!Option.exists(current, (signed) => signed.accountId === accountId)) return;

        yield* SubscriptionRef.set(
          ref,
          Option.map(current, (signed) => ({
            ...signed,
            token: Option.none(),
            schoolEnded: true,
          })),
        );
        yield* sessions.holdAtSchoolEnd(accountId);
      }),
      forget: Effect.flatMap(SubscriptionRef.get(ref), (current) =>
        Option.match(current, {
          onNone: () => Effect.succeed(Option.none<Redacted.Redacted>()),
          onSome: ({ accountId, publicComputer, token }) =>
            (publicComputer ? Effect.void : sessions.remove(accountId)).pipe(
              Effect.andThen(SubscriptionRef.set(ref, Option.none())),
              Effect.as(token),
            ),
        }),
      ),
    };
  }),
);

const tokenOf =
  (accountId: string) =>
  (current: Option.Option<Signed>): Option.Option<Redacted.Redacted> =>
    current.pipe(
      Option.filter((signed) => signed.accountId === accountId),
      Option.flatMap((signed) => signed.token),
    );

/** Whether two sessions of this device are one and the same, by their tokens. */
export const sameToken = (
  a: Option.Option<Redacted.Redacted>,
  b: Option.Option<Redacted.Redacted>,
) => Equal.equals(Option.map(a, Redacted.value), Option.map(b, Redacted.value));

/**
 * The engine's `Session` for one account. On every return to the foreground the device asks the
 * server for its session, which renews it (D27) and notices one that ended while the app was away.
 */
export const session = (accountId: string) =>
  Layer.effect(Ports.Session)(
    Effect.gen(function* () {
      const store = yield* Service;
      const api = yield* AuthApi.Service;
      const lifecycle = yield* Ports.Lifecycle;
      const token = Effect.map(store.current, tokenOf(accountId));

      yield* lifecycle.changes.pipe(
        Stream.filter((state) => state.foreground && state.online),
        Stream.runForEach(() =>
          Effect.flatMap(token, (current) =>
            Option.match(current, {
              onNone: () => Effect.void,
              onSome: (bearer) =>
                api.session(bearer).pipe(
                  Effect.flatMap(
                    Option.match({ onNone: () => store.ended(bearer), onSome: () => Effect.void }),
                  ),
                  // Offline or a server hiccup proves nothing about the session.
                  Effect.catchTags({
                    "AuthApi.Unreachable": () => Effect.void,
                    "AuthApi.ServerFailed": () => Effect.void,
                    "AuthApi.Refused": () => Effect.void,
                  }),
                ),
            }),
          ),
        ),
        Effect.forkScoped,
      );

      return {
        accountId,
        token,
        changes: store.changes.pipe(Stream.map(tokenOf(accountId)), Stream.changesWith(sameToken)),
        ended: store.ended,
      };
    }),
  );
