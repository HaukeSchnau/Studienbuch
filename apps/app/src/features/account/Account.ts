import { Access } from "@stu/api/Access";
import { Accounts } from "@stu/api/Accounts";
import { Demo } from "@stu/api/Demo";
import { RecoveryCode } from "@stu/e2ee";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { AuthApi } from "../../infra/auth/AuthApi.ts";
import { PendingStep } from "../../infra/auth/PendingStep.ts";
import { SessionStore } from "../../infra/auth/SessionStore.ts";
import { Keychain } from "../../infra/keychain/Keychain.ts";
import { Passkeys } from "../../infra/passkeys/Passkeys.ts";
import { Forgetting } from "../../infra/runtime/Forgetting.ts";
import { NotebookKeys } from "../keys/NotebookKeys.ts";

// Signing up, in and out on this device. Signing in needs the network once; after that the device
// works on its own data, and an ended session only pauses sync until the same account signs in
// again (D27).

export * as Account from "./Account.ts";

/** Why something didn't work, in words a screen can show (`sentence`). */
export const Reason = Schema.Literals([
  "wrong-password",
  "invalid-email",
  "weak-password",
  "sign-up-closed",
  "reservation-refused",
  "wrong-code",
  "password-needed",
  "password-mismatch",
  "too-many-attempts",
  "offline",
  "server-error",
  "other-account",
  "not-this-account",
  "passkey-unknown",
  "passkey-unsupported",
  "passkey-registered",
  "passkey-none",
  "no-passkey-to-sign-in",
  "no-passkey-to-unlock",
  "passkey-no-biometrics",
  "passkey-failed",
  "not-fresh",
  "unknown-card",
  "not-this-accounts-card",
  "account-locked",
  "card-not-kept",
  "busy",
  "signed-out",
  "sign-out-failed",
  "no-personas",
  "sign-up-unanswered",
  "sign-up-missing",
  "confirm-unanswered",
  "not-confirmed",
  "reset-unanswered",
  "not-reset",
  "failed",
]);

export type Reason = typeof Reason.Type;

export class Problem extends Schema.TaggedError<Problem, { readonly brand: unique symbol }>()(
  "Account.Problem",
  { reason: Reason },
) {}

export const sentence: Record<Reason, string> = {
  "wrong-password":
    "E-Mail-Adresse oder Passwort stimmt nicht, oder du hast deine Adresse noch nicht bestätigt.",
  "invalid-email":
    "Diese E-Mail-Adresse sieht nicht richtig aus. Sie braucht ein @ und eine Domain wie schule.de.",
  "weak-password": `Dein Passwort braucht mindestens ${Accounts.minPasswordLength} Zeichen.`,
  "sign-up-closed": "Neue Konten gibt es bald mit dem Zugangscode deiner Schule.",
  "reservation-refused":
    "Das hat zu lange gedauert, du hast es zu oft versucht, oder der Zugangscode gilt nicht mehr. Warte kurz und gib ihn noch einmal ein. Klappt das nicht, frag deine Schule nach einem neuen.",
  // The server answers a wrong, spent and expired code alike, so an address without an account
  // can't be told apart. The sentence covers all three.
  "wrong-code": `Der Code stimmt nicht oder gilt nicht mehr. Nach fünf falschen Versuchen und nach ${Accounts.codeMinutes} Minuten brauchst du einen neuen.`,
  "password-needed":
    "Gib zum Bestätigen das Passwort ein, das du beim Konto erstellen gewählt hast.",
  "password-mismatch":
    "Das ist nicht das Passwort, das du beim Konto erstellen gewählt hast. Der Code gilt weiter.",
  "too-many-attempts": "Zu viele Versuche. Versuch es in einer Viertelstunde noch einmal.",
  offline: "Keine Verbindung zum Server. Zum Anmelden brauchst du einmal Internet.",
  "server-error": "Beim Server ist gerade etwas schiefgelaufen. Versuch es gleich noch einmal.",
  "other-account":
    "Auf diesem Gerät ist noch ein anderes Konto. Meldest du es ab, werden seine Einträge hier gelöscht, und was noch nicht übertragen ist, geht verloren. Melde dich deshalb zuerst mit diesem Konto an und warte, bis alles übertragen ist. Gehört es jemand anderem? Dann frag diese Person, bevor du es abmeldest.",
  "not-this-account":
    "Das gehört zu einem anderen Konto. Hier geht es nur mit dem Konto, mit dem du angemeldet bist.",
  "passkey-unknown":
    "Diesen Passkey kennt Studienbuch nicht mehr. Wenn du ihn entfernt hast, lösch ihn auch in deinem Passwort-Manager.",
  "passkey-unsupported": "Dieses Gerät kann hier keine Passkeys nutzen.",
  "passkey-registered": "Dieser Passkey gehört schon zu deinem Konto.",
  "passkey-none": "Auf diesem Gerät gibt es keinen Passkey für Studienbuch.",
  "no-passkey-to-sign-in":
    "Auf diesem Gerät gibt es keinen Passkey für Studienbuch. Nimm deine Notfallkarte. Hast du ein Konto mit E-Mail-Adresse, melde dich zuerst damit an.",
  "no-passkey-to-unlock":
    "Auf diesem Gerät gibt es keinen Passkey für Studienbuch. Nimm deine Notfallkarte, oder erstell eine auf einem Gerät, das dein Notizbuch noch öffnet.",
  "passkey-no-biometrics":
    "Für einen Passkey braucht dein Gerät Face ID oder Touch ID. Richte es in den Einstellungen ein.",
  "passkey-failed": "Mit dem Passkey hat es nicht geklappt. Versuch es noch einmal.",
  "not-fresh": "Melde dich kurz neu an, dann geht es weiter.",
  // The server knows no login of an email account's card, which opens the notebook only (ADR 0030),
  // and answers it like a replaced one. The sentence covers both, so nobody throws a good card away.
  "unknown-card":
    "Mit dieser Karte kannst du dich nicht anmelden. Hast du ein Konto mit E-Mail-Adresse? Dann melde dich zuerst damit an und öffne dein Notizbuch danach mit der Karte. Vielleicht hast du sie auch durch eine neue ersetzt. Wirf sie erst weg, wenn dein Notizbuch wieder offen ist.",
  "not-this-accounts-card":
    "Diese Karte gehört nicht zu diesem Konto, oder du hast sie durch eine neue ersetzt.",
  "account-locked":
    "Dein Konto ist gesperrt. Wende dich an deine Schule. Deine Einträge bleiben auf den Geräten, auf denen du angemeldet warst, auf einem öffentlichen Computer und in einem privaten Fenster aber nur, solange das Fenster offen ist und du es nicht neu lädst. Lösch dort nichts. Sie gleichen sich wieder ab, sobald dein Konto entsperrt ist und du dich dort wieder anmeldest.",
  "card-not-kept":
    "Dieses Gerät konnte deine Notfallkarte gerade nicht speichern. Ohne sie geht es nicht weiter. Versuch es noch einmal.",
  busy: "Auf diesem Gerät läuft schon eine Anmeldung. Warte, bis sie fertig ist.",
  "signed-out": "Du hast dich abgemeldet, bevor die Anmeldung fertig war. Melde dich neu an.",
  "sign-out-failed": "Abmelden hat nicht geklappt. Versuch es noch einmal.",
  "no-personas": "Dieser Server bietet keine Testkonten an.",
  "sign-up-unanswered":
    "Vom Server kam keine Antwort. Vielleicht ist dein Konto schon angelegt. Bestätige deinen neuen Passkey, dann geht es weiter.",
  "sign-up-missing": "Dein Konto wurde nicht angelegt. Versuch es noch einmal.",
  "confirm-unanswered":
    "Vom Server kam keine Antwort. Vielleicht ist deine E-Mail-Adresse schon bestätigt. Dann meldest du dich mit ihr und deinem Passwort an.",
  "not-confirmed":
    "Deine E-Mail-Adresse ist noch nicht bestätigt. Gib den Code aus der Mail noch einmal ein.",
  "reset-unanswered":
    "Dein neues Passwort ist vielleicht schon gespeichert. Versuch, dich damit anzumelden.",
  "not-reset":
    "Dein neues Passwort ist noch nicht gespeichert. Gib den Code aus der Mail noch einmal ein.",
  failed: "Das hat nicht geklappt. Versuch es noch einmal.",
};

