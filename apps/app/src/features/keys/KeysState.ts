import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type { Keys } from "@stu/api/Keys";
import { Ports, SyncClient } from "@stu/sync/client";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";

import { ApiProtocol } from "../../infra/api/ApiProtocol.ts";
import { AuthApi } from "../../infra/auth/AuthApi.ts";
import { SessionStore } from "../../infra/auth/SessionStore.ts";
import { Device } from "../../infra/device/Device.ts";
import { AppLifecycle } from "../../infra/lifecycle/AppLifecycle.ts";
import { StoragePersistence } from "../../infra/offline/StoragePersistence.ts";
import { PasswordManager } from "../../infra/password-manager/PasswordManager.ts";
import { Logging } from "../../infra/telemetry/Logging.ts";
import { PdfFile } from "../../infra/pdf/PdfFile.ts";
import { passwordManager } from "../../infra/password-manager/platform.ts";
import { Passkeys } from "../../infra/passkeys/Passkeys.ts";
import { layer as authenticator } from "../../infra/passkeys/platform.ts";
import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { EngineScope } from "../../infra/runtime/EngineScope.ts";
import { Dates } from "../../ui/Dates.ts";
import { Account } from "../account/Account.ts";
import { AccountState } from "../account/AccountState.ts";
import { CardPdf } from "./CardPdf.ts";
import { KeyServer } from "./KeyServer.ts";
import { NotebookKeys } from "./NotebookKeys.ts";
import { Offered } from "./Offered.ts";
import { SavedCard } from "./SavedCard.ts";

// The notebook's key on this device as atoms for the screens, on the account's engine.

export * as KeysState from "./KeysState.ts";

/** `KeyServer` over HTTP, with the token of the engine's session at each call. */
const keyServer = KeyServer.layer.pipe(
  Layer.provide(
    Layer.unwrap(Effect.map(Ports.Session, (session) => ApiProtocol.authenticated(session.token))),
  ),
);

/**
 * The account's runtime for key steps. "Geräte und Schlüssel" runs its removals on it too, so they
 * take the same permit as every other key step (`NotebookKeys.Guard`).
 */
export const runtime = Atom.family((accountId: string) =>
  Atom.runtime(
    Layer.mergeAll(keyServer, NotebookKeys.keyring, NotebookKeys.guard, authenticator).pipe(
      Layer.provideMerge(AccountEngine.app(accountId)),
    ),
  ),
);

/** What takes the notebook from this device besides losing it (`NotebookKeys.lossHere`). */
export const risk = Atom.make((get) =>
  get(
    StoragePersistence.risk(
      // Until that is known, nothing asks the browser to keep a public computer's data.
      AsyncResult.getOrElse(get(AccountState.keepsNothing), () => true),
    ),
  ),
);

export const useRisk = () => useAtomValue(risk);

/** The account signed in on this device, while one is. */
export const useAccountId = (): Option.Option<string> =>
  useAtomValue(AccountState.current).pipe(
    AsyncResult.value,
    Option.flatten,
    Option.map((signed) => signed.accountId),
  );

/**
 * How the last `reconciled` found the device's key (`NotebookKeys.Reconciled`). What a `mismatch`
 * seals would be refused, and only support can sort that out. While `unreviewed`, the device's
 * encrypted changes wait for the student's review, and while `unconfirmed` for a sign-in (both
 * "Kurz bestätigen").
 */
export const stands = AccountState.memory<NotebookKeys.Reconciled>("current");

/** No passkey and no card opens the notebook, as `reconciled` last found it. */
export const onlyDevices = AccountState.memory(false);

/**
 * `Keys.State.renewalWaitsUntil` as the last round that left the device `unconfirmed` read it. A
 * reset or another try sets it again.
 */
export const renewalWaitsUntil = AccountState.memory(Option.none<DateTime.Utc>());

/** Whether a passkey waits for its use since a renewal, by the same count (`Keys.State.droppedLink`). */
export const droppedLink = AccountState.memory(false);

/**
 * Why the passkey or the card of the last sign-in couldn't open the notebook, for "Notizbuch
 * entsperren".
 */
export const signInProblem = AccountState.memory(Option.none<NotebookKeys.Reason>());

/** Why the server hasn't taken the card the device holds yet, as the last key step heard it. */
export const cardProblem = AccountState.memory(Option.none<NotebookKeys.Reason>());

const ofAccount =
  (accountId: string) =>
  <A extends { readonly accountId: string }>(offered: Option.Option<A>) =>
    Option.filter(offered, (each) => each.accountId === accountId);

/**
 * Whether the account's engine reaches the server, for a key status that waits for it, and for
 * "Geräte und Schlüssel", which reads its list again once the device is back online.
 */
