import { useAtomMount, useAtomSet, useAtomValue } from "@effect/atom-react";
import type { Access } from "@stu/api/Access";
import { AccountDeletion } from "@stu/api/AccountDeletion";
import type { Demo } from "@stu/api/Demo";
import { CryptoSuite } from "@stu/e2ee";
import { SyncClient, SyncQuery } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as RpcClient from "effect/rpc/RpcClient";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { useEffect } from "react";

import { ApiProtocol } from "../../infra/api/ApiProtocol.ts";
import { AuthApi } from "../../infra/auth/AuthApi.ts";
import { SessionStore } from "../../infra/auth/SessionStore.ts";
import { layer as signUpStore } from "../../infra/auth/sign-up-store.ts";
import { download } from "../../infra/device/download.ts";
import { publicComputer } from "../../infra/device/public-computer.ts";
import { Passkeys } from "../../infra/passkeys/Passkeys.ts";
import { layer as authenticator } from "../../infra/passkeys/platform.ts";
import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { Layers } from "../../infra/runtime/Layers.ts";
import { NotebookSchool } from "../device-status/NotebookSchool.ts";
import { NotebookKeys } from "../keys/NotebookKeys.ts";
import { Offered } from "../keys/Offered.ts";
import { Account } from "./Account.ts";
import { Deletion } from "./Deletion.ts";
import { DeletionServer } from "./DeletionServer.ts";
import { PasskeyCheck } from "./PasskeyCheck.ts";

// The account flows as atoms for the screens, on this device's layers. Each sign-in hands over the
// tab's "Öffentlicher Computer" choice (`publicComputer`).

export * as AccountState from "./AccountState.ts";

const bearer = (token: Redacted.Redacted) => ({
  headers: { authorization: `Bearer ${Redacted.value(token)}` },
});

const unreachable = Effect.fail(DeletionServer.Unreachable.make());

/** `DeletionServer` over HTTP to `Ports.Server`, with the token each call names. */
const deletionServer = Layer.effect(DeletionServer.Service)(
  Effect.gen(function* () {
    const client = yield* RpcClient.make(AccountDeletion.Rpcs);

    return DeletionServer.Service.of({
      delete: (token) =>
        client["AccountDeletion.delete"](undefined, bearer(token)).pipe(
          Effect.catchTags({ RpcClientError: () => unreachable }),
        ),
      endedBy: (token) =>
        client["AccountDeletion.endedBy"](undefined, bearer(token)).pipe(
          Effect.map(Option.fromNullishOr),
          Effect.catchTags({
            RpcClientError: () => unreachable,
            "AccountDeletion.Unavailable": () => unreachable,
          }),
        ),
    });
  }),
).pipe(Layer.provide(ApiProtocol.authenticated(Effect.succeedNone)));

const runtime = Atom.runtime(
  Layer.mergeAll(
    authenticator,
    deletionServer,
    CryptoSuite.layer,
    Account.confirmations.pipe(Layer.provideMerge(signUpStore)),
  ).pipe(Layer.provideMerge(AccountEngine.device)),
).pipe(Atom.keepAlive);

/** The account this device is signed in as, then every change. */
export const current = runtime
  .atom(Stream.unwrap(Effect.map(SessionStore.Service, (store) => store.changes)))
  .pipe(Atom.keepAlive);

/** The account the device holds: the same through a new token and through the session's end. */
const holder = Atom.make((get) =>
  get(current).pipe(
    AsyncResult.value,
    Option.flatten,
    Option.map((signed) => signed.accountId),
  ),
).pipe(Atom.withEquality(Equal.equals));

/**
 * Memory of the device's account that outlives its screens and not the account: `initial` again
 * once another account or none holds the device, so sign-out leaves nothing of a student. It
 * isn't lazy, so a value nobody reads goes at that moment too.
 */
export const memory = <A>(initial: A) => {
  const self: Atom.Writable<A, A> = Atom.writable(
    (get) => {
      get(holder);

      return initial;
    },
    (context, value: A) => {
      // A write before any read reads first, so the value follows the account from the start.
      context.get(self);
      context.setSelf(value);
    },
  ).pipe(Atom.setLazy(false), Atom.keepAlive);

  return self;
};