const reasons = new Map<string, Reason>(
  Object.entries({
    INVALID_EMAIL_OR_PASSWORD: "wrong-password",
    // Better Auth checks a sign-up's address more strictly than `Accounts.Address`, and the app
    // sends no empty field.
    VALIDATION_ERROR: "invalid-email",
    INVALID_EMAIL: "invalid-email",
    PASSWORD_TOO_SHORT: "weak-password",
    EMAIL_PASSWORD_SIGN_UP_DISABLED: "sign-up-closed",
    [Access.reservationRefused]: "reservation-refused",
    INVALID_OTP: "wrong-code",
    PASSWORD_REQUIRED: "password-needed",
    RATE_LIMITED: "too-many-attempts",
    PASSKEY_NOT_FOUND: "passkey-unknown",
    AUTHENTICATION_FAILED: "passkey-failed",
    FAILED_TO_VERIFY_REGISTRATION: "passkey-failed",
    CHALLENGE_NOT_FOUND: "passkey-failed",
    SESSION_NOT_FRESH: "not-fresh",
    [Accounts.unknownCard]: "unknown-card",
    [Accounts.locked]: "account-locked",
  } satisfies Record<string, Reason>),
);

const problem = (error: AuthApi.Refused | AuthApi.Unreachable | AuthApi.ServerFailed) =>
  Problem.make({
    reason:
      error._tag === "AuthApi.Unreachable"
        ? "offline"
        : error._tag === "AuthApi.ServerFailed"
          ? "server-error"
          : (reasons.get(error.code) ?? "failed"),
  });

/**
 * A request without an answer may have done its work on the server, so its retry may not work the
 * same. `reason` names that for the screen, which then offers the way that works either way.
 */
const orUnanswered =
  (reason: Reason) => (error: AuthApi.Refused | AuthApi.Unreachable | AuthApi.ServerFailed) =>
    error._tag === "AuthApi.Refused" ? problem(error) : Problem.make({ reason });

/** `problem`, with `from` read as `to`, which it means in the caller's step. */
const reading = (from: Reason, to: Reason) => (found: Problem) =>
  found.reason === from ? Problem.make({ reason: to }) : found;

const passkeyReasons: Record<Passkeys.Failed["reason"], Reason> = {
  unsupported: "passkey-unsupported",
  "already-registered": "passkey-registered",
  "no-passkey": "passkey-none",
  "no-biometrics": "passkey-no-biometrics",
  failed: "passkey-failed",
};

const passkeyProblem = (error: Passkeys.Failed) =>
  Problem.make({ reason: passkeyReasons[error.reason] });

/**
 * Refuses a new session while the device still holds another account whose session ended: its
 * database may hold changes that never reached the server, so that account signs out first. One
 * held at its school's end takes no session at all, not even a late one of its own.
 */
const refuseOther = (
  held: Option.Option<SessionStore.Signed>,
  signedIn: AuthApi.SignedIn,
): Effect.Effect<void, Problem> =>
  Option.exists(held, (signed) => signed.schoolEnded || signed.accountId !== signedIn.accountId)
    ? Effect.fail(Problem.make({ reason: "other-account" }))
    : Effect.void;

/** Ends a session the device didn't keep, so it doesn't wait on the server for 90 days. */
const endUnkept = (signedIn: AuthApi.SignedIn) =>
  Effect.flatMap(AuthApi.Service, (api) => Effect.ignore(api.signOut(signedIn.token)));

/** `refuseOther` before the session is kept, so a screen can say it early. */
const refuseOtherAccount = Effect.fn("Account.refuseOtherAccount")(function* (
  signedIn: AuthApi.SignedIn,
) {
  const store = yield* SessionStore.Service;

  yield* refuseOther(yield* store.current, signedIn).pipe(
    Effect.tapError(() => endUnkept(signedIn)),
  );
});

/** Refuses a sign-up while the device holds an account, before anything leaves the device. */
const refuseAnyAccount = Effect.flatMap(SessionStore.Service, (store) =>
  Effect.flatMap(store.current, (current) =>
    Option.isSome(current) ? Effect.fail(Problem.make({ reason: "other-account" })) : Effect.void,
  ),
);

/**
 * What a session needs on the device before the device keeps it (`hold`), and the way to take it
 * back (`drop`) when the device then keeps no session for an account it didn't hold: no sign-out
 * would ever find it there.
 */
interface Holding<R> {
  readonly hold: (publicComputer: boolean) => Effect.Effect<void, Problem, R>;
  readonly drop: (publicComputer: boolean) => Effect.Effect<void, never, R>;
}

const holdingNothing: Holding<never> = { hold: () => Effect.void, drop: () => Effect.void };

/** The generation an attempt began in (`attempt`), which `keep` checks. */
const Began = Context.Reference<Option.Option<number>>("Account.Began", {
  defaultValue: () => Option.none(),
});

/** The account's session that `signedIn` replaces on this device, as a sign-in to confirm does. */
const replacedBy = (held: Option.Option<SessionStore.Signed>, signedIn: AuthApi.SignedIn) =>
  held.pipe(
    Option.filter((signed) => signed.accountId === signedIn.accountId),
    Option.flatMap((signed) => signed.token),
    Option.filter((token) => Redacted.value(token) !== Redacted.value(signedIn.token)),
  );

/**
 * Keeps a new session in the turn that installs sessions (`Forgetting.Service`), after any sign-out
 * under way or left unfinished, and ends the one it replaced, so "Geräte" lists a device once. That
 * turn refuses another account, and an attempt a sign-out superseded; it fixes where the session
 * goes (`SessionStore.publicComputerFor`). A caller ends the new one when this fails (`endUnkept`).
 */