export const connected = Atom.family((accountId: string) =>
  runtime(accountId).atom(
    Stream.unwrap(Effect.map(SyncClient.Service, (sync) => sync.status.changes)).pipe(
      Stream.map((status) => status.connection === "online"),
      Stream.changes,
    ),
  ),
);

/**
 * How many offers `offered` has held. The key status runs again for a new one and not once it
 * cleared the last, so it can clear an offer as soon as the device keeps it. A lazy one would run it
 * again anyway while nothing listens yet. It holds no secret.
 */
const offers = <A>(offered: Atom.Atom<Option.Option<A>>) =>
  Atom.make((get): number => {
    const before = Option.getOrElse(get.self<number>(), () => 0);

    return Option.isSome(get(offered)) ? before + 1 : before;
  }).pipe(Atom.setLazy(false));

const cardOffers = offers(Offered.card);
const passkeyOffers = offers(Offered.prf);

/**
 * Waits for the session of the sign-in that handed the card over, which is stored right after
 * (`Account.keep`): a key call before that goes out with the one that ended. Answers false when it
 * doesn't come, as a sign-in that couldn't keep its session takes the card back.
 */
const sessionStored = ({ token }: Account.OfferedCard) =>
  Ports.Session.pipe(
    Effect.flatMap((session) =>
      session.changes.pipe(
        Stream.filter((now) => SessionStore.sameToken(now, Option.some(token))),
        Stream.runHead,
      ),
    ),
    Effect.timeoutOption("5 seconds"),
    Effect.map((found) => Option.isSome(Option.flatten(found))),
  );

/**
 * Where this device stands with the notebook's key, through `NotebookKeys.settle`: reading it starts
 * a new account's key and puts a pending Notfallkarte to work. A card or a PRF output a sign-in or
 * sign-up left (`Offered`) joins first. A step the network stopped runs again once the account's
 * engine reaches the server.
 */
export const status = Atom.family((accountId: string) =>
  runtime(accountId).atom((get) =>
    Effect.gen(function* () {
      const mine = ofAccount(accountId);
      get(passkeyOffers);
      get(cardOffers);
      const passkey = mine(get.once(Offered.prf));
      const offered = mine(get.once(Offered.card));
      const stored = Option.isSome(offered) && (yield* sessionStored(offered.value));
      const card = stored ? offered : Option.none();

      const settled = Option.isSome(card)
        ? yield* NotebookKeys.takeCard(card.value)
        : yield* NotebookKeys.settle;

      const silent = NotebookKeys.unansweredIn([
        NotebookKeys.unopened(AsyncResult.success(settled.status)),
        settled.card,
        settled.passkey,
      ]);

      // Offered any longer, a card the account's secrets hold would come back as unsaved after the
      // student saved it. One that another card kept out is only here until the server answered.
      const taken =
        Option.isSome(card) &&
        (Option.isNone(silent) || (yield* NotebookKeys.holds(card.value.code)));

      if (taken) get.set(Offered.card, Option.none());

      // While the server gives no answer, the passkey waits for the next try as the card does.
      if (Option.isSome(silent) && Option.isSome(passkey)) {
        yield* NotebookKeys.keepPasskey(passkey.value.credentialId, passkey.value.prf);
      }

      const used =
        Option.isSome(passkey) && Option.isNone(silent)
          ? Option.some(
              yield* Effect.result(
                NotebookKeys.usePasskey(passkey.value.credentialId, passkey.value.prf),
              ),
            )
          : Option.none();

      // A passkey that failed changed nothing, and asking again could wait for the server once more.
      const found = Option.exists(used, Result.isSuccess)
        ? yield* NotebookKeys.status
        : settled.status;

      const passkeyProblem = Option.flatMap(used, (result) =>
        result._tag === "Failure" && result.failure._tag === "NotebookKeys.Problem"
          ? Option.some(result.failure.reason)
          : Option.none(),
      );

      const why = Option.orElse(silent, () => NotebookKeys.unansweredIn([passkeyProblem]));

      // A card or passkey the server gave no answer about may open the notebook on the next try, so
      // nobody knows yet that it stays locked.
      const now =
        found._tag === "Locked" && Option.isSome(why)
          ? NotebookKeys.Status.Unanswered({ why: why.value })
          : found;

      get.set(cardProblem, settled.card);

      // A card signed in, so an older passkey that still waited here isn't to blame.
      const problem = Option.firstSomeOf(
        Option.isSome(card)
          ? [settled.card, passkeyProblem, settled.passkey]
          : [passkeyProblem, settled.passkey, settled.card],
      );

      // A later run finds nothing left of the sign-in, so it leaves the reason standing.
      if (now._tag !== "Locked") get.set(signInProblem, Option.none());
      else if (Option.isSome(problem)) get.set(signInProblem, problem);

      // What went offline waits on the device, and goes out from here too. A busy server is
      // connected already, so there the student asks again (`AccountNotice`).
      if (Option.contains(why, "offline")) get(connected(accountId));

      // The account's secrets hold the output now, unless the device couldn't store it. One that
      // never reached the server and has no output to keep stays, to say so on the next try.
      const handedOver = Option.match(used, {
        onNone: () => Option.exists(passkey, ({ prf }) => Option.isSome(prf)),
        onSome: (result) =>
          result._tag === "Success" || result.failure._tag === "NotebookKeys.Problem",
      });

      if (handedOver) get.set(Offered.prf, Option.none());

      return now;
    }),
  ),
);