/** `Account.keepsNothing` for this device. Storage outside an account follows it too. */
export const keepsNothing = Atom.make((get) =>
  Account.keepsNothing(get(current), get(publicComputer)),
);

/** What the gates show: see `Account.access`. A build without a server renders, never throws. */
export const useAccess = () => Account.access(useAtomValue(current));

/**
 * The commands of `accountId` that the server hasn't settled, for "Abmelden". Reading it starts the
 * engine. When the engine can't start, nothing else can open the account's database either, so
 * they stay unknown.
 */
export const unsent = Atom.family((accountId: string) =>
  Atom.map(
    SyncQuery.family(Atom.runtime(AccountEngine.app(accountId)), SyncClient.outbox)(),
    AsyncResult.map(AccountEngine.unsentOf),
  ),
);

/** The confirmed session waiting for its passkey offer, then every change. */
const confirmed = runtime
  .atom(
    Stream.unwrap(
      Effect.map(Account.Confirmations, ({ current }) => SubscriptionRef.changes(current)),
    ),
  )
  .pipe(Atom.keepAlive);

/** The confirmed session waiting for its passkey offer, if there is one. */
export const useConfirmed = () =>
  AsyncResult.getOrElse(useAtomValue(confirmed), () => Option.none());

/** The sign-up waiting for its code (`Account.SigningUp`), then every change. */
export const signingUp = runtime
  .atom(
    Stream.unwrap(
      Effect.map(Account.Confirmations, ({ signingUp }) => SubscriptionRef.changes(signingUp)),
    ),
  )
  .pipe(Atom.keepAlive);

const attempting = runtime
  .atom(
    Stream.unwrap(
      Effect.map(SessionStore.Service, ({ attempt }) =>
        SubscriptionRef.changes(attempt).pipe(
          Stream.map((now) => now.running),
          Stream.changes,
        ),
      ),
    ),
  )
  .pipe(Atom.keepAlive);

/**
 * Whether a sign-in, sign-up or sign-out runs on this device (`Account.attempt`): the screens then
 * start none, and the "Öffentlicher Computer" choice stays as that attempt read it.
 */
export const useAttempting = () => AsyncResult.getOrElse(useAtomValue(attempting), () => false);

/**
 * Whether the sign-in of `result` runs as the device's attempt. One a sign-out took over from may
 * wait for its server a while yet, but its screen offers a new sign-in at once.
 */
export const useSigningIn = (result: AsyncResult.AsyncResult<unknown, unknown>) => {
  const attempting = useAttempting();

  return result.waiting && attempting;
};

/**
 * The tab's choice when a sign-in starts. Read without a dependency: a change must not run the
 * sign-in again.
 */
const chosen = (get: Atom.FnContext) => get.registry.get(publicComputer);

// Each sign-in runs as the device's one attempt (`Account.attempt`). A second call of its atom
// must meet that refusal rather than interrupt the first, so these atoms run `concurrent`. A run
// then outlives its atom's context, so what it hands on goes through the registry (`handOver`).
const oneAttempt = { concurrent: true };

const handOver = <W>(get: Atom.FnContext, atom: Atom.Writable<unknown, W>, value: W) =>
  Effect.sync(() => get.registry.set(atom, value));

export const signIn = runtime.fn<{ readonly email: string; readonly password: string }>()(
  ({ email, password }, get) => Account.attempt(Account.signIn(email, password, chosen(get))),
  oneAttempt,
);

/** "Anmelden als Lena" (`Account.signInAsPersona`), one run per persona. */
export const signInAs = Atom.family((persona: Demo.Persona) =>
  runtime.fn<void>()(
    (_, get) => Account.attempt(Account.signInAsPersona(persona, chosen(get))),
    oneAttempt,
  ),
);

/** `reservation` as `Access.redeem` answered on the code screen. */
export const signUp = runtime.fn<{
  readonly email: string;
  readonly password: string;
  readonly reservation: Access.Reservation;
}>()(({ email, password, reservation }) => Account.signUp(email, password, reservation));

export const sendCode = runtime.fn<string>()((email) => Account.sendCode(email));

export const requestPasswordReset = runtime.fn<string>()((email) =>
  Account.requestPasswordReset(email),
);

