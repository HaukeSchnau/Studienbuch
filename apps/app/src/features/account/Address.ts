import { Accounts } from "@stu/api/Accounts";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { AuthApi } from "../../infra/auth/AuthApi.ts";
import { PendingStep } from "../../infra/auth/PendingStep.ts";
import { SessionStore } from "../../infra/auth/SessionStore.ts";
import { NotebookKeys } from "../keys/NotebookKeys.ts";
import { Account } from "./Account.ts";

// The email address of the account signed in here: what the server says it is, and the one waiting
// for its code while the student adds or changes it (ADR 0050). An address gets the student back
// into the account and never into the notebook, so nothing here touches a key.

export * as Address from "./Address.ts";

/** Why a step didn't work, in words the screen can show (`sentence`). */
export const Reason = Schema.Literals([
  "invalid-email",
  "weak-password",
  "wrong-code",
  "address-taken",
  "last-way-in",
  "new-card-first",
  "notice-not-sent",
  "too-many-codes",
  "too-many-attempts",
  "demo",
  "offline",
  "busy",
  "server-error",
  "not-fresh",
  "signed-out",
  "failed",
]);

export type Reason = typeof Reason.Type;

export class Problem extends Schema.TaggedError<Problem, { readonly brand: unique symbol }>()(
  "Address.Problem",
  { reason: Reason },
) {}

export const sentence: Record<Reason, string> = {
  "invalid-email": Account.sentence["invalid-email"],
  "weak-password": Account.sentence["weak-password"],
  // The server answers a wrong, spent and expired code alike.
  "wrong-code": "Der Code stimmt nicht. Schau, ob es der neueste ist.",
  "address-taken": "Diese Adresse gehört schon zu einem anderen Konto.",
  "last-way-in":
    "Ohne E-Mail-Adresse brauchst du einen anderen Weg in dein Konto. Leg zuerst einen Passkey an.",
  "new-card-first":
    "Deine Notfallkarte meldet dich noch nicht an, darum bleibt deine E-Mail-Adresse. Versuch es später noch einmal.",
  "notice-not-sent":
    "Es hat sich nichts geändert, weil wir den Hinweis an deine Adresse gerade nicht verschicken konnten. Versuch es später noch einmal.",
  "too-many-codes": "Zu viele Versuche. Versuch es in einer Stunde noch einmal.",
  "too-many-attempts": Account.sentence["too-many-attempts"],
  demo: "Dieses Demo-Konto teilen sich alle Tester, darum behält es seine E-Mail-Adresse.",
  offline:
    "Dafür braucht dein Gerät eine Verbindung zum Server. Versuch es noch einmal, wenn du online bist.",
  busy: NotebookKeys.sentence.busy,
  "server-error": Account.sentence["server-error"],
  "not-fresh": Account.sentence["not-fresh"],
  "signed-out": Account.sentence["not-fresh"],
  failed: Account.sentence.failed,
};

/** Whether "Kurz bestätigen" gets the step going again: the sign-in is too old, or it ended. */
export const needsSignIn = (reason: Reason) => reason === "not-fresh" || reason === "signed-out";

const reasons = new Map<string, Reason>(
  Object.entries({
    INVALID_EMAIL: "invalid-email",
    VALIDATION_ERROR: "invalid-email",
    PASSWORD_TOO_SHORT: "weak-password",
    PASSWORD_REQUIRED: "weak-password",
    INVALID_OTP: "wrong-code",
    [Accounts.addressTaken]: "address-taken",
    [Accounts.lastWayIn]: "last-way-in",
    [Accounts.newCardFirst]: "new-card-first",
    [Accounts.noticeNotSent]: "notice-not-sent",
    // The account's own limit lasts an hour, the one its whole network shares a quarter of that.
    [Accounts.tooManyCodes]: "too-many-codes",
    RATE_LIMITED: "too-many-attempts",
    DEMO_ACCOUNT: "demo",
    SESSION_NOT_FRESH: "not-fresh",
    UNAUTHORIZED: "signed-out",
  } satisfies Record<string, Reason>),
);