/** Whether finding out where the notebook stands here has taken longer than a moment. */
export const slow = Atom.family((accountId: string) =>
  Atom.make((get) =>
    get(status(accountId)).waiting
      ? Stream.concat(
          Stream.succeed(false),
          Stream.fromEffect(Effect.as(Effect.sleep("3 seconds"), true)),
        )
      : Stream.succeed(false),
  ),
);

/** Reads the status again, after the server gave no answer or the device's store refused. */
export const useRetryStatus = (accountId: string) => useAtomRefresh(status(accountId));

/** Whether the device holds the notebook's key, as a value that changes only when that does. */
const holdsKey = Atom.family((accountId: string) =>
  Atom.make((get) => NotebookKeys.unlocked(get(status(accountId)))).pipe(
    Atom.withEquality(Equal.equals),
  ),
);

/**
 * `NotebookKeys.upkeep` while the device holds the key, again whenever the engine reaches the
 * server or the server holds its entries for later, as while a removal's renewal is due, and after
 * a try the server didn't answer. It runs in the engine's scope, so sign-out stops it. `KeyUpkeep`
 * mounts it on every screen.
 */
export const reconciled = Atom.family((accountId: string) =>
  runtime(accountId).atom((get) =>
    Effect.gen(function* () {
      const online = Option.contains(AsyncResult.value(get(connected(accountId))), true);

      if (!online || !Option.contains(get(holdsKey(accountId)), true)) return;

      // What a try sent, such as this device's own wrapper, shows on "Geräte und Schlüssel".
      const flag = (found: NotebookKeys.Reconciled, card?: Option.Option<NotebookKeys.Reason>) =>
        Effect.sync(() => {
          get.set(stands, found);

          if (card !== undefined) get.set(cardProblem, card);
          get.registry.refresh(summary(accountId));
          get.registry.refresh(pendingCard(accountId));
        });

      const count = (state: Keys.State) =>
        Effect.sync(() => get.set(droppedLink, state.droppedLink)).pipe(
          Effect.andThen(NotebookKeys.opensOnNewDevice(state)),
          // A keychain that doesn't answer leaves what was known.
          Effect.flatMap((opens) => Effect.sync(() => get.set(onlyDevices, !opens))),
          Effect.ignore,
        );

      const waits = (until: Option.Option<DateTime.Utc>) =>
        Effect.sync(() => get.set(renewalWaitsUntil, until));

      // Each try runs in the engine's scope, so a refresh of this atom never cuts a renewal off
      // between the server's commit and the device keeping the new key. A try the server didn't
      // answer goes again, since an engine that stays online runs this atom for nothing else.
      const once = NotebookKeys.untilAnswered(
        AccountEngine.inEngineScope(NotebookKeys.upkeep(flag, count, waits)),
      ).pipe(Effect.option);

      const holds = get(retrying(accountId));

      // Until the server takes the held entries: the hold ending runs this atom again, which
      // stops the repeat. The student's review may happen on another device, which nothing tells.
      yield* Effect.repeat(once, {
        schedule: NotebookKeys.again,
        while: (more) => holds || Option.contains(more, true),
      });
    }),
  ),
);

/**
 * Why the engine holds this account's encrypted changes back: the server has no key record for
 * it (`no-key-record`), the account's key is newer than this device's (`keys-behind`), this device
 * lacks the notebook's key (`key-missing`), the server lists an older one than it holds
 * (`old-epoch`), or this build can't run the first of them (`no-verdict`).
 */
export const held = Atom.family((accountId: string) =>
  runtime(accountId).atom(
    Stream.unwrap(Effect.map(SyncClient.Service, (sync) => sync.status.changes)).pipe(
      Stream.map((status) => status.held),
      Stream.changes,
    ),
  ),
);

/** Whether the app is on screen, or its tab visible. */
const awake = Atom.map(AppLifecycle.state, (state) =>
  Option.exists(AsyncResult.value(state), (now) => now.foreground),
);

/**
 * Runs `reconciled` again if another device left it work (`NotebookKeys.unsettled`), and wherever
 * only devices opened the notebook or a passkey waited for its use: another device may have linked
 * it or made a card since.
 */
