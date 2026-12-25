import { describe, expect, it } from "@effect/vitest";
import { AccountDeletion } from "@stu/api/AccountDeletion";
import { Busy } from "@stu/api/Busy";
import { Ports } from "@stu/sync/client";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";

import { AuthApiTesting } from "../../infra/auth/AuthApiTesting.ts";
import { PendingSignUpTesting } from "../../infra/auth/PendingSignUpTesting.ts";
import { SessionStore } from "../../infra/auth/SessionStore.ts";
import { Device } from "../../infra/device/Device.ts";
import { DeviceSessions } from "../../infra/keychain/DeviceSessions.ts";
import { Keychain } from "../../infra/keychain/Keychain.ts";
import { MemoryKeychain } from "../../infra/keychain/MemoryKeychain.ts";
import { Account } from "./Account.ts";
import { Deletion } from "./Deletion.ts";
import { DeletionServer } from "./DeletionServer.ts";

/** Arms the device's keychain to refuse its next read of the stored sessions. */
class Refuse extends Context.Service<Refuse, Ref.Ref<boolean>>()(
  "@stu/app/features/account/Deletion.test/Refuse",
) {}

const keychain = Layer.effect(Keychain.Store)(
  Effect.gen(function* () {
    const store = yield* Keychain.Store;
    const refuse = yield* Refuse;

    return Keychain.Store.of({
      ...store,
      get: (name) =>
        name.startsWith("sessions.")
          ? Effect.flatMap(Ref.getAndSet(refuse, false), (now) =>
              now
                ? Effect.fail(Keychain.Unavailable.make({ operation: "get", cause: "locked" }))
                : store.get(name),
            )
          : store.get(name),
    });
  }),
).pipe(
  Layer.provide(MemoryKeychain.layer()),
  Layer.provideMerge(Layer.effect(Refuse)(Ref.make(false))),
);

/** Whether the device's app is on screen and online, which a test changes. */
class Awake extends Context.Service<Awake, SubscriptionRef.SubscriptionRef<Ports.LifecycleState>>()(
  "@stu/app/features/account/Deletion.test/Awake",
) {}

const lifecycle = Layer.effect(Ports.Lifecycle)(
  Effect.map(Awake, (awake) => Ports.Lifecycle.of({ changes: SubscriptionRef.changes(awake) })),
).pipe(
  Layer.provideMerge(
    Layer.effect(Awake)(
      SubscriptionRef.make<Ports.LifecycleState>({ foreground: true, online: true }),
    ),
  ),
);

/** Takes the app to the background, or offline, and back. */
const comeBack = (away: Ports.LifecycleState) =>
  Effect.flatMap(Awake, (awake) =>
    Effect.andThen(
      SubscriptionRef.set(awake, away),
      SubscriptionRef.set(awake, { foreground: true, online: true }),
    ),
  );

/** One device, signed out, with nothing kept from before. */
const device = Layer.mergeAll(SessionStore.layer, Account.confirmations).pipe(
  Layer.provideMerge(Layer.mergeAll(DeviceSessions.layer, PendingSignUpTesting.layer, lifecycle)),
  Layer.provideMerge(keychain),
  Layer.provideMerge(Device.layer({ name: "phone" })),
  Layer.provideMerge(Layer.succeed(Ports.Server)({ origin: new URL("https://one.example") })),
  Layer.provideMerge(AuthApiTesting.layer({ signOut: () => Effect.void })),
);

type Server = DeletionServer.Service["Service"];

/**
 * A server that deleted the accounts of `gone` and removed the devices of `removed`, telling
 * `asked` each token it's asked about. Its `delete` and `endedBy` behave as `calls` says, if it
 * says.
 */
