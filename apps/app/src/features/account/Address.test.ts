import { assert, describe, it } from "@effect/vitest";
import { Ports } from "@stu/sync/client";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";

import { AuthApiTesting } from "../../infra/auth/AuthApiTesting.ts";
import { AuthServerTesting } from "../../infra/auth/AuthServerTesting.ts";
import { PendingStep } from "../../infra/auth/PendingStep.ts";
import { PendingStepTesting } from "../../infra/auth/PendingStepTesting.ts";
import { SessionStore } from "../../infra/auth/SessionStore.ts";
import { Device } from "../../infra/device/Device.ts";
import { DeviceSessions } from "../../infra/keychain/DeviceSessions.ts";
import { KeychainTesting } from "../../infra/keychain/KeychainTesting.ts";
import { Address } from "./Address.ts";

const server = Layer.succeed(Ports.Server)({ origin: new URL("https://one.example") });
const phone = Device.layer({ name: "phone" });

/** Noa signed up with the Notfallkarte only. */
const noa: AuthServerTesting.Account = {
  id: "noa",
  email: AuthServerTesting.noAddress,
  password: "",
  confirmed: true,
  passkeys: [],
  card: true,
};

const email = "noa@example.org";
const password = Option.some("noas-passwort-123");

/** One device: each run starts the app with empty memory, the same keychain and the same steps. */
const device = Effect.gen(function* () {
  const { keychain } = yield* KeychainTesting.make;
  const steps = Layer.succeedContext(yield* Layer.build(PendingStepTesting.layer));

  return <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.provide(
      effect,
      Address.layer.pipe(
        Layer.provideMerge(Layer.mergeAll(steps, SessionStore.layer)),
        Layer.provideMerge(DeviceSessions.layer),
        Layer.provide(Layer.mergeAll(keychain, phone, server)),
      ),
    );
});

const signIn = (account: string, publicComputer = false) =>
  SessionStore.Service.use((store) =>
    store.signedIn(
      { accountId: account, token: Redacted.make(`token-${account}`), demo: false },
      publicComputer,
    ),
  ).pipe(Effect.andThen(following(Option.some(account))));

/** Waits until the address follows the account the device holds. */
const following = (account: Option.Option<string>) =>
  Address.Service.use(({ standing }) =>
    SubscriptionRef.changes(standing).pipe(
      Stream.filter((now) => Option.getOrNull(now.account) === Option.getOrNull(account)),
      Stream.runHead,
    ),
  );

const signOut = SessionStore.Service.use((store) => store.forget).pipe(
  Effect.andThen(following(Option.none())),
);

/** What Profil's row says: the address or that there is none, and the address waiting. */
const shown = Address.Service.use(({ standing }) =>
  Effect.map(SubscriptionRef.get(standing), ({ known, waiting }) => [
    known._tag === "Confirmed" ? known.email : known._tag,
    Option.getOrElse(
      Option.map(waiting, (each) => each.email),
      () => "nothing waits",
    ),
  ]),
);

const kept = PendingStep.Store.use((store) => Effect.map(store.get("address"), Option.isSome));

/** Why a step failed, as its screen says it. */
const reason = <A, R>(step: Effect.Effect<A, Address.Problem, R>) =>
  Effect.map(Effect.flip(step), (problem) => problem.reason);