const recheck = (accountId: string, get: Atom.AtomContext) =>
  Effect.sync(() => get.registry.refresh(reconciled(accountId))).pipe(
    Effect.when(
      // Asked at each repeat of `watched`.
      Effect.suspend(() =>
        get.once(onlyDevices) || get.once(droppedLink)
          ? Effect.succeed(true)
          : Effect.orElseSucceed(NotebookKeys.unsettled, () => false),
      ),
    ),
    Effect.asVoid,
  );

/**
 * Asks whenever the app comes back on screen, and every few minutes while it stays there, whether
 * `reconciled` has work: the device the student is sent to for "Kurz bestätigen" may be open
 * already, and nothing tells it that a renewal is due. `KeyUpkeep` mounts it.
 */
export const watched = Atom.family((accountId: string) =>
  runtime(accountId).atom((get) =>
    get(awake) && Option.contains(AsyncResult.value(get(connected(accountId))), true)
      ? Effect.repeat(recheck(accountId, get), { schedule: Schedule.spaced("5 minutes") })
      : Effect.void,
  ),
);

/** The same question once, each time "Geräte und Schlüssel" opens. */
export const checkedHere = Atom.family((accountId: string) =>
  runtime(accountId).atom((get) => recheck(accountId, get)),
);

/** `NotebookKeys.restoredTo`, asked only while the notice that names the day may show. */
export const restoredTo = Atom.family((accountId: string) =>
  runtime(accountId).atom((get) =>
    get(stands) === "keys-missing" ? NotebookKeys.restoredTo : Effect.succeedNone,
  ),
);

/**
 * `NotebookKeys.entryWaits` while the last `reconciled` found keys missing. That may be minutes
 * old, and the engine knows at once when the key came from the other device.
 */
export const entryWaits = Atom.family((accountId: string) =>
  runtime(accountId).atom((get) =>
    get(stands) === "keys-missing"
      ? Stream.unwrap(
          Effect.map(SyncClient.Service, (sync) =>
            sync.status.changes.pipe(
              Stream.mapEffect((status) => NotebookKeys.entryWaits(sync, status)),
              Stream.changes,
            ),
          ),
        )
      : Stream.succeed(false),
  ),
);

/** Whether the server holds this device's entries for later (`Replication.Held` `retry`). */
const retrying = Atom.family((accountId: string) =>
  Atom.make((get) =>
    get(held(accountId)).pipe(
      AsyncResult.value,
      Option.flatten,
      Option.exists((reason) => reason === "retry"),
    ),
  ),
);

/** The engine found a newer root key its own seal didn't bring (`SyncClient.Status.behind`). */
const engineBehind = Atom.family((accountId: string) =>
  runtime(accountId).atom(
    Stream.unwrap(Effect.map(SyncClient.Service, (sync) => sync.status.changes)).pipe(
      Stream.map((status) => status.behind),
      Stream.changes,
    ),
  ),
);

/**
 * While the server has no key record for the account, as after a restore, publishes this device's
 * own again. The engine then sends what it held on its next round.
 */
export const republish = Atom.family((accountId: string) =>
  runtime(accountId).atom((get) =>
    Option.contains(get(held(accountId)).pipe(AsyncResult.value, Option.flatten), "no-key-record")
      ? NotebookKeys.reconcile
      : Effect.void,
  ),
);

/**
 * Why the engine holds this account's encrypted changes back, while it does, or `keys-behind` while
 * the device's root key is an older one its own seal didn't renew.
 */
export const useHeld = (accountId: string) => {
  const engine = useAtomValue(held(accountId)).pipe(AsyncResult.value, Option.flatten);

  const reconciledBehind = useAtomValue(stands) === "behind";
  const engine2 = useAtomValue(engineBehind(accountId));
  const renewedElsewhere = reconciledBehind || Option.contains(AsyncResult.value(engine2), true);

  return renewedElsewhere ? Option.some("keys-behind" as const) : engine;
};

/** "Geräte und Schlüssel": the methods the server holds, and whether one survives this device. */
export const summary = Atom.family((accountId: string) =>
  // After the status, which starts a new account's key when this screen is the first to ask.
  runtime(accountId).atom((get) =>
    Effect.flatMap(get.result(status(accountId)), (now) =>
      now._tag === "Unanswered"
        ? Effect.fail(NotebookKeys.Problem.make({ reason: now.why }))
        : NotebookKeys.summary,
    ),
  ),
);

/**
 * `NotebookKeys.atSignOut` as "Abmelden" is pressed, so a way in that another device added or the
 * server lost since counts. It gives up after a few seconds: a check that fails or hangs makes
 * the question ask (`Account.signOutWarning`).
 */
export const checkSignOut = Atom.family((accountId: string) =>
  runtime(accountId).fn<void>()((_, get) =>
    Effect.andThen(get.result(status(accountId)), NotebookKeys.atSignOut).pipe(
      Effect.timeout("3 seconds"),
    ),
  ),
);