/** Sets the new password with the mailed code and signs the device in with it. */
export const resetPassword = runtime.fn<{
  readonly email: string;
  readonly code: string;
  readonly password: string;
}>()(
  ({ email, code, password }, get) =>
    Account.attempt(Account.resetPassword(email, code, password, chosen(get))),
  oneAttempt,
);

/** Signs in with the new password after a reset whose answer never came. */
export const signInAfterReset = runtime.fn<{
  readonly email: string;
  readonly password: string;
}>()(
  ({ email, password }, get) =>
    Account.attempt(Account.signInAfterReset(email, password, chosen(get))),
  oneAttempt,
);

/** `password` only when the screen asked for it again, after a restart. */
export const confirmEmail = runtime.fn<{
  readonly email: string;
  readonly code: string;
  readonly password?: string;
}>()(({ email, code, password }) =>
  Account.confirmEmail(email, code, Option.fromNullishOr(password)),
);

/** Signs in after a confirmation whose answer never came, as `confirmEmail` takes its password. */
export const confirmBySignIn = runtime.fn<{
  readonly email: string;
  readonly password?: string;
}>()(({ email, password }) => Account.confirmBySignIn(email, Option.fromNullishOr(password)));

// `cancelSignUp`, `finish`, `leave`, `signOut` and `deleteAccount` run while their screen goes away.
// They stay alive so the sign-up's entry goes, the sign-in completes, an unfinished session is kept
// or ends, and the device is wiped and the session revoked.

export const cancelSignUp = runtime
  .fn<void>()(() => Account.cancelSignUp)
  .pipe(Atom.keepAlive);

/** Signs the device in with the session that confirmed `email`, with a new passkey first. */
export const finish = runtime
  .fn<{ readonly email: string; readonly withPasskey: boolean }>()(
    ({ email, withPasskey }, get) =>
      // The PRF output goes to `OfferedPrf` only: this atom stays alive and keeps what it returns.
      Effect.flatMap(Account.attempt(Account.finish(email, withPasskey, chosen(get))), (used) =>
        handOver(get, Offered.prf, used),
      ),
    oneAttempt,
  )
  .pipe(Atom.keepAlive);

const leave = runtime
  .fn<string>()((email, get) => Account.leave(email, chosen(get)))
  .pipe(Atom.keepAlive);

/**
 * Settles the unfinished session of `email` when its screen goes, by back or by a new route: kept
 * as with "Später", or ended on a public computer (`Account.leave`).
 */
export function useLaterOnLeave(email: string) {
  const settle = useAtomSet(leave);

  useEffect(() => () => settle(email), [settle, email]);
}

/** Signs in with a passkey, and leaves its PRF output for the notebook's unlock. */
export const signInWithPasskey = runtime.fn<void>()(
  (_, get) =>
    Effect.tap(Account.attempt(Account.signInWithPasskey(chosen(get))), (used) =>
      handOver(get, Offered.prf, Option.some(used)),
    ),
  oneAttempt,
);

// The sign-ups without an address and the card's sign-in hand their secrets to `Offered` only:
// these atoms stay alive while their screen goes, and keep what they return.

const offerCard = (get: Atom.FnContext): Account.Offer => ({
  give: (card) => handOver(get, Offered.card, Option.some(card)),
  withdraw: (card) => Effect.sync(() => get.registry.update(Offered.card, Offered.withdraw(card))),
});

/** An account without an address, made with its Notfallkarte (`Account.signUpWithCard`). */
export const signUpWithCard = runtime
  .fn<Access.Reservation>()(
    (reservation, get) =>
      Account.attempt(Account.signUpWithCard(reservation, chosen(get), offerCard(get))),
    oneAttempt,
  )
  .pipe(Atom.keepAlive);

/** An account without an address, made with a passkey (`Account.signUpWithPasskey`). */
export const signUpWithPasskey = runtime
  .fn<Access.Reservation>()(
    (reservation, get) =>
      Effect.flatMap(
        Account.attempt(Account.signUpWithPasskey(reservation, offerCard(get))),
        (used) => handOver(get, Offered.prf, Option.some(used)),
      ),
    oneAttempt,
  )
  .pipe(Atom.keepAlive);