describe("Address", () => {
  it.effect("adds an address with its code and a password, and takes it off again", () =>
    Effect.gen(function* () {
      const run = yield* device;
      const { accounts, layer } = yield* AuthServerTesting.make([noa]);

      const steps = yield* Effect.gen(function* () {
        yield* signIn("noa");
        yield* Address.read;

        const before = yield* shown;

        yield* Address.request(` ${email} `);

        const waiting = yield* shown;
        const wrong = yield* reason(Address.confirm("000000", password));

        yield* Address.confirm(AuthServerTesting.code, password);

        const added = [yield* shown, yield* Ref.get(accounts)];

        yield* Address.remove(email);

        return { before, waiting, wrong, added, removed: [yield* shown, yield* Ref.get(accounts)] };
      }).pipe(run, Effect.provide(layer));

      assert.deepStrictEqual(steps, {
        before: ["Missing", "nothing waits"],
        waiting: ["Missing", email],
        wrong: "wrong-code",
        added: [[email, "nothing waits"], [{ ...noa, email, password: "noas-passwort-123" }]],
        removed: [["Missing", "nothing waits"], [noa]],
      });
    }),
  );

  // The code may have set its password already, so the same call again must end the wait, and so
  // must the next look at the address where the student left the step instead.
  it.effect("ends the wait after a confirmation whose answer was lost", () =>
    Effect.gen(function* () {
      const lost = (then: typeof Address.read) =>
        Effect.gen(function* () {
          const run = yield* device;
          const { accounts, layer, lose } = yield* AuthServerTesting.make([noa]);

          return yield* Effect.gen(function* () {
            yield* signIn("noa");
            yield* Address.request(email);
            yield* lose("/email-otp/change-email", "after");

            const why = yield* reason(Address.confirm(AuthServerTesting.code, password));
            const unsure = yield* shown;

            yield* then;

            const [account] = yield* Ref.get(accounts);

            return [why, unsure, yield* shown, account?.password];
          }).pipe(run, Effect.provide(layer));
        });

      const settled = ["offline", ["Unread", email], [email, "nothing waits"], "noas-passwort-123"];

      assert.deepStrictEqual(
        [
          yield* lost(Effect.orDie(Address.confirm(AuthServerTesting.code, password))),
          yield* lost(Address.read),
        ],
        [settled, settled],
      );
    }),
  );

  it.effect("comes back to the code after a restart, until the code is long expired", () =>
    Effect.gen(function* () {
      const run = yield* device;
      const { layer } = yield* AuthServerTesting.make([noa]);

      yield* Effect.andThen(signIn("noa"), Address.request(email)).pipe(run, Effect.provide(layer));

      yield* TestClock.adjust("70 minutes");

      const later = yield* run(shown);

      yield* TestClock.adjust("10 minutes");

      assert.deepStrictEqual(
        [later, yield* run(shown), yield* run(kept)],
        [["Unread", email], ["Unread", "nothing waits"], false],
      );
    }),
  );

  // A shared tablet: the next student must not find the address in Profil or on the device.
  it.effect("leaves nothing of the address behind once the account leaves the device", () =>
    Effect.gen(function* () {
      const run = yield* device;
      const { layer } = yield* AuthServerTesting.make([noa]);

      const left = yield* Effect.gen(function* () {
        yield* signIn("noa");
        yield* Address.read;
        yield* Address.request(email);

        const waiting = yield* kept;

        yield* signOut;

        const signedOut = [yield* shown, yield* kept];

        yield* signIn("tom");

        return { waiting, signedOut, tom: yield* shown };
      }).pipe(run, Effect.provide(layer));

      assert.deepStrictEqual(left, {
        waiting: true,
        signedOut: [["Unread", "nothing waits"], false],
        tom: ["Unread", "nothing waits"],
      });
    }),
  );

  // `AddressState.reading` reads again when the standing changes, and here the read fails in the same
  // tick, so one that publishes what it didn't change starts itself over for good.
  it.effect("publishes nothing when an ended session has nothing new to say", () =>
    Effect.gen(function* () {
      const run = yield* device;
      const { layer } = yield* AuthServerTesting.make([noa]);

      const published = yield* Effect.gen(function* () {
        yield* signIn("noa");
        yield* SessionStore.Service.use((store) => store.ended(Redacted.make("token-noa")));
        yield* Address.read;

        const { standing } = yield* Address.Service;
        const heard = yield* Ref.make<ReadonlyArray<string>>([]);

        yield* SubscriptionRef.changes(standing).pipe(
          Stream.runForEach(({ known }) => Ref.update(heard, (all) => [...all, known._tag])),
          Effect.forkChild({ startImmediately: true }),
        );
        yield* Address.read;
        yield* Address.read;
        yield* Effect.yieldNow;

        return yield* Ref.get(heard);
      }).pipe(run, Effect.provide(layer));

      // What it holds as the listening starts, and nothing after.
      assert.deepStrictEqual(published, ["Unanswered"]);
    }),
  );

  it.effect("keeps the wait in memory only on a public computer", () =>
    Effect.gen(function* () {
      const run = yield* device;
      const { layer } = yield* AuthServerTesting.make([noa]);

      const now = yield* Effect.gen(function* () {
        yield* signIn("noa", true);
        yield* Address.request(email);

        return [yield* shown, yield* kept];
      }).pipe(run, Effect.provide(layer));

      assert.deepStrictEqual(now, [["Unread", email], false]);
    }),
  );

  it.effect("keeps what a step just did over an answer that was on its way before", () =>
    Effect.gen(function* () {
      const run = yield* device;
      const asked = yield* Deferred.make<void>();
      const answer = yield* Deferred.make<Option.Option<string>>();

      const slow = AuthApiTesting.layer({
        address: () => Effect.andThen(Deferred.succeed(asked, undefined), Deferred.await(answer)),
        requestAddress: () => Effect.void,
        confirmAddress: () => Effect.void,
      });

      const now = yield* Effect.gen(function* () {
        yield* signIn("noa");
        yield* Address.request(email);

        const reading = yield* Effect.forkChild(Address.read);

        yield* Deferred.await(asked);
        yield* Address.confirm(AuthServerTesting.code, password);
        yield* Deferred.succeed(answer, Option.none());
        yield* Fiber.join(reading);

        return yield* shown;
      }).pipe(run, Effect.provide(slow));

      assert.deepStrictEqual(now, [email, "nothing waits"]);
    }),
  );

  // The student cancels while the code is on a slow network, and starts over with another address.
  it.effect("lets no late answer bring back a wait the student ended", () =>
    Effect.gen(function* () {
      const run = yield* device;
      const asked = yield* Deferred.make<void>();
      const answer = yield* Deferred.make<void>();
      const other = "noa@example.com";

      const slow = AuthApiTesting.layer({
        requestAddress: (_, to) =>
          to === other
            ? Effect.void
            : Effect.andThen(Deferred.succeed(asked, undefined), Deferred.await(answer)),
      });

      const now = yield* Effect.gen(function* () {
        yield* signIn("noa");
        yield* Address.request(other);

        const late = yield* Effect.forkChild(Address.request(email));

        yield* Deferred.await(asked);
        yield* Address.cancel;
        yield* Deferred.succeed(answer, undefined);
        yield* Fiber.join(late);

        return yield* shown;
      }).pipe(run, Effect.provide(slow));

      assert.deepStrictEqual(now, ["Unread", "nothing waits"]);
    }),
  );

  // Another device changed the address while this one asked "E-Mail-Adresse entfernen?" for the old.
  it.effect("removes only the address the student agreed to", () =>
    Effect.gen(function* () {
      const run = yield* device;
      const newer = { ...noa, email: "neu@example.org", password: "noas-passwort-123" };
      const { accounts, layer } = yield* AuthServerTesting.make([newer]);

      const now = yield* Effect.gen(function* () {
        yield* signIn("noa");
        yield* Address.remove(email);

        return [yield* shown, yield* Ref.get(accounts)];
      }).pipe(run, Effect.provide(layer));

      assert.deepStrictEqual(now, [["neu@example.org", "nothing waits"], [newer]]);
    }),
  );

  // Offline at start the device goes by what it sent; after that, by what the server says.
  it("asks for a password exactly while the account has no address", () => {
    const { Unread, Missing, Confirmed } = Address.Known;

    const waiting = {
      email,
      sentAt: DateTime.makeUnsafe("2026-12-24T12:00:00Z"),
      setsPassword: false,
    };

    assert.deepStrictEqual(
      [
        Address.asksPassword(Unread(), waiting),
        Address.asksPassword(Unread(), { ...waiting, setsPassword: true }),
        Address.asksPassword(Missing(), waiting),
        Address.asksPassword(Confirmed({ email: "alt@example.org" }), {
          ...waiting,
          setsPassword: true,
        }),
      ],
      [false, true, true, false],
    );
  });
});