const keep = Effect.fn("Account.keep")(function* <R = never>(
  signedIn: AuthApi.SignedIn,
  chosen: boolean,
  demo = false,
  holding: Holding<R> = holdingNothing,
) {
  const store = yield* SessionStore.Service;
  const forgetting = yield* Forgetting.Service;
  const api = yield* AuthApi.Service;
  const failed = () => Effect.fail(Problem.make({ reason: "failed" }));

  const install = Effect.gen(function* () {
    const { generation } = yield* SubscriptionRef.get(store.attempt);

    if (Option.exists(yield* Began, (began) => began !== generation)) {
      return yield* Problem.make({ reason: "signed-out" });
    }

    const held = yield* store.current;
    const publicComputer = SessionStore.publicComputerFor(held, signedIn.accountId, chosen);

    yield* refuseOther(held, signedIn);

    // Before the session is kept, so that no restart finds the word beside the new one.
    yield* NotebookKeys.endWord.pipe(
      Effect.provide(Keychain.accountSecrets(signedIn.accountId)),
      Effect.catchTags({ "DeviceSecrets.SecretsUnavailable": failed }),
    );

    yield* Effect.andThen(
      holding.hold(publicComputer),
      store.signedIn({ ...signedIn, demo }, publicComputer),
    ).pipe(
      Effect.onError(() => (Option.isNone(held) ? holding.drop(publicComputer) : Effect.void)),
    );

    return replacedBy(held, signedIn);
  });

  const replaced = yield* forgetting
    .keep(install)
    .pipe(Effect.catchTags({ "Forgetting.Unfinished": failed, "Keychain.Unavailable": failed }));

  // The device forgot its token, so a failed sign-out leaves the session to expire.
  if (Option.isSome(replaced)) {
    yield* Effect.ignore(api.signOut(replaced.value, signedIn.token));
  }
});

export const signIn = Effect.fn("Account.signIn")(function* (
  email: string,
  password: string,
  publicComputer: boolean,
) {
  const api = yield* AuthApi.Service;
  const signedIn = yield* api.signIn(email.trim(), password).pipe(Effect.mapError(problem));

  yield* keep(signedIn, publicComputer, Demo.isDemoSignIn(email, signedIn.accountId)).pipe(
    Effect.tapError(() => endUnkept(signedIn)),
  );
});

/**
 * "Anmelden als Lena": a session of the persona's account without a password, which development and
 * preview servers hand out. The device keeps it as a demo account's only when the server answered
 * with that persona's fixed account, so a server can't plant a key it knows on another (ADR 0027).
 */
export const signInAsPersona = Effect.fn("Account.signInAsPersona")(function* (
  persona: Demo.Persona,
  publicComputer: boolean,
) {
  const api = yield* AuthApi.Service;
  const noPersonas = () => Effect.fail(Problem.make({ reason: "no-personas" }));

  const signedIn = yield* api.personaSignIn(persona).pipe(
    Effect.catchTags({
      "AuthApi.Unreachable": () => Effect.fail(Problem.make({ reason: "offline" })),
      "Demo.Unavailable": noPersonas,
      "Demo.NotSeeded": noPersonas,
      "Demo.Locked": () => Effect.fail(Problem.make({ reason: "account-locked" })),
    }),
  );

  if (signedIn.accountId !== Demo.accounts[persona]) {
    yield* endUnkept(signedIn);

    return yield* Problem.make({ reason: "failed" });
  }

  yield* keep(signedIn, publicComputer, true).pipe(Effect.tapError(() => endUnkept(signedIn)));
});

/**
 * Creates the account with a code's reservation. A code goes to `email`, and `confirmEmail` signs
 * the device in with it, setting the password and admitting the account to the code's school.
 */
export const signUp = Effect.fn("Account.signUp")(function* (
  email: string,
  password: string,
  reservation: Access.Reservation,
) {
  const api = yield* AuthApi.Service;

  yield* checkAddress(email);
  yield* api
    .signUp(email.trim(), password, Option.some(reservation.token))
    .pipe(Effect.mapError(problem));

  yield* waitForCode(
    Option.some({
      email: email.trim(),
      reservation,
      password: Option.some(Redacted.make(password)),
    }),
  );
});

// Said before the server is asked, which answers a reset request for no address as for any.
const checkAddress = (email: string) =>
  Accounts.isAddress(email.trim())
    ? Effect.void
    : Effect.fail(Problem.make({ reason: "invalid-email" }));

export const sendCode = Effect.fn("Account.sendCode")(function* (email: string) {
  const api = yield* AuthApi.Service;

  yield* api.sendCode(email.trim()).pipe(Effect.mapError(problem));
});

/** The signed-in account's address. None without one, or once the server ended the session. */
export const ownAddress = Effect.fn("Account.ownAddress")(function* (token: Redacted.Redacted) {
  return yield* (yield* AuthApi.Service)
    .address(token)
    .pipe(
      Effect.catchTags({ "AuthApi.Refused": () => Effect.succeedNone }),
      Effect.mapError(problem),
    );
});

/** Mails a reset code to `email` if it has an account. The answer doesn't say whether it has. */
export const requestPasswordReset = Effect.fn("Account.requestPasswordReset")(function* (
  email: string,
) {
  const api = yield* AuthApi.Service;

  yield* checkAddress(email);
  yield* api.requestPasswordReset(email.trim()).pipe(Effect.mapError(problem));
});

/**
 * Sets a new password with the mailed code, then signs this device in with it. The code alone
 * signs nobody in, and the notebook stays locked on a new device until a passkey or the
 * Notfallkarte opens it. Without an answer the code may be spent, and after the reset it is, so
 * the screen offers `signInAfterReset` instead ("reset-unanswered").
 */
export const resetPassword = Effect.fn("Account.resetPassword")(function* (
  email: string,
  code: string,
  password: string,
  publicComputer: boolean,
) {
  const api = yield* AuthApi.Service;

  yield* api
    .resetPassword(email.trim(), code.replaceAll(/\D/gu, ""), password)
    .pipe(Effect.mapError(orUnanswered("reset-unanswered")));

  // A sign-out that took over from this attempt forgot it, and the screen with it.
  yield* signIn(email, password, publicComputer).pipe(
    Effect.mapError((found) =>
      found.reason === "signed-out" ? found : Problem.make({ reason: "reset-unanswered" }),
    ),
  );
});

/**
 * Signs in with the new password of a reset whose answer never came. A wrong password means the
 * reset didn't happen, and its code may still set it ("not-reset").
 */
export const signInAfterReset = Effect.fn("Account.signInAfterReset")(function* (
  email: string,
  password: string,
  publicComputer: boolean,
) {
  yield* signIn(email, password, publicComputer).pipe(
    Effect.mapError(reading("wrong-password", "not-reset")),
  );
});

/** A confirmed address and its new session, waiting for the passkey offer before `keep`. */
export interface Confirmed {
  readonly email: string;
  readonly signedIn: AuthApi.SignedIn;
}

/**
 * The sign-up waiting for its code and the confirmed session waiting for its passkey offer.
 * `finish` and `leave` take turns through `guard`, so a back press during the offer never ends a
 * session the device is keeping.
 */
export class Confirmations extends Context.Service<
  Confirmations,
  {
    readonly current: SubscriptionRef.SubscriptionRef<Option.Option<Confirmed>>;
    readonly guard: Semaphore.Semaphore;
    /** Changed only through `waitForCode`, which keeps it on the device. */
    readonly signingUp: SubscriptionRef.SubscriptionRef<Option.Option<SigningUp>>;
    /** A card-first sign-up's card, until its session is kept (`signUpWithCard`). */
    readonly newCard: Ref.Ref<Option.Option<NewCard>>;
    /**
     * A passkey sign-up whose card the device couldn't hold, so a retry keeps its account rather
     * than making another. It lives in this run only: after a restart the passkey signs in.
     */
    readonly newPasskeyAccount: Ref.Ref<Option.Option<PasskeyAccount>>;
    /**
     * The passkey sign-up whose answer never came, which may already have made its account. The
     * next passkey sign-up signs in with it first (`passkeyAccount`). It lives in this run only:
     * after a restart "Mit Passkey anmelden" reaches that account.
     */
    readonly unansweredPasskey: SubscriptionRef.SubscriptionRef<Option.Option<UnansweredPasskey>>;
  }