const unansweredPasskey = runtime
  .atom(
    Stream.unwrap(
      Effect.map(Account.Confirmations, ({ unansweredPasskey }) =>
        SubscriptionRef.changes(unansweredPasskey),
      ),
    ),
  )
  .pipe(Atom.keepAlive);

/**
 * The passkey sign-up whose answer never came, if one did, so the next one signs in with its passkey
 * first (`Account.Confirmations`).
 */
export const useUnansweredPasskey = () =>
  AsyncResult.getOrElse(useAtomValue(unansweredPasskey), () =>
    Option.none<Account.UnansweredPasskey>(),
  );

/** "Mit Notfallkarte anmelden": the card signs in, then opens the notebook. */
export const signInWithCard = runtime
  .fn<string>()(
    (typed, get) =>
      Account.signInWithCard(typed, chosen(get), offerCard(get)).pipe(
        Account.attempt,
        Effect.asVoid,
      ),
    oneAttempt,
  )
  .pipe(Atom.keepAlive);

/** Whether this device can keep a passkey of its own, which decides how a sign-up starts. */
export const passkeysHere = runtime.atom(
  Effect.flatMap(Passkeys.Authenticator, (passkeys) => passkeys.available),
);

/**
 * Whether this tab signed an account out, so the gates lead to "Anmelden" rather than to the code.
 * Memory only: the sign-out forgot everything else about the account, and a reload starts afresh.
 */
export const signedOut = Atom.make(false).pipe(Atom.keepAlive);

const failed = Effect.fail(Account.Problem.make({ reason: "sign-out-failed" }));

/**
 * Signs the device out (`Account.signOut`). `unsent` is what the question before showed
 * (`unsent`), `None` when it couldn't tell. A newer change refuses with `AccountEngine.MoreUnsent`,
 * and the question asks again; any other failure is "sign-out-failed", which the student retries.
 * It takes over from an attempt under way, which then keeps no session.
 */
export const signOut = runtime
  .fn<Option.Option<AccountEngine.Unsent>>()((unsent, get) =>
    Account.signOut(({ accountId, publicComputer }, forgetSession) => {
      // Before the session goes, which is when the gates move on.
      const signedOutHere = Effect.andThen(
        Effect.sync(() => {
          get.set(signedOut, true);
          get.set(wiped, Option.none());
          get.set(Offered.prf, Option.none());
          get.set(Offered.card, Option.none());
        }),
        forgetSession,
      );

      return AccountEngine.forget(
        accountId,
        unsent,
        // A public computer's account kept everything in its engine, which `forget` stopped.
        Effect.gen(function* () {
          if (publicComputer) return yield* signedOutHere;

          yield* Layers.endSignOut(accountId, signedOutHere);
        }),
      );
    }).pipe(
      Effect.catchTags({
        // Only "Weiter" deletes it (`leaveSchool`), and its screen shows by now.
        "AccountEngine.LastCopy": () => failed,
        "Forgetting.Unfinished": () => failed,
        "Keychain.Unavailable": () => failed,
        SqlError: () => failed,
      }),
    ),
  )
  .pipe(Atom.keepAlive);

/**
 * Why this device last wiped the account it held, so the start says why everything is gone:
 * another device removed it ("Gerät entfernen"), the account was deleted, or it was deleted because
 * Studienbuch ended at the school.
 */
export type Wipe = AccountDeletion.Ending | "schoolEnded";

/** The device's last `Wipe`. Memory only, like `signedOut`: the next sign-out or a reload clears it. */
export const wiped = Atom.make(Option.none<Wipe>()).pipe(Atom.keepAlive);

/**
 * What this tab forgets of an account that was deleted, or that removed this device, before its
 * session goes. The gates then lead to the start, not to "Anmelden", also when another account
 * signed out here before.
 */
const leftDeleted = (why: Wipe) =>
  Effect.flatMap(AtomRegistry.AtomRegistry, (registry) =>
    Effect.sync(() => {
      registry.set(signedOut, false);
      registry.set(wiped, Option.some(why));
      registry.set(Offered.prf, Option.none());
      registry.set(Offered.card, Option.none());
    }),
  );