type ApiFailure = AuthApi.Refused | AuthApi.Unreachable | AuthApi.ServerFailed;

const problem = (error: ApiFailure) =>
  Problem.make({
    reason:
      error._tag === "AuthApi.Unreachable"
        ? "offline"
        : error._tag === "AuthApi.ServerFailed"
          ? "server-error"
          : (reasons.get(error.code) ?? "failed"),
  });

/** The account's address as this run of the app knows it. */
export type Known = Data.TaggedEnum<{
  /** The server hasn't been asked, or hasn't answered yet. */
  Unread: {};
  /** The server didn't answer, as after a start offline. */
  Unanswered: {};
  Missing: {};
  Confirmed: { readonly email: string };
}>;

export const Known = Data.taggedEnum<Known>();

/** An address waiting for the code mailed to it. */
export interface Waiting {
  readonly email: string;
  readonly sentAt: DateTime.Utc;
  /** The account had no address and so no password when the code went out: the code sets one. */
  readonly setsPassword: boolean;
}

/** What the device knows of the address of the account it holds. */
export interface Standing {
  readonly account: Option.Option<string>;
  readonly known: Known;
  readonly waiting: Option.Option<Waiting>;
}

/** What a run knows of `account` before the server said anything. */
export const nothingOf = (account: Option.Option<string>): Standing => ({
  account,
  known: Known.Unread(),
  waiting: Option.none(),
});

/** Until when the code sent at `sentAt` confirms its address. */
export const validUntil = ({ sentAt }: Waiting) =>
  DateTime.add(sentAt, { minutes: Accounts.codeMinutes });

/**
 * Whether the confirmation still asks for a password: an account has one exactly while it has an
 * address (ADR 0050), and another device may have added or removed that since the code went out.
 */
export const asksPassword = (known: Known, waiting: Waiting) =>
  Known.$match(known, {
    Unread: () => waiting.setsPassword,
    Unanswered: () => waiting.setsPassword,
    Missing: () => true,
    Confirmed: () => false,
  });

const sameAddress = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** `standing` with the address the server named, which ends the wait for that same address. */
const learned =
  (address: Option.Option<string>) =>
  (standing: Standing): Standing =>
    Option.match(address, {
      onNone: () => ({ ...standing, known: Known.Missing() }),
      onSome: (email) => ({
        ...standing,
        known: Known.Confirmed({ email }),
        waiting: Option.filter(standing.waiting, (waiting) => !sameAddress(waiting.email, email)),
      }),
    });

const Kept = Schema.Struct({
  account: Schema.String,
  email: Schema.String,
  sentAt: Schema.DateTimeUtc,
  setsPassword: Schema.Boolean,
}).pipe(Schema.toCodecJson, Schema.fromJsonString);

const decodeKept = Schema.decodeEffect(Kept);
const encodeKept = Schema.encodeEffect(Kept);

/**
 * Whether the wait goes on. It ends once the server holds nothing of the address any more either:
 * its hourly sweep deletes an expired code. So the clock time the screen names is never a day old.
 */
const goesOn = (waiting: Waiting) =>
  DateTime.isFuture(DateTime.add(validUntil(waiting), { hours: 1 }));

/** The wait an earlier run kept for `account`. Any other entry goes, as one a sign-out left. */
const restore = Effect.fn("Address.restore")(function* (account: Option.Option<string>) {
  const store = yield* PendingStep.Store;
  const text = yield* store.get("address").pipe(Effect.orElseSucceed(() => Option.none<string>()));

  if (Option.isNone(text)) return Option.none<Waiting>();

  const kept = yield* Effect.option(decodeKept(text.value));

  const mine = Option.filter(kept, (each) => Option.contains(account, each.account));

  if (Option.isSome(mine) && (yield* goesOn(mine.value))) return Option.some<Waiting>(mine.value);

  yield* Effect.ignore(store.remove("address"));

  return Option.none<Waiting>();
});

/**
 * Keeps the wait on the device, without the password. An account on a public computer keeps it in
 * this run's memory only, as everything else there (ADR 0045).
 */