>()("@stu/app/features/account/Account/Confirmations") {}

/** A passkey sign-up's new passkey, and the reservation whose school its account may have joined. */
export interface UnansweredPasskey {
  readonly credentialId: string;
  readonly reservation: Access.Reservation;
}

/**
 * Runs a sign-in, a sign-up or an account's confirmation as the device's one attempt
 * (`SessionStore.attempt`). Another one meanwhile is refused, never queued, and the screens offer
 * none, nor the "Öffentlicher Computer" choice, which the attempt read when it started.
 */
export const attempt = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flatMap(SessionStore.Service, (store) =>
    Effect.acquireUseRelease(
      SubscriptionRef.modify(store.attempt, (now) =>
        now.running
          ? [Option.none<number>(), now]
          : [Option.some(now.generation), { ...now, running: true }],
      ),
      (began): Effect.Effect<A, E | Problem, R> =>
        Option.isSome(began)
          ? Effect.provideService(effect, Began, began)
          : Effect.fail(Problem.make({ reason: "busy" })),
      Option.match({
        onNone: () => Effect.void,
        onSome: (generation) => endAttempt(store, generation),
      }),
    ),
  );

/**
 * `attempt` on a device that holds its account already, as "Kurz bestätigen" and "Notizbuch
 * entsperren" sign in again. What refuses "Anmelden" has another cause here, so it gets a reason, and
 * with it a sentence, of its own.
 */
export const attemptHere = <A, E, R>(effect: Effect.Effect<A, E | Problem, R>) => {
  const here = new Map<Reason, Reason>([
    ["other-account", "not-this-account"],
    ["unknown-card", "not-this-accounts-card"],
  ]);

  return attempt(effect).pipe(
    Effect.mapError((error) =>
      isProblem(error) ? Problem.make({ reason: here.get(error.reason) ?? error.reason }) : error,
    ),
  );
};

/**
 * The way left on a device without a passkey, for the two screens that have one: elsewhere
 * "passkey-none" says only that there is none.
 */
export const withoutPasskey =
  (step: "sign-in" | "unlock") =>
  (reason: Reason): Reason =>
    reason === "passkey-none" ? `no-passkey-to-${step}` : reason;

const isProblem = Schema.is(Problem);

/**
 * Runs a sign-out as the device's attempt in place of one under way, which may wait on a server
 * that never answers. That one runs on, and its sign-in keeps no session (`keep`).
 */
const supersede = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flatMap(SessionStore.Service, (store) =>
    Effect.acquireUseRelease(
      SubscriptionRef.modify(store.attempt, (now) => {
        const generation = now.generation + 1;

        return [generation, { running: true, generation }] as const;
      }),
      () => effect,
      (generation) => endAttempt(store, generation),
    ),
  );

/** Ends the attempt of `generation`, unless a sign-out took over from it. */
const endAttempt = (store: SessionStore.Service["Service"], generation: number) =>
  SubscriptionRef.update(store.attempt, (now) =>
    now.generation === generation ? { ...now, running: false } : now,
  );

/**
 * A sign-up waiting for its address's code. The device keeps address and reservation, so a
 * reload or a restart comes back to the code. The password stays in this run's memory only: after
 * a restart the code screen asks for it again.
 */
export interface SigningUp {
  readonly email: string;
  readonly reservation: Access.Reservation;
  readonly password: Option.Option<Redacted.Redacted>;
}

const Kept = Schema.Struct({ email: Schema.String, reservation: Access.Reservation }).pipe(
  Schema.toCodecJson,
  Schema.fromJsonString,
);

const decodeKept = Schema.decodeEffect(Kept);
const encodeKept = Schema.encodeEffect(Kept);

/**
 * The sign-up an earlier run kept, unless its reservation expired: then nothing could confirm it,
 * and it goes. So does an entry that doesn't parse, which only another build could have written.
 */
const restore = Effect.gen(function* () {
  const store = yield* PendingStep.Store;
  const text = yield* store.get("sign-up").pipe(Effect.orElseSucceed(() => Option.none<string>()));

  if (Option.isNone(text)) return Option.none<SigningUp>();

  const live = yield* decodeKept(text.value).pipe(
    Effect.flatMap((kept) =>
      Effect.map(DateTime.isFuture(kept.reservation.expiresAt), (future) =>
        future ? Option.some(kept) : Option.none(),
      ),
    ),
    Effect.catchTags({ SchemaError: () => Effect.succeedNone }),
  );

  if (Option.isNone(live)) yield* Effect.ignore(store.remove("sign-up"));

  return Option.map(live, (kept): SigningUp => ({ ...kept, password: Option.none() }));
});

export const confirmations = Layer.effect(Confirmations)(
  Effect.all(
    {
      current: SubscriptionRef.make(Option.none<Confirmed>()),
      guard: Semaphore.make(1),
      signingUp: Effect.flatMap(restore, SubscriptionRef.make),
      newCard: Ref.make(Option.none<NewCard>()),
      newPasskeyAccount: Ref.make(Option.none<PasskeyAccount>()),
      unansweredPasskey: SubscriptionRef.make(Option.none<UnansweredPasskey>()),
    },
    { concurrency: 1 },
  ),
);

/** Sets the sign-up waiting for its code, and keeps it on the device without its password. */
const waitForCode = Effect.fn("Account.waitForCode")(function* (next: Option.Option<SigningUp>) {
  const store = yield* PendingStep.Store;
  const { signingUp } = yield* Confirmations;

  // A store that refuses costs only the way back after a restart; this run holds it in memory.
  yield* Effect.ignore(
    Option.match(next, {
      onNone: () => store.remove("sign-up"),
      onSome: ({ email, reservation }) =>
        Effect.flatMap(encodeKept({ email, reservation }), (text) => store.set("sign-up", text)),
    }),
  );

  yield* SubscriptionRef.set(signingUp, next);
});

/** Ends the sign-up waiting for its code ("Abbrechen"). The address stays unconfirmed. */
export const cancelSignUp = waitForCode(Option.none());

/**
 * Confirms the address with its code and the password: the one this run signed up with or, after
 * a restart, `password` as typed again, which must be the one this sign-up chose (D88).
 * The sign-up's reservation admits the account to the code's school. The new session waits for
 * `finish`, so a passkey can come first.
 */
export const confirmEmail = Effect.fn("Account.confirmEmail")(function* (
  email: string,
  code: string,
  password: Option.Option<string> = Option.none(),
) {
  const api = yield* AuthApi.Service;
  const { pending, known } = yield* signUpFor(email, password);

  // Without an answer the code may be spent and the address confirmed, so the screen offers
  // `confirmBySignIn` instead.
  const signedIn = yield* api
    .confirmEmail(
      email.trim(),
      code.replaceAll(/\s/gu, ""),
      known,
      Option.map(pending, (waiting) => waiting.reservation.token),
    )
    .pipe(
      Effect.mapError(orUnanswered("confirm-unanswered")),
      Effect.mapError(reading("wrong-password", "password-mismatch")),
    );

  yield* waitForOffer(email, signedIn);
});

/**
 * Signs in with the address and the sign-up's password after a confirmation whose answer never
 * came: only a confirmed address takes that password. The session then waits for `finish`, as the
 * confirmation's would. A wrong password means the address isn't confirmed ("not-confirmed").
 */