// The summary reads the status, so refreshing the status runs both again, in order, and a device
// that unlocked again reconciles. Through the registry, as a confirmation's run can outlive its
// atom's context (`oneAttempt`).
const refresh = (accountId: string, get: Atom.FnContext) =>
  Effect.sync(() => {
    get.registry.refresh(status(accountId));
    get.registry.refresh(reconciled(accountId));
  });

/**
 * A step that may renew the key first. The notice above the tabs hears at once how the device stands:
 * the page below says by the same sign what the student does first (`KeyStop`). Not once another
 * account or none holds the device, and not of a wait, whose end only the next round reads.
 */
export const mayRenew =
  (accountId: string, get: Atom.FnContext) =>
  <A, E, R>(step: Effect.Effect<A, E, R>) =>
    Effect.flatMap(EngineScope.Service, (engine) =>
      step.pipe(
        Effect.provideService(NotebookKeys.Around, (renewal) =>
          Effect.provideService(EngineScope.run(renewal), EngineScope.Service, engine),
        ),
        Effect.provideService(NotebookKeys.Stood, (found) =>
          Effect.sync(() => {
            const signed = Option.flatten(
              AsyncResult.value(get.registry.get(AccountState.current)),
            );

            if (
              found !== "unconfirmed" &&
              Option.exists(signed, (now) => now.accountId === accountId)
            ) {
              get.registry.set(stands, found);
            }
          }),
        ),
      ),
    );

// The confirmations that sign in again run as the device's one attempt (`Account.attempt`), with
// the sign-in screens. A second call of the same one must meet that refusal rather than interrupt
// the first, so their atoms run `concurrent`.
const oneAttempt = { concurrent: true };

/** "Mit der Notfallkarte": the typed code. */
export const unlockWithCode = Atom.family((accountId: string) =>
  runtime(accountId).fn<string>()((typed, get) =>
    Effect.andThen(NotebookKeys.unlockWithCode(typed), refresh(accountId, get)),
  ),
);

/** The passkey the student used in a prompt. */
export interface UsedPasskey {
  readonly credentialId: string;
  readonly can: NewPasskey;
}

/**
 * A passkey prompt, which also signs in again, and its PRF output: "Mit Passkey" on a locked
 * device, which fails when the passkey can't open the notebook. Answers which one it was.
 */
export const withPasskey = Atom.family((accountId: string) =>
  runtime(accountId).fn<void>()(
    (_, get) =>
      Effect.gen(function* () {
        const used = yield* Account.attemptHere(
          Account.signInWithPasskey(yield* Device.PublicComputer),
        );

        // Also after a failure: an output the device kept opens the notebook once it's back.
        yield* NotebookKeys.usePasskey(used.credentialId, used.prf).pipe(
          Effect.tapErrorTag("NotebookKeys.Problem", ({ reason }) =>
            NotebookKeys.isUnanswered(reason)
              ? Effect.void
              : Effect.sync(() => get.registry.set(signInProblem, Option.some(reason))),
          ),
        );

        return {
          credentialId: used.credentialId,
          can: Option.isSome(used.prf) ? "opens" : "signs-in-only",
        } satisfies UsedPasskey;
      }).pipe(Effect.ensuring(refresh(accountId, get))),
    oneAttempt,
  ),
);

/**
 * "Mit Passkey bestätigen": a passkey prompt that signs in again, which is all "Kurz bestätigen"
 * needs. Its PRF output unlocks or heals what it can (`NotebookKeys.afterConfirmation`).
 */
export const confirmWithPasskey = Atom.family((accountId: string) =>
  runtime(accountId).fn<void>()(
    (_, get) =>
      Effect.gen(function* () {
        const used = yield* Account.attemptHere(
          Account.signInWithPasskey(yield* Device.PublicComputer),
        );

        yield* NotebookKeys.afterConfirmation(used.credentialId, used.prf);
        yield* refresh(accountId, get);
      }),
    oneAttempt,
  ),
);

/** The password confirmation that makes the sign-in fresh, where the account has no passkey. */
export const withPassword = Atom.family((accountId: string) =>
  runtime(accountId).fn<{ readonly email: string; readonly password: string }>()(
    ({ email, password }) =>
      Effect.flatMap(Device.PublicComputer, (publicComputer) =>
        Account.attemptHere(Account.signIn(email, password, publicComputer)),
      ),
    oneAttempt,
  ),
);

/**
 * "Passwort vergessen?" on this signed-in device: mails a code to the account's own address, and
 * answers it. The student types none, as a reset of another account would change its password.
 */