const server = (
  gone: ReadonlySet<string>,
  asked: Queue.Queue<string>,
  calls: Partial<Server> = {},
  removed: ReadonlySet<string> = new Set(),
) =>
  Layer.succeed(DeletionServer.Service)({
    delete: () => Effect.void,
    ...calls,
    endedBy: (token) =>
      Effect.andThen(
        Queue.offer(asked, Redacted.value(token)),
        calls.endedBy?.(token) ??
          Effect.succeed(
            gone.has(Redacted.value(token))
              ? Option.some<DeletionServer.Ending>("accountDeleted")
              : removed.has(Redacted.value(token))
                ? Option.some<DeletionServer.Ending>("deviceRemoved")
                : Option.none(),
          ),
      ),
  });

const signIn = (accountId: string, token: string) =>
  Effect.flatMap(SessionStore.Service, (store) =>
    store.signedIn({ accountId, token: Redacted.make(token), demo: false }, false),
  );

/**
 * The accounts the device was told to leave, and `leave`, which acts as the app's does: it forgets
 * the account only while the device still holds it (`AccountEngine.forgetIfHeld`). `report` keeps
 * the reasons a deletion reported in `reported`.
 */
const leaving = Effect.gen(function* () {
  const left = yield* Ref.make<ReadonlyArray<string>>([]);
  const why = yield* Ref.make<ReadonlyArray<DeletionServer.Ending>>([]);
  const reported = yield* Ref.make<ReadonlyArray<Deletion.Reason>>([]);

  const leave = (accountId: string, ending: DeletionServer.Ending) =>
    Effect.gen(function* () {
      const store = yield* SessionStore.Service;
      yield* Ref.update(left, (accounts) => [...accounts, accountId]);
      yield* Ref.update(why, (endings) => [...endings, ending]);

      if (Option.exists(yield* store.current, (signed) => signed.accountId === accountId)) {
        yield* Effect.orDie(store.forget);
      }
    });

  const report = (reason: Deletion.Reason) =>
    Ref.update(reported, (reasons) => [...reasons, reason]);

  return { left, why, leave, reported, report };
});

const holder = Effect.flatMap(SessionStore.Service, (store) =>
  Effect.map(
    store.current,
    Option.map((signed) => signed.accountId),
  ),
);