export const confirmBySignIn = Effect.fn("Account.confirmBySignIn")(function* (
  email: string,
  password: Option.Option<string> = Option.none(),
) {
  const api = yield* AuthApi.Service;
  const { known } = yield* signUpFor(email, password);

  const signedIn = yield* api
    .signIn(email.trim(), Redacted.value(known))
    .pipe(Effect.mapError(problem), Effect.mapError(reading("wrong-password", "not-confirmed")));

  yield* waitForOffer(email, signedIn);
});

/**
 * The sign-up waiting for `email`'s code, and the password that confirms it: the one this run
 * signed up with or, after a restart, `typed`.
 */
const signUpFor = Effect.fn("Account.signUpFor")(function* (
  email: string,
  typed: Option.Option<string>,
) {
  const { signingUp } = yield* Confirmations;

  const pending = Option.filter(yield* SubscriptionRef.get(signingUp), (waiting) =>
    sameAddress(waiting.email, email),
  );

  const known = Option.isSome(typed)
    ? Option.some(Redacted.make(typed.value))
    : Option.flatMap(pending, (waiting) => waiting.password);

  if (Option.isNone(known)) return yield* Problem.make({ reason: "password-needed" });

  return { pending, known: known.value };
});

/** Hands the session of a confirmed address to the passkey offer, in place of its sign-up. */
const waitForOffer = Effect.fn("Account.waitForOffer")(function* (
  email: string,
  signedIn: AuthApi.SignedIn,
) {
  const { current, guard } = yield* Confirmations;

  // Said here, on the code screen, rather than after the passkey offer.
  yield* refuseOtherAccount(signedIn);

  yield* SubscriptionRef.set(current, Option.some({ email: email.trim(), signedIn })).pipe(
    Semaphore.withPermit(guard),
  );

  // Only now, so the code screen always has the sign-up or its confirmed session to show.
  yield* waitForCode(Option.none());
});

const sameAddress = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The confirmed session waiting for its passkey offer, if it belongs to `email`. */
export const confirmedFor = (pending: Option.Option<Confirmed>, email: string) =>
  Option.filter(pending, (confirmed) => sameAddress(confirmed.email, email));

/**
 * Signs the device in with the session that confirmed `email`, adding a passkey first when
 * `withPasskey`. Refuses when the waiting session belongs to another address, so a shared device
 * never signs in as, or adds a passkey for, the person who confirmed before.
 */
export const finish = Effect.fn("Account.finish")(function* (
  email: string,
  withPasskey: boolean,
  publicComputer: boolean,
) {
  const { current, guard } = yield* Confirmations;

  return yield* Effect.gen(function* () {
    const confirmed = yield* Effect.fromOption(
      confirmedFor(yield* SubscriptionRef.get(current), email),
    ).pipe(Effect.mapError(() => Problem.make({ reason: "failed" })));

    const added = withPasskey
      ? Option.some(yield* addPasskey(confirmed.signedIn.token, publicComputer))
      : Option.none<{ readonly credentialId: string; readonly prf: Passkeys.CreatedPrf }>();

    yield* keep(confirmed.signedIn, publicComputer);
    yield* SubscriptionRef.set(current, Option.none());

    // A PRF output from the registration waits for the notebook's key, which starts in the tabs.
    return Option.map(added, ({ credentialId, prf }): PasskeyUsed => ({
      accountId: confirmed.signedIn.accountId,
      credentialId,
      prf: prf._tag === "Output" ? Option.some(Redacted.make(prf.output)) : Option.none(),
    }));
  }).pipe(Semaphore.withPermit(guard));
});

/**
 * Settles the session that confirmed `email` when its screen goes and nobody finished it: the
 * device keeps it, as "Später" does. A public computer ends it, so the next person there finds
 * nobody signed in. It waits for a `finish` under way.
 */
export const leave = Effect.fn("Account.leave")(function* (email: string, publicComputer: boolean) {
  const api = yield* AuthApi.Service;
  const { current, guard } = yield* Confirmations;

  yield* Effect.gen(function* () {
    const unfinished = confirmedFor(yield* SubscriptionRef.get(current), email);

    if (Option.isNone(unfinished)) return;

    const { signedIn } = unfinished.value;
    const end = Effect.ignore(api.signOut(signedIn.token));

    if (publicComputer) {
      yield* SubscriptionRef.set(current, Option.none());
      yield* end;

      return;
    }

    // Kept before it leaves `current`, so the screen behind never shows a signed-out step. A
    // session the device can't keep ends on the server too.
    yield* keep(signedIn, false).pipe(Effect.catchTags({ "Account.Problem": () => end }));
    yield* SubscriptionRef.set(current, Option.none());
  }).pipe(Semaphore.withPermit(guard));
});

/**
 * A Notfallkarte for an account's key state: a new account's, which the card step shows
 * (`unsaved`), or one that signed in.
 */
export interface OfferedCard extends NotebookKeys.CardIn {
  readonly accountId: string;
  /** The session the card came with. It is stored after the card was handed over (`keep`). */
  readonly token: Redacted.Redacted;
}

/**
 * Hands a card in memory to the account's key status (`Offered.card`). A sign-in whose session
 * isn't kept takes back the card it handed, and only that one.
 */
export interface Offer {
  readonly give: (card: OfferedCard) => Effect.Effect<void>;
  readonly withdraw: (card: OfferedCard) => Effect.Effect<void>;
}

/**
 * Keeps a session that came with a card, which goes where the session goes. A device that keeps
 * its session first holds the card in the account's secrets, so no restart finds the account
 * without it, and keeps nothing if it can't (`card-not-kept`). `offer` tells the account's key
 * status, and is the only copy on a public computer.
 */
const keepWithCard = Effect.fn("Account.keepWithCard")(function* (
  signedIn: AuthApi.SignedIn,
  cardIn: NotebookKeys.CardIn,
  chosen: boolean,
  offer: Offer,
) {
  const { accountId, token } = signedIn;
  const card: OfferedCard = { ...cardIn, accountId, token };
  const secrets = Keychain.accountSecrets(accountId);

  const hold = (publicComputer: boolean) =>
    Effect.andThen(
      publicComputer
        ? Effect.void
        : NotebookKeys.holdCard(card).pipe(
            Effect.provide(secrets),
            Effect.catchTags({ "DeviceSecrets.SecretsUnavailable": () => cardNotKept }),
          ),
      offer.give(card),
    );

  const drop = (publicComputer: boolean) =>
    publicComputer
      ? Effect.void
      : NotebookKeys.withdrawCard(card.code).pipe(
          Effect.provide(secrets),
          Effect.catchTags({
            "DeviceSecrets.SecretsUnavailable": (error) =>
              Effect.logWarning("A card stays for an account this device doesn't hold", error),
          }),
        );

  yield* keep(signedIn, chosen, false, { hold, drop }).pipe(
    Effect.onError(() => offer.withdraw(card)),
  );
});

const cardNotKept = Effect.fail(Problem.make({ reason: "card-not-kept" }));

/** A card-first sign-up's card, with the reservation (`Access.Reservation.token`) it is for. */
export interface NewCard {
  readonly reservation: string;
  readonly code: Redacted.Redacted<Uint8Array>;
}

/**
 * Creates an account without an address whose Notfallkarte signs up, on a device without
 * passkeys. A retry after a lost answer with the same reservation sends the same card, so it
 * reaches the account the first try made. Another reservation, maybe another student's on a shared
 * device, gets a card of its own, and a restart forgets both (ADR 0030).
 */