/** Reads `effect` on the account's own rows and keys. */
const onEngine = <A, E>(accountId: string, effect: Effect.Effect<A, E, AccountEngine.Running>) =>
  Effect.flatMap(AccountEngine.Engines, (engines) => engines.context(accountId)).pipe(
    Effect.flatMap((engine) => Effect.provide(effect, engine)),
  );

/**
 * Why the server ended `accountId`, read before the device wipes it: a deleted account whose
 * school's end has come went with the school (`NotebookSchool.ended`). The server says only
 * `accountDeleted`, as an app one release back must understand it.
 */
const wipeOf = (accountId: string, why: AccountDeletion.Ending) =>
  why === "deviceRemoved"
    ? Effect.succeed<Wipe>(why)
    : Effect.map(onEngine(accountId, NotebookSchool.ended), (ended): Wipe =>
        ended ? "schoolEnded" : why,
      );

/**
 * The session a removed device signed in with while it asked why its old one ended, read in the
 * account's turn. The server would list it for 90 days after the device forgot it, so it ends after
 * the device left.
 */
const liveToken = Effect.fn("AccountState.liveToken")(function* (
  accountId: string,
  live: Ref.Ref<Option.Option<Redacted.Redacted>>,
) {
  const store = yield* SessionStore.Service;

  yield* Ref.set(
    live,
    Option.flatMap(
      Option.filter(yield* store.current, (signed) => signed.accountId === accountId),
      (signed) => signed.token,
    ),
  );
});

/**
 * Wipes the account by its id, without asking about unsent changes the server won't take
 * (`AccountEngine.forgetIfHeld`), and forgets it in this tab. A failure before the point of no
 * return is `Deletion.Unchanged` and can run again; one after it is "forget-failed" and finishes at
 * the next start.
 */
const wipeNow = Effect.fn("AccountState.wipeNow")(function* (accountId: string, wipe: Wipe) {
  const live = yield* Ref.make(Option.none<Redacted.Redacted>());

  yield* AccountEngine.forgetIfHeld(
    accountId,
    Effect.andThen(liveToken(accountId, live), leftDeleted(wipe)),
  ).pipe(
    Effect.catchTags({
      // `Engines.forget` fails with these before it writes the note, its point of no return.
      "AccountEngine.MoreUnsent": () => unchanged,
      "AccountEngine.LastCopy": () => unchanged,
      "Keychain.Unavailable": () => unchanged,
      SqlError: () => unchanged,
      "Forgetting.Unfinished": () =>
        Effect.fail(Deletion.Problem.make({ reason: "forget-failed" })),
    }),
  );

  const token = yield* Ref.get(live);

  if (Option.isSome(token)) {
    yield* Effect.ignore(Effect.flatMap(AuthApi.Service, (api) => api.signOut(token.value)));
  }
});

const unchanged = Effect.fail(Deletion.Unchanged.make());

/**
 * Leaves the account at once, as "Konto löschen" does. An engine that can't open names no school.
 */
export const leaveDeleted = Effect.fn("AccountState.leaveDeleted")(function* (
  accountId: string,
  why: AccountDeletion.Ending,
) {
  yield* wipeNow(accountId, yield* Effect.orElseSucceed(wipeOf(accountId, why), (): Wipe => why));
});

/**
 * Why the device's account couldn't be deleted, for "Konto löschen". It belongs to that account:
 * another account holding the device starts without one.
 */
export const deletionProblem = memory(Option.none<Deletion.Reason>());

/**
 * Whether the student pressed "Konto löschen" here and the server may have done it, so an end of
 * the account is theirs and not the school's.
 */
const askedToDelete = memory(false);

/** "Konto löschen" (`Deletion.deleteAccount`), which leaves its reason in `deletionProblem`. */
export const deleteAccount = runtime
  .fn<void>()((_, get) =>
    Effect.andThen(
      Effect.sync(() => {
        get.set(deletionProblem, Option.none());
        get.set(askedToDelete, true);
      }),
      Deletion.deleteAccount(leaveDeleted, (reason) =>
        Effect.sync(() => {
          get.set(deletionProblem, Option.some(reason));
          get.set(askedToDelete, Deletion.mayBeDeleted(reason));
        }),
      ),
    ),
  )
  .pipe(Atom.keepAlive);