export const requestPasswordReset = Atom.family((accountId: string) =>
  runtime(accountId).fn<void>()(() =>
    Effect.gen(function* () {
      const store = yield* SessionStore.Service;
      const token = Option.flatMap(yield* store.current, (signed) => signed.token);

      if (Option.isNone(token)) return yield* NotebookKeys.Problem.make({ reason: "signed-out" });

      const address = yield* Account.ownAddress(token.value).pipe(
        // The server knows no session by the token, or the address went on another device.
        Effect.flatMap(
          Effect.fromOption(() => NotebookKeys.Problem.make({ reason: "signed-out" })),
        ),
      );

      yield* Account.requestPasswordReset(address);

      return address;
    }),
  ),
);

/** `AccountState.resetPassword` on this signed-in device, whose sign-in after it keeps its choice. */
export const resetPassword = Atom.family((accountId: string) =>
  runtime(accountId).fn<{
    readonly email: string;
    readonly code: string;
    readonly password: string;
  }>()(
    ({ email, code, password }, get) =>
      Effect.flatMap(Device.PublicComputer, (publicComputer) =>
        Account.attempt(Account.resetPassword(email, code, password, publicComputer)),
      ).pipe(Effect.ensuring(refresh(accountId, get))),
    oneAttempt,
  ),
);

/** `AccountState.signInAfterReset` on this signed-in device. */
export const signInAfterReset = Atom.family((accountId: string) =>
  runtime(accountId).fn<{ readonly email: string; readonly password: string }>()(
    ({ email, password }, get) =>
      Effect.flatMap(Device.PublicComputer, (publicComputer) =>
        Account.attempt(Account.signInAfterReset(email, password, publicComputer)),
      ).pipe(Effect.ensuring(refresh(accountId, get))),
    oneAttempt,
  ),
);

/**
 * Until when "Kurz bestätigen" takes no password, as the server says it (`Keys.State`), with the time
 * it said so. It reads again after a reset here, a new sign-in.
 */
export const newPasswordUntil = Atom.family((accountId: string) =>
  runtime(accountId).atom((get) =>
    Effect.andThen(
      get.result(status(accountId)),
      Effect.flatMap(KeyServer.Service, (server) => server.state),
    ).pipe(
      Effect.zipWith(DateTime.now, ({ newPasswordUntil: until }, now) =>
        until === null ? Option.none() : Option.some({ until, now }),
      ),
    ),
  ),
);

/**
 * How "Kurz bestätigen" can confirm the account (`NotebookKeys.waysToConfirm`), asked each time it
 * shows: a step between two of them may have given the account's card its login.
 */
export const waysIn = Atom.family((accountId: string) =>
  runtime(accountId)
    .atom(
      Effect.gen(function* () {
        const store = yield* SessionStore.Service;
        const api = yield* AuthApi.Service;
        const token = Option.flatMap(yield* store.current, (signed) => signed.token);

        if (Option.isNone(token)) return yield* NotebookKeys.Problem.make({ reason: "signed-out" });

        return yield* NotebookKeys.waysToConfirm(yield* api.waysIn(token.value));
      }),
    )
    .pipe(Atom.setIdleTTL(0)),
);

/**
 * Whether the server takes no new card from this account for now: a reset set its password within
 * the last day, and nothing else confirms a sign-in (ADR 0056), as far as it could say.
 */
export const cardWaits = Atom.family((accountId: string) =>
  Atom.make(
    (get) =>
      AsyncResult.value(get(newPasswordUntil(accountId))).pipe(Option.flatten, Option.isSome) &&
      AsyncResult.match(get(waysIn(accountId)), {
        onInitial: () => false,
        // Nothing asks again while the card step shows, and nobody waits a day for one lost answer.
        onFailure: () => true,
        onSuccess: ({ value: { passkey, card } }) => !passkey && !card,
      }),
  ),
);

/**
 * "Notfallkarte erstellen" (`NotebookKeys.replaceCard`): the new code's text, which the screen
 * shows until the student saved it (`cardSaved`) or typed it back (`confirmCard`). Fails with
 * "not-fresh" when the sign-in is older than `Keys.freshSignInMinutes`.
 */
export const createRecoveryCode = Atom.family((accountId: string) =>
  runtime(accountId).fn<void>()((_, get) =>
    NotebookKeys.replaceCard.pipe(
      mayRenew(accountId, get),
      Effect.ensuring(refresh(accountId, get)),
    ),
  ),
);

/**
 * The new card before the account's address goes (`NotebookKeys.replaceCardToSignIn`), as
 * `createRecoveryCode`.
 */
export const createSignInCard = Atom.family((accountId: string) =>
  runtime(accountId).fn<void>()((_, get) =>
    NotebookKeys.replaceCardToSignIn.pipe(
      mayRenew(accountId, get),
      Effect.ensuring(refresh(accountId, get)),
    ),
  ),
);

/**
 * The first start's "Notfallkarte erstellen": a new card's text, or `None` when the account holds a
 * card by now, as one the student's other device made meanwhile, which a new card would retire.
 */
