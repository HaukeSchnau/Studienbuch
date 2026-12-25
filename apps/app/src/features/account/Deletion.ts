import type { AccountDeletion } from "@stu/api/AccountDeletion";
import { Ports } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { SessionStore } from "../../infra/auth/SessionStore.ts";
import { DeviceSessions } from "../../infra/keychain/DeviceSessions.ts";
import { DeletionServer } from "./DeletionServer.ts";

// "Konto löschen": the server deletes the account and ends every session, then each device forgets
// what the account left there. This one does it at once; any other does it when it next connects.
// A device that another removed ("Gerät entfernen") forgets the account the same way.

export * as Deletion from "./Deletion.ts";

export const Reason = Schema.Literals([
  "offline",
  "not-fresh",
  "signed-out",
  "demo",
  "not-forgotten",
  "forget-failed",
]);

export type Reason = typeof Reason.Type;

export class Problem extends Schema.TaggedError<Problem, { readonly brand: unique symbol }>()(
  "Deletion.Problem",
  { reason: Reason },
) {}

/**
 * Leaving failed before its point of no return (`Forgetting.begin`): nothing changed on the
 * device, which still holds all of the account, so it can try again.
 */
export class Unchanged extends Schema.TaggedError<Unchanged, { readonly brand: unique symbol }>()(
  "Deletion.Unchanged",
  {},
) {}

/**
 * Whether pressing "Konto löschen" again can't change anything: the server deleted the account
 * already and only this device's copy waits, or it never deletes this one (D98).
 */
export const isFinal = (reason: Reason) =>
  reason === "demo" || reason === "not-forgotten" || reason === "forget-failed";

/**
 * Forgets the account on this device after the server deleted it or removed the device, which
 * `why` says, or holds it for its last step (`AccountState.leaveEnded`). Fails with `Unchanged`
 * before its point of no return (`Forgetting.begin`).
 */
export type Leave<R> = (
  accountId: string,
  why: AccountDeletion.Ending,
) => Effect.Effect<void, Problem | Unchanged, R>;

/** A server that can't be reached, or a keychain that refuses, is asked again, at most every five minutes. */
const askAgain = Schedule.min([Schedule.exponential("2 seconds"), Schedule.spaced("5 minutes")]);

/**
 * Runs `leave` again while it fails before its point of no return (`Unchanged`), as a keychain that
 * refused may work later. A failure past that point stays with its note, which finishes the rest
 * at the next start or before the next session (`Forgetting`); a second run could race that.
 */
export const leaving = <R>(leave: Effect.Effect<void, Problem | Unchanged, R>) =>
  Effect.uninterruptible(leave).pipe(
    Effect.retry({ schedule: askAgain, while: Schema.is(Unchanged) }),
    Effect.catchTags({
      "Deletion.Unchanged": () => Effect.fail(Problem.make({ reason: "not-forgotten" })),
    }),
  );

/** Whether the server may have deleted the account, though "Konto löschen" failed with `reason`. */
export const mayBeDeleted = (reason: Reason) =>
  reason === "offline" || reason === "not-forgotten" || reason === "forget-failed";

export const sentence: Record<Reason, string> = {
  offline:
    "Zum Löschen braucht dein Gerät eine Verbindung zum Server. Versuch es noch einmal, wenn du online bist.",
  "not-fresh": "Bestätige kurz, dass du es bist, dann geht es weiter.",
  "signed-out":
    "Deine Anmeldung ist abgelaufen. Melde dich neu an, dann kannst du dein Konto löschen.",
  demo: "Dieses Demo-Konto teilen sich alle Tester, darum lässt es sich nicht löschen.",
  "not-forgotten":
    "Dein Konto ist gelöscht. Dieses Gerät hat seine Kopie noch nicht entfernt. Lass die App offen, dann entfernt es sie, sobald es kann.",
  "forget-failed":
    "Dein Konto ist gelöscht. Dieses Gerät konnte seine Kopie noch nicht ganz entfernen und versucht es beim nächsten Start noch einmal.",
};

/**
 * Deletes the signed-in account on the server, then `leave`s it on this device by its id until it
 * gets past its point of no return (`leaving`). A failure goes to `report` only while the device
 * still holds the account, so another account never sees it. Fails with "not-fresh" when the
 * sign-in is older than `Keys.freshSignInMinutes`.
 */
export const deleteAccount = Effect.fn("Deletion.deleteAccount")(function* <R>(
  leave: Leave<R>,
  report: (reason: Reason) => Effect.Effect<void>,
) {
  const store = yield* SessionStore.Service;
  const server = yield* DeletionServer.Service;
  const current = yield* store.current;

  if (Option.isNone(current)) return yield* Problem.make({ reason: "signed-out" });

  const { accountId, token } = current.value;

  const reported = (reason: Reason) =>
    Effect.flatMap(store.current, (now) =>
      Option.exists(now, (signed) => signed.accountId === accountId) ? report(reason) : Effect.void,
    );

  yield* Effect.gen(function* () {
    // Its session ended: the device holds the account and no token to delete it with.
    if (Option.isNone(token)) return yield* Problem.make({ reason: "signed-out" });

    const why = yield* server.delete(token.value).pipe(
      Effect.as<AccountDeletion.Ending>("accountDeleted"),
      Effect.catchTags({
        "DeletionServer.Unreachable": () => Effect.fail(Problem.make({ reason: "offline" })),
        "AccountDeletion.NotFresh": () => Effect.fail(Problem.make({ reason: "not-fresh" })),
        "AccountDeletion.DemoAccount": () => Effect.fail(Problem.make({ reason: "demo" })),
        // The server deleted the account before, and its answer was lost or the device couldn't
        // finish leaving, or another device removed this one meanwhile: the device leaves now. The
        // student waits on the screen, so the server is asked a few times, not until it answers.
        "AccountDeletion.SignedOut": () =>
          server.endedBy(token.value).pipe(
            Effect.retry({ schedule: askAgain, times: 3 }),
            Effect.catchTags({
              "DeletionServer.Unreachable": () => Effect.fail(Problem.make({ reason: "offline" })),
            }),
            Effect.flatMap(
              Option.match({
                onNone: () => Effect.fail(Problem.make({ reason: "signed-out" })),
                onSome: Effect.succeed,
              }),
            ),
          ),
      }),
    );

    // The account is gone, so leaving goes on without a second delete, and the screen says
    // meanwhile that this device didn't finish yet.
    yield* leaving(
      leave(accountId, why).pipe(
        Effect.tapErrorTag("Deletion.Unchanged", () => reported("not-forgotten")),
      ),
    );
  }).pipe(Effect.tapError((problem) => reported(problem.reason)));
});