describe("Deletion", () => {
  it.effect(
    "a device whose session ends because its account was deleted or it was removed forgets it; any other end keeps it",
    () =>
      Effect.gen(function* () {
        const store = yield* SessionStore.Service;
        const asked = yield* Queue.unbounded<string>();
        const { left, why, leave } = yield* leaving;

        yield* Effect.gen(function* () {
          yield* Effect.forkChild(Deletion.forgetWhenDeleted(leave), { startImmediately: true });

          // Another device changed the password: this session ended, and the account lives on.
          yield* signIn("lena", "token-revoked");
          yield* store.ended(Redacted.make("token-revoked"));
          const askedFirst = yield* Queue.take(asked);
          const kept = yield* store.current;

          // Lena deleted her account on her phone, and this laptop comes back.
          yield* signIn("lena", "token-deleted");
          yield* store.ended(Redacted.make("token-deleted"));
          const askedThen = yield* Queue.take(asked);
          yield* Stream.runHead(Stream.filter(store.changes, Option.isNone));

          // Tom removed this tablet from his phone ("Gerät entfernen"), and it comes back.
          yield* signIn("tom", "token-removed");
          yield* store.ended(Redacted.make("token-removed"));
          const askedLast = yield* Queue.take(asked);
          yield* Stream.runHead(Stream.filter(store.changes, Option.isNone));

          expect({
            asked: [askedFirst, askedThen, askedLast],
            kept: Option.map(kept, (signed) => [signed.accountId, Option.isNone(signed.token)]),
            left: yield* Ref.get(left),
            why: yield* Ref.get(why),
            now: yield* store.current,
          }).toEqual({
            asked: ["token-revoked", "token-deleted", "token-removed"],
            kept: Option.some(["lena", true]),
            left: ["lena", "tom"],
            why: ["accountDeleted", "deviceRemoved"],
            now: Option.none(),
          });
        }).pipe(
          Effect.provide(server(new Set(["token-deleted"]), asked, {}, new Set(["token-removed"]))),
        );
      }).pipe(Effect.provide(device)),
  );

  // The school had Lena's account locked, which ended the laptop's session and left it its copy.
  // The laptop asks again whenever it comes back to the screen or online, and once the school has
  // the account deleted, it forgets it.
  it.effect(
    "a device whose session ended asks again at each return, and forgets an account deleted since",
    () =>
      Effect.gen(function* () {
        const store = yield* SessionStore.Service;
        const asked = yield* Queue.unbounded<string>();
        const gone = new Set<string>();
        const { left, why, leave } = yield* leaving;

        yield* Effect.gen(function* () {
          yield* Effect.forkChild(Deletion.forgetWhenDeleted(leave), { startImmediately: true });
          yield* signIn("lena", "token-locked");
          yield* store.ended(Redacted.make("token-locked"));
          const first = yield* Queue.take(asked);
          yield* comeBack({ foreground: false, online: true });
          const back = yield* Queue.take(asked);
          const kept = yield* holder;
          gone.add("token-locked");
          yield* comeBack({ foreground: true, online: false });
          const online = yield* Queue.take(asked);
          yield* Stream.runHead(Stream.filter(store.changes, Option.isNone));

          expect({
            asked: [first, back, online],
            kept,
            left: yield* Ref.get(left),
            why: yield* Ref.get(why),
          }).toEqual({
            asked: ["token-locked", "token-locked", "token-locked"],
            kept: Option.some("lena"),
            left: ["lena"],
            why: ["accountDeleted"],
          });
        }).pipe(Effect.provide(server(gone, asked)));
      }).pipe(Effect.provide(device)),
  );

  // The removed device signs in again while the server is slow to say why its session ended. The
  // new session keeps the question, and the answer still wipes the device.
  it.effect(
    "a new sign-in of the same account keeps the question about the session that ended",
    () =>
      Effect.gen(function* () {
        const store = yield* SessionStore.Service;
        const asked = yield* Queue.unbounded<string>();
        const { left, why, leave } = yield* leaving;
        const answer = yield* Deferred.make<void>();

        const slow = server(new Set(), asked, {
          endedBy: () =>
            Effect.as(Deferred.await(answer), Option.some<DeletionServer.Ending>("deviceRemoved")),
        });

        yield* Effect.gen(function* () {
          yield* Effect.forkChild(Deletion.forgetWhenDeleted(leave), { startImmediately: true });
          yield* signIn("tom", "token-removed");
          yield* store.ended(Redacted.make("token-removed"));
          const question = yield* Queue.take(asked);
          yield* signIn("tom", "token-again");
          yield* Deferred.succeed(answer, undefined);
          yield* Stream.runHead(Stream.filter(store.changes, Option.isNone));

          expect({ question, left: yield* Ref.get(left), why: yield* Ref.get(why) }).toEqual({
            question: "token-removed",
            left: ["tom"],
            why: ["deviceRemoved"],
          });
        }).pipe(Effect.provide(slow));
      }).pipe(Effect.provide(device)),
  );

  // The laptop's session ended while the app was closed. At the next start the session store
  // holds Lena with no token before the watcher runs, and only the device's keychain has it.
  it.effect(
    "a session that ended before the watcher started is checked with the stored token",
    () =>
      Effect.gen(function* () {
        const store = yield* SessionStore.Service;
        const asked = yield* Queue.unbounded<string>();
        const { left, leave } = yield* leaving;

        yield* signIn("lena", "token-stored");
        yield* store.ended(Redacted.make("token-stored"));
        // The keychain still refuses the watcher's first read, as before the first unlock.
        yield* Ref.set(yield* Refuse, true);

        yield* Effect.gen(function* () {
          yield* Effect.forkChild(Deletion.forgetWhenDeleted(leave), { startImmediately: true });
          yield* TestClock.adjust("2 seconds");
          const question = yield* Queue.take(asked);
          yield* Stream.runHead(Stream.filter(store.changes, Option.isNone));

          expect({ question, left: yield* Ref.get(left) }).toEqual({
            question: "token-stored",
            left: ["lena"],
          });
        }).pipe(Effect.provide(server(new Set(["token-stored"]), asked)));
      }).pipe(Effect.provide(device)),
  );

  // Lena's entries wait for her "Weiter". The server would say `accountDeleted` again at the next
  // start or return, and a clock set back would then wipe them as any other deletion does.
  it.effect("an account held at its school's end is never asked about, nor left", () =>
    Effect.gen(function* () {
      const store = yield* SessionStore.Service;
      const asked = yield* Queue.unbounded<string>();
      const { left, leave } = yield* leaving;

      yield* Effect.gen(function* () {
        yield* signIn("lena", "token-lena");
        yield* store.holdAtSchoolEnd("lena");
        yield* Effect.forkChild(Deletion.forgetWhenDeleted(leave), { startImmediately: true });
        // Each time the watcher gets its turn, at the start and at the return.
        yield* TestClock.adjust("1 second");
        yield* comeBack({ foreground: false, online: true });
        yield* TestClock.adjust("1 second");
        const kept = yield* holder;

        // The next holder's end is the first question.
        yield* store.forget;
        yield* signIn("tom", "token-tom");
        yield* store.ended(Redacted.make("token-tom"));
        const question = yield* Queue.take(asked);
        yield* Stream.runHead(Stream.filter(store.changes, Option.isNone));

        expect({ kept, question, left: yield* Ref.get(left) }).toEqual({
          kept: Option.some("lena"),
          question: "token-tom",
          left: ["tom"],
        });
      }).pipe(Effect.provide(server(new Set(["token-lena", "token-tom"]), asked)));
    }).pipe(Effect.provide(device)),
  );

  it.effect("a question the server didn't answer is asked again until it answers", () =>
    Effect.gen(function* () {
      const store = yield* SessionStore.Service;
      const asked = yield* Queue.unbounded<string>();
      const { left, leave } = yield* leaving;
      const tries = yield* Ref.make(0);

      // Offline twice, then the answer.
      const flaky = server(new Set(), asked, {
        endedBy: () =>
          Effect.flatMap(
            Ref.updateAndGet(tries, (n) => n + 1),
            (n) =>
              n < 3
                ? Effect.fail(DeletionServer.Unreachable.make())
                : Effect.succeedSome<DeletionServer.Ending>("accountDeleted"),
          ),
      });

      yield* Effect.gen(function* () {
        yield* Effect.forkChild(Deletion.forgetWhenDeleted(leave), { startImmediately: true });
        yield* signIn("lena", "token-lena");
        yield* store.ended(Redacted.make("token-lena"));
        yield* Queue.take(asked);
        yield* TestClock.adjust("2 seconds");
        yield* Queue.take(asked);
        yield* TestClock.adjust("4 seconds");
        yield* Queue.take(asked);
        yield* Stream.runHead(Stream.filter(store.changes, Option.isNone));

        expect({ tries: yield* Ref.get(tries), left: yield* Ref.get(left) }).toEqual({
          tries: 3,
          left: ["lena"],
        });
      }).pipe(Effect.provide(flaky));
    }).pipe(Effect.provide(device)),
  );

  // A failure past the point of no return leaves a note that finishes the rest at the next start
  // (`Forgetting`), so the watcher doesn't run a second erase beside it.
  it.effect("a leave that changed nothing runs again; one that began to erase doesn't", () =>
    Effect.gen(function* () {
      const store = yield* SessionStore.Service;
      const asked = yield* Queue.unbounded<string>();
      const tries = yield* Ref.make(0);

      const leave = () =>
        Effect.flatMap(
          Ref.updateAndGet(tries, (n) => n + 1),
          (n) =>
            Effect.fail(
              n === 1
                ? Deletion.Unchanged.make()
                : Deletion.Problem.make({ reason: "forget-failed" }),
            ),
        );

      yield* Effect.gen(function* () {
        yield* Effect.forkChild(Deletion.forgetWhenDeleted(leave), { startImmediately: true });
        yield* signIn("lena", "token-lena");
        yield* store.ended(Redacted.make("token-lena"));
        yield* Queue.take(asked);
        yield* TestClock.adjust("2 seconds");
        const second = yield* Ref.get(tries);
        yield* TestClock.adjust("10 minutes");

        expect({ second, later: yield* Ref.get(tries) }).toEqual({ second: 2, later: 2 });
      }).pipe(Effect.provide(server(new Set(["token-lena"]), asked)));
    }).pipe(Effect.provide(device)),
  );

  // Lena's deletion went through, but her keychain refused the forgetting note, and her phone stays
  // offline, so no ended session brings the watcher. "Konto löschen" itself leaves again.
  it.effect("a deletion whose leave changed nothing leaves again without deleting twice", () =>
    Effect.gen(function* () {
      const asked = yield* Queue.unbounded<string>();
      const { left, leave, report, reported } = yield* leaving;
      const deletes = yield* Ref.make(0);
      const refused = yield* Ref.make(false);

      const refusesOnce = (accountId: string, why: DeletionServer.Ending) =>
        Effect.flatMap(Ref.getAndSet(refused, true), (before) =>
          before ? leave(accountId, why) : Effect.fail(Deletion.Unchanged.make()),
        );

      const counting = server(new Set(), asked, {
        delete: () => Ref.update(deletes, (n) => n + 1),
      });

      yield* Effect.gen(function* () {
        yield* signIn("lena", "token-lena");

        const deleting = yield* Effect.forkChild(Deletion.deleteAccount(refusesOnce, report), {
          startImmediately: true,
        });

        yield* TestClock.adjust("2 seconds");
        yield* Fiber.join(deleting);

        expect({
          deletes: yield* Ref.get(deletes),
          left: yield* Ref.get(left),
          reported: yield* Ref.get(reported),
          now: yield* holder,
        }).toEqual({ deletes: 1, left: ["lena"], reported: ["not-forgotten"], now: Option.none() });
      }).pipe(Effect.provide(counting));
    }).pipe(Effect.provide(device)),
  );

  // Lena deletes her account, and the answer is slow. Meanwhile she signs out and Tom signs in on
  // the same phone. The late answers concern Lena only, and Tom's session stays.
  it.effect(
    "late answers about a deleted account never touch the account the device holds now",
    () =>
      Effect.gen(function* () {
        const store = yield* SessionStore.Service;
        const asked = yield* Queue.unbounded<string>();
        const { left, leave, report } = yield* leaving;
        const deleting = yield* Deferred.make<void>();
        const answer = yield* Deferred.make<void>();

        const slow = server(new Set(["token-lena"]), asked, {
          delete: () =>
            Effect.andThen(Deferred.succeed(deleting, undefined), Deferred.await(answer)),
          endedBy: () =>
            Effect.as(Deferred.await(answer), Option.some<DeletionServer.Ending>("accountDeleted")),
        });

        yield* Effect.gen(function* () {
          yield* Effect.forkChild(Deletion.forgetWhenDeleted(leave), { startImmediately: true });
          yield* signIn("lena", "token-lena");
          const deletion = yield* Effect.forkChild(Deletion.deleteAccount(leave, report));
          yield* Deferred.await(deleting);

          // Her session ends too, and the watcher's question waits for the same slow server.
          yield* store.ended(Redacted.make("token-lena"));
          yield* Queue.take(asked);

          yield* store.forget;
          yield* signIn("tom", "token-tom");
          yield* Deferred.succeed(answer, undefined);
          yield* Fiber.join(deletion);

          expect({ left: yield* Ref.get(left), holder: yield* holder }).toEqual({
            left: ["lena"],
            holder: Option.some("tom"),
          });
        }).pipe(Effect.provide(slow));
      }).pipe(Effect.provide(device)),
  );

  // Lena's deletion waits for a server that then can't be reached; meanwhile Tom signs in on the
  // phone. The failure is Lena's, so Tom's screen shows nothing of it.
  it.effect("a deletion that fails after another account signed in reports nothing to it", () =>
    Effect.gen(function* () {
      const store = yield* SessionStore.Service;
      const asked = yield* Queue.unbounded<string>();
      const { leave, reported, report } = yield* leaving;
      const deleting = yield* Deferred.make<void>();
      const answer = yield* Deferred.make<void>();

      const unreachable = Effect.fail(DeletionServer.Unreachable.make());

      const slow = server(new Set(), asked, {
        delete: () =>
          Deferred.succeed(deleting, undefined).pipe(
            Effect.andThen(Deferred.await(answer)),
            Effect.andThen(unreachable),
          ),
      });

      yield* Effect.gen(function* () {
        yield* signIn("lena", "token-lena");

        const deletion = yield* Deletion.deleteAccount(leave, report).pipe(
          Effect.flip,
          Effect.forkChild,
        );

        yield* Deferred.await(deleting);
        yield* store.forget;
        yield* signIn("tom", "token-tom");
        yield* Deferred.succeed(answer, undefined);
        const lenas = yield* Fiber.join(deletion);
        const forTom = yield* Ref.get(reported);

        const toms = yield* Effect.flip(Deletion.deleteAccount(leave, report));

        expect({
          lenas: lenas.reason,
          forTom,
          toms: toms.reason,
          after: yield* Ref.get(reported),
        }).toEqual({ lenas: "offline", forTom: [], toms: "offline", after: ["offline"] });
      }).pipe(Effect.provide(slow));
    }).pipe(Effect.provide(device)),
  );

  // Lena's session ended while "Konto löschen" was open. The screen says why it can't delete.
  it.effect("an account whose session already ended is told so", () =>
    Effect.gen(function* () {
      const store = yield* SessionStore.Service;
      const asked = yield* Queue.unbounded<string>();
      const { leave, reported, report } = yield* leaving;

      yield* signIn("lena", "token-lena");
      yield* store.ended(Redacted.make("token-lena"));

      const refused = yield* Effect.flip(
        Deletion.deleteAccount(leave, report).pipe(Effect.provide(server(new Set(), asked))),
      );

      expect({ refused: refused.reason, reported: yield* Ref.get(reported) }).toEqual({
        refused: "signed-out",
        reported: ["signed-out"],
      });
    }).pipe(Effect.provide(device)),
  );

  it.effect(
    "deleting here leaves the device signed out, though the server also ends this device's session",
    () =>
      Effect.gen(function* () {
        const store = yield* SessionStore.Service;
        const asked = yield* Queue.unbounded<string>();
        const { left, leave, report } = yield* leaving;

        // As the engine reports a closed connection, while the deletion's answer is on its way. The
        // watcher's question about the ended session stops once Lena no longer holds the device.
        const deleted = server(new Set(["token-phone"]), asked, {
          delete: (token) => store.ended(token),
        });

        yield* Effect.gen(function* () {
          yield* Effect.forkChild(Deletion.forgetWhenDeleted(leave), { startImmediately: true });
          yield* signIn("lena", "token-phone");
          yield* Deletion.deleteAccount(leave, report);

          expect({
            left: [...new Set(yield* Ref.get(left))],
            now: yield* store.current,
          }).toEqual({
            left: ["lena"],
            now: Option.none(),
          });
        }).pipe(Effect.provide(deleted));
      }).pipe(Effect.provide(device)),
  );

  // Lena's answer got lost, and pressed again, the question whether her session went with her
  // account meets a busy server. She waits on the screen, so it's asked a few times, then she's told.
  it.effect(
    "a deletion asked again after a lost answer asks a few times whether it went through",
    () =>
      Effect.gen(function* () {
        const asked = yield* Queue.unbounded<string>();
        const { left, leave, report, reported } = yield* leaving;
        const deletes = yield* Ref.make(0);
        const tries = yield* Ref.make(0);

        const busy = server(new Set(), asked, {
          delete: () =>
            Effect.andThen(
              Ref.update(deletes, (n) => n + 1),
              Effect.fail(AccountDeletion.SignedOut.make()),
            ),
          endedBy: () =>
            Effect.andThen(
              Ref.update(tries, (n) => n + 1),
              Effect.fail(DeletionServer.Unreachable.make()),
            ),
        });

        yield* Effect.gen(function* () {
          yield* signIn("lena", "token-gone");

          const deleting = yield* Effect.forkChild(Deletion.deleteAccount(leave, report), {
            startImmediately: true,
          });

          yield* TestClock.adjust("1 minute");
          const refused = yield* deleting.pipe(Fiber.join, Effect.flip);

          expect({
            refused: refused._tag === "Deletion.Problem" ? refused.reason : refused._tag,
            deletes: yield* Ref.get(deletes),
            tries: yield* Ref.get(tries),
            left: yield* Ref.get(left),
            reported: yield* Ref.get(reported),
          }).toEqual({ refused: "offline", deletes: 1, tries: 4, left: [], reported: ["offline"] });
        }).pipe(Effect.provide(busy));
      }).pipe(Effect.provide(device)),
  );

  // The server deleted Lena's account, but its answer got lost, so the screen still shows the
  // button. Pressed again, the server no longer knows her session.
  it.effect(
    "a deletion asked again after a lost answer leaves the device; an expired session doesn't",
    () =>
      Effect.gen(function* () {
        const asked = yield* Queue.unbounded<string>();
        const { left, leave, report } = yield* leaving;
        const signedOut = { delete: () => Effect.fail(AccountDeletion.SignedOut.make()) };

        yield* signIn("lena", "token-gone");
        yield* Deletion.deleteAccount(leave, report).pipe(
          Effect.provide(server(new Set(["token-gone"]), asked, signedOut)),
        );
        const afterLostAnswer = yield* Ref.get(left);

        yield* signIn("tom", "token-expired");

        const expired = yield* Effect.flip(
          Deletion.deleteAccount(leave, report).pipe(
            Effect.provide(server(new Set(), asked, signedOut)),
          ),
        );

        expect({
          afterLostAnswer,
          expired: expired._tag === "Deletion.Problem" ? expired.reason : expired._tag,
          left: yield* Ref.get(left),
        }).toEqual({ afterLostAnswer: ["lena"], expired: "signed-out", left: ["lena"] });
      }).pipe(Effect.provide(device)),
  );

  it.effect(
    "a stale sign-in, no connection and a demo persona delete nothing and forget nothing",
    () =>
      Effect.gen(function* () {
        const asked = yield* Queue.unbounded<string>();
        const { left, leave, report } = yield* leaving;
        yield* signIn("lena", "token-phone");

        const refusals = yield* Effect.all(
          [
            Effect.flip(
              Deletion.deleteAccount(leave, report).pipe(
                Effect.provide(
                  server(new Set(), asked, {
                    delete: () => Effect.fail(AccountDeletion.NotFresh.make()),
                  }),
                ),
              ),
            ),
            Effect.flip(
              Deletion.deleteAccount(leave, report).pipe(
                Effect.provide(
                  server(new Set(), asked, {
                    delete: () => Effect.fail(DeletionServer.Unreachable.make()),
                  }),
                ),
              ),
            ),
            Effect.flip(
              Deletion.deleteAccount(leave, report).pipe(
                Effect.provide(
                  server(new Set(), asked, {
                    delete: () => Effect.fail(AccountDeletion.DemoAccount.make()),
                  }),
                ),
              ),
            ),
            Effect.flip(
              Deletion.deleteAccount(leave, report).pipe(
                Effect.provide(
                  server(new Set(), asked, {
                    delete: () => Effect.fail(Busy.TryAgain.make()),
                  }),
                ),
              ),
            ),
          ],
          { concurrency: 1 },
        );

        expect({
          reasons: refusals.map((error) =>
            error._tag === "Deletion.Problem" ? error.reason : error._tag,
          ),
          left: yield* Ref.get(left),
          holder: yield* holder,
        }).toEqual({
          reasons: ["not-fresh", "offline", "demo", "busy"],
          left: [],
          holder: Option.some("lena"),
        });
      }).pipe(Effect.provide(device)),
  );
});