export const createFirstCard = Atom.family((accountId: string) =>
  runtime(accountId).fn<void>()((_, get) =>
    Effect.gen(function* () {
      if (NotebookKeys.holdsCard(yield* NotebookKeys.summary))
        return Option.none<Redacted.Redacted>();

      return Option.some((yield* NotebookKeys.firstCard).text);
    }).pipe(mayRenew(accountId, get), Effect.ensuring(refresh(accountId, get))),
  ),
);

/**
 * The Notfallkarte the device still has work for (`NotebookKeys.PendingCard`). The card step shows
 * it while the student hasn't saved it. It reads again after each key status, which may have taken
 * a card in or put one to work, and fails while a card waits that the device couldn't keep.
 */
export const pendingCard = Atom.family((accountId: string) =>
  runtime(accountId).atom((get) => {
    const now = get(status(accountId));
    const offered = ofAccount(accountId)(get(Offered.card));

    // A card the key status couldn't take in is neither held nor gone, so the step waits for it.
    if (Option.isSome(offered) && AsyncResult.isFailure(now)) return Effect.failCause(now.cause);

    return NotebookKeys.pendingCard;
  }),
);

/** Tries again to take the card in and read it, after the device's store refused. */
export const retryCard = Atom.family((accountId: string) =>
  runtime(accountId).fn<void>()((_, get) =>
    Effect.sync(() => {
      get.refresh(status(accountId));
      get.refresh(pendingCard(accountId));
    }),
  ),
);

// The account's runtime settles cards itself, so its sign-ins hand none to `Offered`.
const kept: Account.Offer = { give: () => Effect.void, withdraw: () => Effect.void };

/**
 * "Ich habe ihn aufgeschrieben": the key status sent the card as soon as the key existed, so this
 * settles again only to be sure the server holds it, and resends a first key whose answer was lost
 * on the way. A card-only account whose sign-in went stale signs in again with this card, which
 * anyone holding the device could type from the screen anyway.
 */
export const saveCard = Atom.family((accountId: string) =>
  runtime(accountId).fn<void>()(
    (_, get) =>
      Effect.gen(function* () {
        const settled = yield* NotebookKeys.settle;

        const cardOnly = Option.filter(
          yield* NotebookKeys.pendingCard,
          (card) => !card.endsAtSaved,
        );

        const again =
          Option.contains(settled.card, "not-fresh") && Option.isSome(cardOnly)
            ? yield* Effect.andThen(
                Account.attemptHere(
                  Account.signInWithCard(
                    Redacted.value(cardOnly.value.text),
                    yield* Device.PublicComputer,
                    kept,
                  ),
                ),
                NotebookKeys.settle,
              )
            : settled;

        // Without an answer the student goes on, and the device sends their word later (`cardSaved`).
        const refused = Option.filter(again.card, (reason) => !NotebookKeys.isUnanswered(reason));

        if (Option.isSome(refused)) {
          return yield* NotebookKeys.Problem.make({ reason: refused.value });
        }
      }).pipe(Effect.ensuring(refresh(accountId, get))),
    oneAttempt,
  ),
);

/** "Weiter": the card step heard that a newer card replaced this one (`NotebookKeys.leaveCard`). */
export const leaveCard = Atom.family((accountId: string) =>
  runtime(accountId).fn<NotebookKeys.PendingCard>()((card, get) =>
    Effect.andThen(NotebookKeys.leaveCard(card.code), refresh(accountId, get)),
  ),
);

/** The student has the card with this text: the card step ends (`NotebookKeys.cardSaved`). */
export const cardSaved = Atom.family((accountId: string) =>
  runtime(accountId).fn<Redacted.Redacted>()((text, get) =>
    Effect.andThen(NotebookKeys.cardSaved(text), refresh(accountId, get)),
  ),
);

/**
 * A new sign-in with the typed card: "Kurz bestätigen" by Notfallkarte. The card joins the key
 * state, which finds the server holds it. Another card that stays there says itself what it waits for.
 */
export const withCard = Atom.family((accountId: string) =>
  runtime(accountId).fn<string>()(
    (typed, get) =>
      Effect.gen(function* () {
        const code = yield* NotebookKeys.typedCard(typed);
        yield* Account.attemptHere(
          Account.signInWithCard(typed, yield* Device.PublicComputer, kept),
        );
        const settled = yield* NotebookKeys.takeCard({ code, endsAtSaved: false, unsaved: false });

        if (Option.isSome(settled.card) && (yield* NotebookKeys.holds(code))) {
          return yield* NotebookKeys.Problem.make({ reason: settled.card.value });
        }
      }).pipe(Effect.ensuring(refresh(accountId, get))),
    oneAttempt,
  ),
);

/**
 * The read-back that ends the card step when the account has no passkey (D97 Q7): the code typed
 * once more must be the pending card's, and it signs in, which proves the server knows it.
 */