export const signUpWithCard = Effect.fn("Account.signUpWithCard")(function* (
  reservation: Access.Reservation,
  publicComputer: boolean,
  offer: Offer,
) {
  const api = yield* AuthApi.Service;
  const { newCard } = yield* Confirmations;

  yield* refuseAnyAccount;

  const earlier = Option.filter(
    yield* Ref.get(newCard),
    (made) => made.reservation === reservation.token,
  );

  const code = Option.isSome(earlier) ? earlier.value.code : (yield* RecoveryCode.generate).bytes;

  yield* Ref.set(newCard, Option.some({ reservation: reservation.token, code }));

  const signedIn = yield* api
    .cardSignUp(yield* NotebookKeys.cardLogin(code), reservation.token)
    .pipe(Effect.mapError(problem));

  yield* keepWithCard(
    signedIn,
    { code, endsAtSaved: false, unsaved: true },
    publicComputer,
    offer,
  ).pipe(Effect.onError(() => endUnkept(signedIn)));

  yield* Ref.set(newCard, Option.none());
});

/** A passkey sign-up's new account and its card, until the device keeps them. */
export interface PasskeyAccount {
  readonly signedIn: AuthApi.SignedIn;
  readonly code: Redacted.Redacted<Uint8Array>;
  readonly used: PasskeyUsed;
}

/**
 * The passkey prompt that makes the account, and the account's new card. After a sign-up whose
 * answer never came, the prompt signs in with that sign-up's passkey instead.
 */
const passkeyAccount = Effect.fn("Account.passkeyAccount")(function* (
  reservation: Access.Reservation,
) {
  const { unansweredPasskey } = yield* Confirmations;

  yield* refuseAnyAccount;

  const unanswered = yield* SubscriptionRef.get(unansweredPasskey);

  const { signedIn, used } = Option.isSome(unanswered)
    ? yield* findWithPasskey(unanswered.value.credentialId)
    : yield* createWithPasskey(reservation);

  const { bytes: code } = yield* RecoveryCode.generate;

  return { signedIn, code, used } satisfies PasskeyAccount;
});

/**
 * Makes the account with a new passkey. Without an answer the account may exist and the code's
 * use be spent, so the passkey waits in `unansweredPasskey` for the next try.
 */
const createWithPasskey = Effect.fn("Account.createWithPasskey")(function* (
  reservation: Access.Reservation,
) {
  const api = yield* AuthApi.Service;
  const passkeys = yield* Passkeys.Authenticator;
  const { unansweredPasskey } = yield* Confirmations;

  const { options, challenge } = yield* api
    .passkeySignUpOptions(reservation.token)
    .pipe(Effect.mapError(problem));

  const created = yield* passkeys
    .create(options)
    .pipe(
      Effect.catchTags({ "Passkeys.Failed": (error) => error.pipe(passkeyProblem, Effect.fail) }),
    );

  const unanswered = Effect.andThen(
    SubscriptionRef.set(
      unansweredPasskey,
      Option.some({ credentialId: created.credential.id, reservation }),
    ),
    Effect.fail(Problem.make({ reason: "sign-up-unanswered" })),
  );

  const signedIn = yield* api.passkeySignUp(reservation.token, challenge, created.credential).pipe(
    Effect.catchTags({
      "AuthApi.Refused": (error) => Effect.fail(problem(error)),
      "AuthApi.Unreachable": () => unanswered,
      "AuthApi.ServerFailed": () => unanswered,
    }),
  );

  return {
    signedIn,
    used: {
      accountId: signedIn.accountId,
      credentialId: created.credential.id,
      prf:
        created.prf._tag === "Output"
          ? Option.some(Redacted.make(created.prf.output))
          : Option.none(),
    },
  };
});

/**
 * Signs in with the passkey of a sign-up whose answer never came, and with no other, so the student
 * lands in the account that sign-up made. A server that doesn't know the passkey made none, and the
 * next try makes it with the same code ("sign-up-missing").
 */
const findWithPasskey = Effect.fn("Account.findWithPasskey")(function* (credentialId: string) {
  const api = yield* AuthApi.Service;
  const passkeys = yield* Passkeys.Authenticator;
  const { unansweredPasskey } = yield* Confirmations;
  const settled = SubscriptionRef.set(unansweredPasskey, Option.none());

  const { options, challenge } = yield* api.passkeySignInOptions.pipe(Effect.mapError(problem));

  const asserted = yield* passkeys
    .get(onlyPasskey(options, credentialId))
    .pipe(
      Effect.catchTags({ "Passkeys.Failed": (error) => error.pipe(passkeyProblem, Effect.fail) }),
    );

  const signedIn = yield* api.passkeySignIn(challenge, asserted.credential).pipe(
    Effect.catchTags({
      "AuthApi.Refused": (error) =>
        error.code === "PASSKEY_NOT_FOUND"
          ? Effect.andThen(settled, Effect.fail(Problem.make({ reason: "sign-up-missing" })))
          : Effect.fail(problem(error)),
      "AuthApi.Unreachable": (error) => Effect.fail(problem(error)),
      "AuthApi.ServerFailed": (error) => Effect.fail(problem(error)),
    }),
  );

  yield* settled;

  return {
    signedIn,
    used: {
      accountId: signedIn.accountId,
      credentialId,
      prf: Option.map(asserted.prf, (bytes) => Redacted.make(bytes)),
    },
  };
});

/** Request options that only the passkey `credentialId` can answer. */
const onlyPasskey = (
  options: AuthApi.RequestOptions,
  credentialId: string,
): AuthApi.RequestOptions => ({
  ...options,
  allowCredentials: [{ id: credentialId, type: "public-key" }],
});

/**
 * Creates an account without an address with a passkey, in one prompt, and gives it a new
 * Notfallkarte as its way back. The card needs no stage, as it is no way in until its wrapper
 * reaches the server. A retry keeps the account whose card the device couldn't hold, and finds the
 * one a lost answer made (`passkeyAccount`). The PRF output waits for the notebook's key.
 */
export const signUpWithPasskey = Effect.fn("Account.signUpWithPasskey")(function* (
  reservation: Access.Reservation,
  offer: Offer,
) {
  const { newPasskeyAccount } = yield* Confirmations;
  const earlier = yield* Ref.get(newPasskeyAccount);
  const made = Option.isSome(earlier) ? earlier.value : yield* passkeyAccount(reservation);

  yield* Ref.set(newPasskeyAccount, Option.some(made));

  // A passkey stays on this device, so this is never a public computer (`Account.addPasskey`).
  yield* keepWithCard(
    made.signedIn,
    { code: made.code, endsAtSaved: true, unsaved: true },
    false,
    offer,
  );

  yield* Ref.set(newPasskeyAccount, Option.none());

  return made.used;
});

/**
 * "Mit Notfallkarte anmelden", for an account that signed up without an address. A typo stops
 * before anything leaves the device. The card then goes to the account's key state, which opens the
 * notebook with it, or gives the account's first key its wrapper (`NotebookKeys.settle`). Answers
 * the account.
 */
export const signInWithCard = Effect.fn("Account.signInWithCard")(function* (
  typed: string,
  publicComputer: boolean,
  offer: Offer,
) {
  const api = yield* AuthApi.Service;
  const code = yield* NotebookKeys.typedCard(typed);

  const signedIn = yield* api
    .cardSignIn(yield* NotebookKeys.cardLogin(code))
    .pipe(Effect.mapError(problem));

  yield* keepWithCard(
    signedIn,
    { code, endsAtSaved: false, unsaved: false },
    publicComputer,
    offer,
  ).pipe(Effect.onError(() => endUnkept(signedIn)));

  return signedIn.accountId;
});