/** An account whose session ended, and the token it ended with, if this run still knows it. */
interface Ended {
  readonly accountId: string;
  readonly token: Option.Option<Redacted.Redacted>;
}

/**
 * The account whose session has ended now, with the token this run saw it hold before. One that
 * ended before this run comes without, and the check reads the token the device stored. An account
 * held at its school's end has its answer already.
 */
const endedOf = (
  before: Option.Option<SessionStore.Signed>,
  now: Option.Option<SessionStore.Signed>,
): Option.Option<Ended> =>
  Option.map(
    Option.filter(now, (signed) => Option.isNone(signed.token) && !signed.schoolEnded),
    ({ accountId }) => ({
      accountId,
      token: Option.flatMap(
        Option.filter(before, (signed) => signed.accountId === accountId),
        (signed) => signed.token,
      ),
    }),
  );

/**
 * The ending to ask about once `now` arrived. A new sign-in of the same account keeps the question
 * under way, whose answer may still wipe the device; another account, or none, drops it.
 */
const askingAbout = (
  asking: Option.Option<Ended>,
  before: Option.Option<SessionStore.Signed>,
  now: Option.Option<SessionStore.Signed>,
): Option.Option<Ended> => {
  const kept = Option.filter(asking, (ended) =>
    Option.exists(now, (signed) => signed.accountId === ended.accountId),
  );

  // A token this run saw end is a new question; an ending without one is the question kept.
  return Option.orElse(
    Option.filter(
      endedOf(before, now),
      (ended) => Option.isSome(ended.token) || Option.isNone(kept),
    ),
    () => kept,
  );
};

/** What tells two questions apart: the account and the token asked with. */
const questionOf = (ended: Option.Option<Ended>) =>
  Option.match(ended, {
    onNone: () => "",
    onSome: ({ accountId, token }) =>
      `${accountId} ${Option.match(token, { onNone: () => "", onSome: (value) => Redacted.value(value) })}`,
  });

/**
 * `leave`s the account whose session ended once the server says it was deleted or this device
 * removed (`AccountDeletion.endedBy`), asking with the ended session's token now and at each return
 * to the screen, until another account or none holds the device (`askingAbout`). Any other end
 * keeps the data (D27); the account may still be deleted later, as during a lock.
 */
export const forgetWhenDeleted = Effect.fn("Deletion.forgetWhenDeleted")(function* <R>(
  leave: Leave<R>,
) {
  const store = yield* SessionStore.Service;
  const sessions = yield* DeviceSessions.Service;
  const server = yield* DeletionServer.Service;
  const lifecycle = yield* Ports.Lifecycle;

  /** The app on screen and online: now, if it is, and at each return. */
  const awake = lifecycle.changes.pipe(
    Stream.map((state) => state.foreground && state.online),
    Stream.changes,
    Stream.filter((now) => now),
  );

  const stored = (accountId: string) =>
    Effect.map(sessions.all, (all) =>
      Option.map(
        Option.fromNullishOr(all.find((session) => session.accountId === accountId)),
        (session) => session.token,
      ),
    );

  /** Asks once, and answers whether the device keeps the account, so it may ask again later. */
  const check = Effect.fn("Deletion.check")(
    function* ({ accountId, token }: Ended) {
      const asked = Option.isSome(token)
        ? token
        : yield* stored(accountId).pipe(Effect.retry({ schedule: askAgain }));

      if (Option.isNone(asked)) return false;

      const ended = yield* server.endedBy(asked.value).pipe(Effect.retry({ schedule: askAgain }));

      if (Option.isNone(ended)) return true;
      yield* leaving(leave(accountId, ended.value));

      return false;
    },
    // A `leave` that failed past its point of no return finishes at the next start (`leaving`).
    Effect.catchCause((cause) =>
      Effect.as(
        Effect.logWarning("A device of a deleted account didn't forget it yet", cause),
        false,
      ),
    ),
  );

  yield* store.changes.pipe(
    Stream.mapAccum(
      () => ({ before: Option.none<SessionStore.Signed>(), asking: Option.none<Ended>() }),
      ({ before, asking }, now) => {
        const next = askingAbout(asking, before, now);

        return [{ before: now, asking: next }, [next]] as const;
      },
    ),
    Stream.changesWith((a, b) => questionOf(a) === questionOf(b)),
    Stream.switchMap((ended) =>
      Option.match(ended, {
        onNone: () => Stream.empty,
        onSome: (each) =>
          awake.pipe(
            Stream.mapEffect(() => check(each)),
            Stream.takeWhile((keeps) => keeps),
          ),
      }),
    ),
    Stream.runDrain,
  );
});