/**
 * Whether this device can still save the entries of `accountId`. A public computer keeps no file,
 * and a notebook that was never opened here holds nothing readable, which no key opens any more. A
 * device that can't tell counts as able.
 */
const canSave = Effect.fn("AccountState.canSave")(
  function* (accountId: string) {
    const current = yield* (yield* SessionStore.Service).current;

    if (Option.isNone(download) || Option.exists(current, (signed) => signed.publicComputer)) {
      return false;
    }

    return yield* onEngine(accountId, NotebookKeys.holdsKey);
  },
  Effect.orElseSucceed(() => true),
);

/**
 * Leaves an account the server ended while the student was away. One that went with its school
 * keeps its entries for its last step (`SessionStore.holdAtSchoolEnd`), and `leaveSchool` wipes
 * them; any other end wipes at once, as `leaveDeleted` does. A device that can't read whether the
 * school ended changes nothing yet, since a wipe can't be taken back (`Deletion.leaving`).
 */
export const leaveEnded = Effect.fn("AccountState.leaveEnded")(function* (
  accountId: string,
  why: AccountDeletion.Ending,
) {
  const store = yield* SessionStore.Service;
  const registry = yield* AtomRegistry.AtomRegistry;
  const shown = Option.exists(yield* store.current, (signed) => signed.schoolEnded);

  // A step the student already sees stays, whatever the device's clock says by now.
  if (!shown) {
    const wipe = yield* wipeOf(accountId, why).pipe(
      // The engine is off: the device holds the account no more, or began to wipe it.
      Effect.catchTags({ "AccountEngine.SignedOut": () => Effect.succeed<Wipe>(why) }),
      Effect.catch(() => unchanged),
    );

    const byStudent = registry.get(askedToDelete);

    if (wipe !== "schoolEnded" || byStudent || !(yield* canSave(accountId))) {
      return yield* wipeNow(accountId, wipe);
    }

    // The step shows why its own "Weiter" failed, and not an earlier "Konto löschen".
    registry.set(deletionProblem, Option.none());
  }

  // In a turn of its own, so no sign-out under way leaves the note behind.
  yield* Effect.flatMap(AccountEngine.Engines, (engines) =>
    engines.keep(store.holdAtSchoolEnd(accountId)),
  ).pipe(
    Effect.catchTags({
      "Forgetting.Unfinished": () => unchanged,
      "Keychain.Unavailable": () => unchanged,
    }),
  );
});

const forgetWhenDeleted = runtime.atom(Deletion.forgetWhenDeleted(leaveEnded)).pipe(Atom.keepAlive);

/** The account held at its school's end, whose last step the device shows instead of the app. */
export const heldAtSchoolEnd = Atom.make((get) =>
  get(current).pipe(
    AsyncResult.value,
    Option.flatten,
    Option.filter((signed) => signed.schoolEnded),
    Option.map((signed) => signed.accountId),
  ),
).pipe(Atom.withEquality(Equal.equals));

/** Wipes the account held at its school's end, without the server. */
export const wipeHeld = (accountId: string) => wipeNow(accountId, "schoolEnded");

/**
 * "Weiter" on the last step (`wipeHeld`). It leaves its reason in `deletionProblem` while the device
 * can't, and tries again as after "Konto löschen" (`Deletion.leaving`).
 */
export const leaveSchool = runtime
  .fn<string>()((accountId, get) => {
    const report = (reason: Deletion.Reason) =>
      Effect.sync(() => get.set(deletionProblem, Option.some(reason)));

    return Deletion.leaving(
      wipeHeld(accountId).pipe(
        Effect.tapErrorTag("Deletion.Unchanged", () => report("not-forgotten")),
      ),
    ).pipe(Effect.tapError((problem) => report(problem.reason)));
  })
  .pipe(Atom.keepAlive);

/**
 * Forgets the account when its session ends because it was deleted, or holds it for its last step
 * (`Deletion.forgetWhenDeleted`). The root layout mounts it, so it watches from the start.
 */
export const useForgetWhenDeleted = () => useAtomMount(forgetWhenDeleted);

/** The device check's two steps (design/spikes/passkey-prf.md). */
export const checkCreate = runtime.fn<void>()(() => PasskeyCheck.create);

export const checkAssert = runtime.fn<void>()(() => PasskeyCheck.assert);