/** A passkey ceremony's result: the passkey, and its PRF output, which stays on the device. */
export interface PasskeyUsed {
  readonly accountId: string;
  readonly credentialId: string;
  readonly prf: Option.Option<Redacted.Redacted<Uint8Array>>;
}

/**
 * Signs in with any passkey of this server. The PRF output stays on the device for the notebook's
 * unlock (recovery.md, section 2).
 */
export const signInWithPasskey = Effect.fn("Account.signInWithPasskey")(function* (
  publicComputer: boolean,
) {
  const api = yield* AuthApi.Service;
  const passkeys = yield* Passkeys.Authenticator;

  const { options, challenge } = yield* api.passkeySignInOptions.pipe(Effect.mapError(problem));

  const asserted = yield* passkeys
    .get(options)
    .pipe(
      Effect.catchTags({ "Passkeys.Failed": (error) => error.pipe(passkeyProblem, Effect.fail) }),
    );

  const signedIn = yield* api
    .passkeySignIn(challenge, asserted.credential)
    .pipe(Effect.mapError(problem));

  yield* keep(signedIn, publicComputer).pipe(Effect.tapError(() => endUnkept(signedIn)));

  return {
    accountId: signedIn.accountId,
    credentialId: asserted.credential.id,
    prf: Option.map(asserted.prf, (bytes) => Redacted.make(bytes)),
  } satisfies PasskeyUsed;
});

/**
 * Adds a passkey to the account of a session at most `Keys.freshSignInMinutes` old, and says what
 * it can do for the notebook's unlock. On a public computer it goes on the student's phone or a
 * security key: one this computer kept, as Windows Hello or a password manager would, would sign
 * the next person here in as the student and open the notebook.
 */
export const addPasskey = Effect.fn("Account.addPasskey")(function* (
  token: Redacted.Redacted,
  publicComputer: boolean,
) {
  const api = yield* AuthApi.Service;
  const passkeys = yield* Passkeys.Authenticator;

  const { options, challenge } = yield* api
    .passkeyCreationOptions(token, publicComputer)
    .pipe(Effect.mapError(problem));

  const created = yield* passkeys
    .create(publicComputer ? { ...options, hints: ["hybrid", "security-key"] } : options)
    .pipe(
      Effect.catchTags({ "Passkeys.Failed": (error) => error.pipe(passkeyProblem, Effect.fail) }),
    );

  yield* api.addPasskey(token, challenge, created.credential).pipe(Effect.mapError(problem));

  return { credentialId: created.credential.id, prf: created.prf };
});

/**
 * The PRF output of a passkey that registered without one: one more prompt, for that passkey only
 * ("Bestätige den Passkey noch einmal", recovery.md section 4). Nothing goes to the server.
 */
export const passkeyOutput = Effect.fn("Account.passkeyOutput")(function* (credentialId: string) {
  const api = yield* AuthApi.Service;
  const passkeys = yield* Passkeys.Authenticator;

  const { options } = yield* api.passkeySignInOptions.pipe(Effect.mapError(problem));

  const asserted = yield* passkeys
    .get(onlyPasskey(options, credentialId))
    .pipe(
      Effect.catchTags({ "Passkeys.Failed": (error) => error.pipe(passkeyProblem, Effect.fail) }),
    );

  return Option.map(asserted.prf, (bytes) => Redacted.make(bytes));
});

/**
 * Signs this device out in place of an attempt under way (`supersede`): `leave` deletes the
 * account's database and secrets (`Layers.forget`) and ends with `forgetSession`. Then the server
 * ends the session that erased, or offline lets it run out, while the next sign-in may already run.
 * The caller asks first unless nothing would be lost (`signOutWarning`); `leave` may refuse or fail.
 */
export const signOut = Effect.fn("Account.signOut")(function* <E, R>(
  leave: (
    signed: SessionStore.Signed,
    forgetSession: Effect.Effect<void, Keychain.Unavailable>,
  ) => Effect.Effect<void, E, R>,
) {
  const store = yield* SessionStore.Service;
  const api = yield* AuthApi.Service;
  const confirmations = yield* Confirmations;
  const erased = yield* Ref.make(Option.none<Redacted.Redacted>());

  yield* supersede(
    Effect.gen(function* () {
      const current = yield* store.current;

      if (Option.isSome(current)) {
        yield* leave(
          current.value,
          Effect.flatMap(store.forget, (token) => Ref.set(erased, token)),
        );
      }

      yield* SubscriptionRef.set(confirmations.current, Option.none());
      yield* Ref.set(confirmations.newCard, Option.none());
      yield* Ref.set(confirmations.newPasskeyAccount, Option.none());
      yield* SubscriptionRef.set(confirmations.unansweredPasskey, Option.none());
    }),
  );

  yield* Effect.ignore(
    Option.match(yield* Ref.get(erased), { onNone: () => Effect.void, onSome: api.signOut }),
  );
});

/** What signing out would lose, a paragraph each, for the one dialog before "Abmelden". */
export interface SignOutWarning {
  readonly paragraphs: ReadonlyArray<string>;
  /**
   * What the dialog offers first: a new `card` where only devices open the notebook, a look at the
   * `code` this device still shows, or the `entries` as a file where nobody knows what is lost.
   */
  readonly offer: "card" | "code" | "entries" | "nothing";
}

const changes = (count: number) => (count === 1 ? "1 Änderung" : `${count} Änderungen`);

/** The changes this device hasn't sent, as Profil names them before "Abmelden". None for none. */
export const unsentSummary = (count: number): Option.Option<string> =>
  count === 0 ? Option.none() : Option.some(`${changes(count)} noch nicht übertragen`);

const versions = (count: number) =>
  count === 1 ? "1 ersetzte Fassung" : `${count} ersetzte Fassungen`;

/**
 * What only this device holds: the changes the server hasn't settled, the refused ones, the
 * versions a change here replaced, and the forms with something in them that wasn't entered.
 */
export interface OnlyHere {
  readonly count: number;
  readonly refusals: ReadonlyArray<unknown>;
  readonly replaced: ReadonlyArray<unknown>;
  readonly drafts: ReadonlyArray<unknown>;
}

/**
 * Why a tab that keeps its account in memory only stays when another tab asks for "Hier verwenden":
 * leaving would sign the account out there, with the changes only that tab holds.
 */
export const heldInAnotherTab = ({
  count,
  refusals: { length: refused },
  replaced: { length: replaced },
}: OnlyHere) =>
  [
    "Im anderen Tab ist jemand angemeldet, ohne etwas auf diesem Computer zu speichern.",
    ...(count === 0
      ? []
      : [`Dort ${count === 1 ? "ist" : "sind"} noch ${changes(count)} nicht übertragen.`]),
    ...(refused === 0
      ? []
      : [`Dort ${refused === 1 ? "wurde" : "wurden"} ${changes(refused)} nicht übernommen.`]),
    ...(replaced === 0
      ? []
      : [`Dort ${replaced === 1 ? "steht" : "stehen"} noch ${versions(replaced)}.`]),
    "Melde dich dort ab oder schließe den Tab, dann geht es hier weiter.",
  ].join(" ");

const unsentLoss = (count: number): Option.Option<string> => {
  if (count === 0) return Option.none();

  const verb = count === 1 ? "ist" : "sind";

  return Option.some(
    `${changes(count)} ${verb} noch nicht übertragen. Wenn du dich jetzt abmeldest, ${verb} sie weg.`,
  );
};