const keep = Effect.fn("Address.keep")(function* ({ account, waiting }: Standing) {
  const store = yield* PendingStep.Store;
  const sessions = yield* SessionStore.Service;

  const onDevice = Option.filter(yield* sessions.current, (signed) => !signed.publicComputer);

  const entry = Option.all({
    account: Option.filter(account, (id) =>
      Option.exists(onDevice, (signed) => signed.accountId === id),
    ),
    waiting,
  });

  // A store that refuses costs only the way back after a restart; this run holds the wait.
  yield* Effect.ignore(
    Option.match(entry, {
      onNone: () => store.remove("address"),
      onSome: ({ account: id, waiting: { email, sentAt, setsPassword } }) =>
        Effect.flatMap(encodeKept({ account: id, email, sentAt, setsPassword }), (text) =>
          store.set("address", text),
        ),
    }),
  );
});

/** The address of the account this device holds, and the steps that change it. */
export class Service extends Context.Service<
  Service,
  {
    readonly standing: SubscriptionRef.SubscriptionRef<Standing>;
    /**
     * Runs a step to its end, though the screen that asked for it may go meanwhile: the server may
     * have done its half by then.
     */
    readonly toItsEnd: <A, E, R>(step: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
  }
>()("@stu/app/features/account/Address/Service") {}

const heldBy = Option.map((signed: SessionStore.Signed) => signed.accountId);

/**
 * `Service` for this device. It follows the account the device holds, so sign-out, a deletion and
 * another account's sign-in leave neither the address nor the wait behind.
 */
export const layer = Layer.effect(Service)(
  Effect.gen(function* () {
    const sessions = yield* SessionStore.Service;
    const scope = yield* Scope.Scope;
    const account = heldBy(yield* sessions.current);

    const standing = yield* SubscriptionRef.make<Standing>({
      ...nothingOf(account),
      waiting: yield* restore(account),
    });

    const follow = (held: Option.Option<string>) =>
      SubscriptionRef.updateEffect(standing, (now) => {
        if (Equal.equals(now.account, held)) return Effect.succeed(now);

        const afresh = nothingOf(held);

        return Effect.as(keep(afresh), afresh);
      });

    const accounts = sessions.changes.pipe(Stream.map(heldBy), Stream.changes);

    yield* Effect.forkIn(Stream.runForEach(accounts, follow), scope);

    return {
      standing,
      toItsEnd: (step) => Effect.flatMap(Effect.forkIn(step, scope), Fiber.join),
    };
  }),
);

/** The account and its session's token, for a step the server does. */
const caller = Effect.gen(function* () {
  const held = yield* (yield* SessionStore.Service).current;

  if (Option.isNone(held) || Option.isNone(held.value.token)) {
    return yield* Problem.make({ reason: "signed-out" });
  }

  return { account: Option.some(held.value.accountId), token: held.value.token.value };
});

/**
 * Changes what the device knows of `account`'s address, unless the device left that account. A
 * standing that stays the same isn't published: `AddressState.reading` would read again for it.
 */
const change = Effect.fn("Address.change")(function* (
  account: Option.Option<string>,
  next: (standing: Standing) => Standing,
) {
  const { standing } = yield* Service;

  yield* SubscriptionRef.updateSomeEffect(standing, (now) => {
    const changed = Equal.equals(now.account, account) ? next(now) : now;

    if (changed === now) return Effect.succeedNone;

    return Equal.equals(changed.waiting, now.waiting)
      ? Effect.succeedSome(changed)
      : Effect.as(keep(changed), Option.some(changed));
  });
});

/**
 * Asks the server for the account's address, and ends a wait nothing can finish any more. Without an
 * answer, an address this run knows already stays.
 */
export const read = Effect.gen(function* () {
  const { standing } = yield* Service;
  const api = yield* AuthApi.Service;
  const before = yield* SubscriptionRef.get(standing);

  const over = Option.isSome(before.waiting) && !(yield* goesOn(before.waiting.value));

  const answered = yield* Effect.result(
    Effect.flatMap(caller, ({ token }) => api.address(token).pipe(Effect.mapError(problem))),
  );

  // An answer from before a step that finished meanwhile is out of date.
  yield* change(before.account, (now) => {
    if (now !== before) return now;

    const live = over ? { ...now, waiting: Option.none() } : now;

    return Result.match(answered, {
      onSuccess: (address) => learned(address)(live),
      onFailure: () =>
        now.known._tag === "Unread" ? { ...live, known: Known.Unanswered() } : live,
    });
  });
});

/**
 * Mails a code to `email`, to add it to the account or to change the account's address to it. The
 * address then waits for `confirm`, and until then the account stays as it was. An answer that
 * comes after the student ended the wait or began another changes neither. An address the account
 * has already needs no code: then nothing waits, and the device knows it.
 */
export const request = Effect.fn("Address.request")(function* (typed: string) {
  const { standing, toItsEnd } = yield* Service;
  const email = typed.trim();

  if (!Accounts.isAddress(email)) return yield* Problem.make({ reason: "invalid-email" });

  const before = yield* SubscriptionRef.get(standing);

  yield* toItsEnd(
    Effect.gen(function* () {
      const api = yield* AuthApi.Service;
      const { account, token } = yield* caller;
      const sentAt = yield* DateTime.now;

      const has = yield* api.requestAddress(token, email).pipe(
        Effect.as(false),
        Effect.catchTags({
          "AuthApi.Refused": (error) =>
            error.code === Accounts.sameAddress ? Effect.succeed(true) : Effect.fail(error),
        }),
        Effect.mapError(problem),
      );

      yield* change(account, (now) => {
        if (has) return learned(Option.some(email.toLowerCase()))(now);

        if (!Equal.equals(now.waiting, before.waiting)) return now;

        const setsPassword = now.known._tag !== "Confirmed";

        return { ...now, waiting: Option.some({ email, sentAt, setsPassword }) };
      });
    }),
  );
});

/**
 * Confirms the waiting address with its code, and sets `password` where the account has none. After
 * a lost answer the same call again is safe, but the password the first one carried is the one that
 * counts, so the screen sends that one again.
 */
export const confirm = Effect.fn("Address.confirm")(function* (
  code: string,
  password: Option.Option<string>,
) {
  const { standing, toItsEnd } = yield* Service;
  const { waiting } = yield* SubscriptionRef.get(standing);

  if (Option.isNone(waiting)) return yield* Problem.make({ reason: "failed" });

  const { email } = waiting.value;

  yield* toItsEnd(
    Effect.gen(function* () {
      const api = yield* AuthApi.Service;
      const { account, token } = yield* caller;

      yield* api.confirmAddress(token, email, code, Option.map(password, Redacted.make)).pipe(
        // Another device took the account's address off since, and its password with it.
        Effect.tapError((error) =>
          error._tag === "AuthApi.Refused" && error.code === "PASSWORD_REQUIRED"
            ? change(account, learned(Option.none()))
            : Effect.void,
        ),
        Effect.mapError(problem),
      );

      yield* change(account, learned(Option.some(email.toLowerCase())));
    }),
  );
});

/**
 * Takes `email`, which the student agreed to, and the account's password off. Codes on their way to
 * it stop working. The server answers alike when another device changed the address since and
 * nothing went, so it is asked what the address is now.
 */
export const remove = Effect.fn("Address.remove")(function* (email: string) {
  const { toItsEnd } = yield* Service;

  yield* toItsEnd(
    Effect.gen(function* () {
      const api = yield* AuthApi.Service;
      const { account, token } = yield* caller;

      yield* api.removeAddress(token, email).pipe(Effect.mapError(problem));

      const left = yield* api
        .address(token)
        .pipe(Effect.orElseSucceed(() => Option.none<string>()));

      yield* change(account, (now) => ({ ...learned(left)(now), waiting: Option.none() }));
    }),
  );
});

/** Ends the wait for the code. The account keeps the address it has, if any. */
export const cancel = Effect.flatMap(Service, ({ standing }) =>
  SubscriptionRef.updateEffect(standing, (now) => {
    const ended: Standing = { ...now, waiting: Option.none() };

    return Effect.as(keep(ended), ended);
  }),
);