export const readBack = Atom.family((accountId: string) =>
  runtime(accountId).fn<string>()(
    (typed, get) =>
      Effect.gen(function* () {
        const held = yield* NotebookKeys.pendingCard;
        const code = yield* NotebookKeys.typedCard(typed);

        if (Option.isSome(held) && !NotebookKeys.sameCard(held.value.code, code)) {
          return yield* NotebookKeys.Problem.make({ reason: "not-this-card" });
        }

        // The device compared the code itself, so without a connection the student goes on.
        yield* Account.attemptHere(
          Account.signInWithCard(typed, yield* Device.PublicComputer, kept),
        ).pipe(
          Effect.catchTags({
            "Account.Problem": (problem) =>
              problem.reason === "offline" ? Effect.void : Effect.fail(problem),
          }),
        );

        if (Option.isSome(held)) yield* NotebookKeys.cardSaved(held.value.text);
      }).pipe(Effect.ensuring(refresh(accountId, get))),
    oneAttempt,
  ),
);

/**
 * The read-back of a new card on "Geräte und Schlüssel" for an account whose card signs in: only now
 * does it count (`NotebookKeys.confirmCard`).
 */
export const confirmCard = Atom.family((accountId: string) =>
  runtime(accountId).fn<string>()(
    (typed, get) =>
      NotebookKeys.confirmCard(typed).pipe(
        mayRenew(accountId, get),
        Effect.ensuring(refresh(accountId, get)),
      ),
    oneAttempt,
  ),
);

/** What a new passkey can do for the notebook. */
export type NewPasskey = "opens" | "signs-in-only";

/** The passkey the student used in a prompt. */
export interface UsedPasskey {
  readonly credentialId: string;
  readonly can: NewPasskey;
}

/**
 * "Passkey hinzufügen": registers a passkey and, when it has PRF, a wrapper for it. An
 * authenticator that only says PRF works takes one more prompt for the output (recovery.md, 4).
 */
export const addPasskey = Atom.family((accountId: string) =>
  runtime(accountId).fn<void>()((_, get) =>
    Effect.gen(function* () {
      const store = yield* SessionStore.Service;
      const token = Option.flatMap(yield* store.current, (signed) => signed.token);

      if (Option.isNone(token)) return yield* NotebookKeys.Problem.make({ reason: "signed-out" });

      const added = yield* Account.addPasskey(token.value, yield* Device.PublicComputer);

      const output = yield* Passkeys.CreatedPrf.$match(added.prf, {
        Output: ({ output: bytes }) => Effect.succeedSome(Redacted.make(bytes)),
        Enabled: () => Account.passkeyOutput(added.credentialId),
        Unsupported: () => Effect.succeedNone,
      });

      if (Option.isSome(output)) {
        yield* NotebookKeys.addPasskeyWrapper(added.credentialId, output.value);
      }

      yield* refresh(accountId, get);

      return Option.isSome(output) ? ("opens" as const) : ("signs-in-only" as const);
    }),
  ),
);

/** "Als PDF sichern": the card as a PDF made on the device, dated today (`PdfFile.save`). */
export const cardPdf = Logging.runtime.fn(
  ({ text, signsIn }: { readonly text: Redacted.Redacted; readonly signsIn: boolean }, get) =>
    Effect.flatMap(DateTime.now, (now) =>
      PdfFile.save(get, CardPdf.fileName, CardPdf.document(text, Dates.day(now), signsIn)),
    ),
);

const store = Effect.fromOption(passwordManager, () => PasswordManager.Unavailable.make());

/**
 * "Im Passwortmanager sichern": the card as its own entry (`SavedCard.user`). Answers the entry's
 * name, and whether it landed. Where the platform doesn't say, the student fetches it once
 * (`checkSaved`).
 */
export const savePassword = Logging.runtime.fn((text: Redacted.Redacted) =>
  Effect.gen(function* () {
    const manager = yield* store;
    const user = SavedCard.user(text, Dates.day(yield* DateTime.now));

    yield* manager.save({ user, password: text }, SavedCard.title);

    return { user, landed: manager.tellsOutcome };
  }),
);

/**
 * "Notfallkarte holen" after a save: the entry the student chooses must hold this card. Answers
 * that entry's name, which an earlier save may have given it.
 */
export const checkSaved = Logging.runtime.fn((text: Redacted.Redacted) =>
  Effect.gen(function* () {
    const entry = yield* (yield* store).pick;

    if (!SavedCard.holds(entry, text)) return yield* SavedCard.Other.make();

    return entry.user;
  }),
);

/** "Aus dem Passwortmanager holen": the card in the entry the student chooses, for a code field. */
export const fetchCard = Logging.runtime.fn<void>()(() =>
  Effect.gen(function* () {
    const entry = yield* (yield* store).pick;

    return yield* Effect.fromOption(SavedCard.cardOf(entry), () => SavedCard.Other.make());
  }),
);