const refusedLoss = (refused: number): Option.Option<string> => {
  if (refused === 0) return Option.none();

  return Option.some(
    refused === 1
      ? "1 Änderung wurde nicht übernommen und steht nur auf diesem Gerät. Meldest du dich ab, ist sie weg."
      : `${changes(refused)} wurden nicht übernommen und stehen nur auf diesem Gerät. Meldest du dich ab, sind sie weg.`,
  );
};

const replacedLoss = (replaced: number): Option.Option<string> => {
  if (replaced === 0) return Option.none();

  return Option.some(
    replaced === 1
      ? `${versions(1)} steht nur auf diesem Gerät. Meldest du dich ab, ist sie weg.`
      : `${versions(replaced)} stehen nur auf diesem Gerät. Meldest du dich ab, sind sie weg.`,
  );
};

/** Words approved by the legal thread on 26.12.2026. */
const draftLoss = (drafts: number): Option.Option<string> =>
  drafts === 0
    ? Option.none()
    : Option.some(
        "Du hast etwas angefangen und noch nicht eingetragen. Wenn du dich jetzt abmeldest, ist es weg.",
      );

const changesLoss = (
  onlyHere: AsyncResult.AsyncResult<OnlyHere, unknown>,
): ReadonlyArray<Option.Option<string>> =>
  AsyncResult.isSuccess(onlyHere)
    ? [
        draftLoss(onlyHere.value.drafts.length),
        unsentLoss(onlyHere.value.count),
        refusedLoss(onlyHere.value.refusals.length),
        replacedLoss(onlyHere.value.replaced.length),
      ]
    : [
        Option.some(
          "Dieses Gerät kann gerade nicht prüfen, ob alle Änderungen übertragen sind. Wenn du dich jetzt abmeldest, sind nicht übertragene Änderungen weg.",
        ),
      ];

/** Where the question before "Abmelden" stands. */
export interface SignOutPlace {
  /** The app lock's screen, where no other page opens. */
  readonly behindLock?: boolean;
  /** False where the student gets no file, as on a public computer (`EntriesRow`). */
  readonly savesFiles?: boolean;
}

/**
 * What signing out takes from the notebook, or from a card that waits here. Words about a card, and
 * for a device that can't check, approved by the legal thread on 26.12.2026.
 */
const notebookLoss = (
  atSignOut: NotebookKeys.AtSignOut,
  { behindLock = false, savesFiles = true }: SignOutPlace,
): Option.Option<string> => {
  const waits = `${NotebookKeys.unconfirmedCard} Meldest du dich jetzt ab, öffnet sie dein Notizbuch nicht. ${behindLock ? "Entsperre vorher die App und dann dein Notizbuch." : "Entsperre vorher dein Notizbuch."}`;

  switch (atSignOut) {
    case "kept":
      return Option.none();
    case "devices":
      return Option.some(
        "Danach öffnen nur noch deine anderen Geräte dein Notizbuch. Verlierst du sie alle, sind deine Einträge weg.",
      );
    case "lost":
      return Option.some(
        "Dein Notizbuch hängt an diesem Gerät. Wenn du dich abmeldest, sind deine Noten und Hausaufgaben weg, und niemand kann sie zurückholen. Mit einer Notfallkarte kommst du wieder rein.",
      );
    case "code":
      return Option.some(
        `Der Code deiner Notfallkarte steht noch auf diesem Gerät. Nach dem Abmelden ist er hier weg. Hast du ihn nicht aufgeschrieben, kommst du vielleicht nicht mehr in dein Konto.${behindLock ? " Entsperre die App, wenn du den Code noch ansehen willst." : ""}`,
      );
    case "card-waits":
      return Option.some(waits);
    case "login-waits":
      return Option.some(`${waits} Wirf sie aber nicht weg: Mit ihr meldest du dich an.`);
    // It names no card or passkey as a way back: after a restore the server may have lost the account.
    case "unknown":
      return Option.some(
        `Dieses Gerät kann gerade nicht prüfen, ob du nach dem Abmelden wieder an deine Einträge kommst. Bleib am besten angemeldet, oder ${savesFiles ? "sichere sie vorher als PDF" : "schreib sie dir vorher ab"}. Sonst können sie weg sein.`,
      );
  }
};

const offerFor = (
  atSignOut: NotebookKeys.AtSignOut,
  { behindLock = false, savesFiles = true }: SignOutPlace,
): SignOutWarning["offer"] => {
  switch (atSignOut) {
    case "lost":
    case "devices":
      return "card";
    case "code":
      return "code";
    case "unknown":
      return savesFiles && !behindLock ? "entries" : "nothing";
    case "kept":
    case "card-waits":
    case "login-waits":
      return "nothing";
  }
};

/**
 * What signing out would lose, the heaviest first: the notebook (`NotebookKeys.atSignOut`), then what
 * only this device holds. Both are lost unless known otherwise, so a count or a key check still under way
 * asks too.
 */
export const signOutWarning = (
  onlyHere: AsyncResult.AsyncResult<OnlyHere, unknown>,
  notebook: AsyncResult.AsyncResult<NotebookKeys.AtSignOut, unknown>,
  place: SignOutPlace = {},
): Option.Option<SignOutWarning> => {
  const atSignOut = AsyncResult.isSuccess(notebook) ? notebook.value : "unknown";
  const loss = notebookLoss(atSignOut, place);
  const paragraphs = Arr.getSomes([loss, ...changesLoss(onlyHere)]);

  return Arr.isReadonlyArrayNonEmpty(paragraphs)
    ? Option.some({ paragraphs, offer: offerFor(atSignOut, place) })
    : Option.none();
};

/**
 * What the device can show: an account with a live session, one whose session ended (its data
 * stays, and "Anmelden" brings sync back), none, or none possible: because the keychain failed
 * while the device started ("keychain-failed"), which the device can't tell from signed out, or
 * because the build has no server ("unavailable").
 */
export type Access =
  | "loading"
  | "keychain-failed"
  | "unavailable"
  | "signed-out"
  | "signed-in"
  | "ended";

const isKeychainFailure = Schema.is(Keychain.Unavailable);

export const access = (
  current: AsyncResult.AsyncResult<Option.Option<SessionStore.Signed>, unknown>,
): Access =>
  AsyncResult.match(current, {
    onInitial: () => "loading",
    onFailure: ({ cause }) =>
      Option.exists(Cause.findErrorOption(cause), isKeychainFailure)
        ? "keychain-failed"
        : "unavailable",
    onSuccess: ({ value }) =>
      Option.match(value, {
        onNone: () => "signed-out",
        onSome: (signed) => (Option.isSome(signed.token) ? "signed-in" : "ended"),
      }),
  });

/**
 * Whether the device keeps nothing on disk: as the account it holds chose at sign-in, else as the
 * tab chose for the next one (`chosen`). A device that can't hold an account holds none.
 */
export const keepsNothing = (
  current: AsyncResult.AsyncResult<Option.Option<SessionStore.Signed>, unknown>,
  chosen: boolean,
): AsyncResult.AsyncResult<boolean> =>
  AsyncResult.isInitial(current)
    ? AsyncResult.initial()
    : current.pipe(
        AsyncResult.value,
        Option.flatten,
        Option.match({
          onNone: () => chosen,
          onSome: (signed) => signed.publicComputer,
        }),
        AsyncResult.success,
      );
