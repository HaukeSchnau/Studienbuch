import { assert, describe, it } from "@effect/vitest";
import { Keys } from "@stu/api/Keys";
import { AccountKey, CryptoSuite, RecoveryCode, Wrapper } from "@stu/e2ee";
import { EmptyPrfWrapper, TestCrypto } from "@stu/e2ee/testing";
import { Ports } from "@stu/sync/client";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { SessionStore } from "../../infra/auth/SessionStore.ts";
import { Device } from "../../infra/device/Device.ts";
import { DeviceSessions } from "../../infra/keychain/DeviceSessions.ts";
import { Keychain } from "../../infra/keychain/Keychain.ts";
import { MemoryKeychain } from "../../infra/keychain/MemoryKeychain.ts";
import { EngineScope } from "../../infra/runtime/EngineScope.ts";
import { KeyServer } from "./KeyServer.ts";
import { KeyServerTesting } from "./KeyServerTesting.ts";
import { NotebookKeys } from "./NotebookKeys.ts";
import { NotebookKeysTesting } from "./NotebookKeysTesting.ts";

const account = "lena";

type FakeServer = KeyServerTesting.Fake;

const fakeServer = KeyServerTesting.make;

/** A card typed to sign in, which the student has. */
const typed = (code: Redacted.Redacted<Uint8Array>) =>
  NotebookKeys.takeCard({ code, endsAtSaved: false, unsaved: false });

/** A new account's card, which the card step shows. */
const fresh = (code: Redacted.Redacted<Uint8Array>, endsAtSaved = false) =>
  NotebookKeys.holdCard({ code, endsAtSaved, unsaved: true });

/** "Notfallkarte erstellen" with an answer that arrives, and the student saved it. Answers its text. */
const createCard = Effect.map(
  Effect.tap(NotebookKeys.replaceCard, () => NotebookKeysTesting.cardSaved),
  (made) => made.text,
);

/** How Lena signed in on a device: `demo` at a demo account's address with a password. */
interface Setup {
  readonly publicComputer?: boolean;
  readonly demo?: boolean;
  /** The notebook's older keys never arrived, so it can't renew. */
  readonly keysMissing?: boolean;
  /** Reads of secrets yield after reading, as IndexedDB and the keychain do, so steps interleave. */
  readonly slowSecrets?: boolean;
}

/** `secrets` whose reads yield after reading, so another fiber runs before the value is used. */
const slow = <E, R>(secrets: Layer.Layer<Ports.DeviceSecrets, E, R>) =>
  Layer.effect(Ports.DeviceSecrets)(
    Effect.map(Ports.DeviceSecrets, (inner) =>
      Ports.DeviceSecrets.of({
        ...inner,
        get: (name) => Effect.tap(inner.get(name), () => Effect.yieldNow),
      }),
    ),
  ).pipe(Layer.provide(secrets));

/** One device of Lena's: its own secrets, a keyring that keeps what it unlocked, and the server. */
const device = (
  server: FakeServer,
  { publicComputer = false, demo = false, keysMissing = false, slowSecrets = false }: Setup = {},
) =>
  Effect.gen(function* () {
    const unlocked = yield* Ref.make<ReadonlyArray<AccountKey.Keys>>([]);
    // The renewals the device keeps to send again.
    const renewals = yield* Ref.make<ReadonlyArray<Keys.Kept>>([]);
    // The session the device's calls come from, which a sign-in replaces.
    const serverSession = yield* Ref.make(yield* server.signIn);

    const keyring = Layer.effect(NotebookKeys.Keyring)(
      Effect.gen(function* () {
        const secrets = yield* Ports.DeviceSecrets;
        const pins = yield* Ports.KeyPin;
        const suite = yield* CryptoSuite.Service;

        // As the engine does once a key is in, unless the device pinned a newer one.
        const pin = Effect.fn("TestDevice.pin")(function* (keys: AccountKey.Keys) {
          const own = yield* AccountKey.pinOf(yield* AccountKey.record(keys, "first"));
          const kept = yield* pins.get;

          if (Option.isNone(kept) || kept.value.generation < own.generation) yield* pins.set(own);
        });

        // As the engine does, the keys it holds already change nothing. It keeps any other key:
        // the engine's floor is `Keyring.test`'s, and these tests check the app's own.
        const unlock = (keys: AccountKey.Keys) =>
          Effect.flatMap(Ref.get(unlocked), (all) => {
            const last = all.at(-1);

            const same =
              last !== undefined &&
              last.generation === keys.generation &&
              [...last.signingKey].join() === [...keys.signingKey].join();

            return same
              ? Effect.void
              : Effect.andThen(
                  secrets.set("root-key", Redacted.value(keys.rootKey)),
                  Ref.update(unlocked, (each) => [...each, keys]),
                );
          }).pipe(
            Effect.andThen(pin(keys)),
            Effect.provideService(CryptoSuite.Service, suite),
            Effect.catchTags({ "E2ee.Malformed": Effect.die }),
          );

        // As the engine does: the device's own seal of the newest key (`Keys.ownSeal`), opened
        // with its seed.
        const renewTo = Effect.fn("TestDevice.renewTo")(function* (generation: number) {
          const last = (yield* Ref.get(unlocked)).at(-1);
          const seed = yield* secrets.get("device-seed");

          if (last === undefined || Option.isNone(seed)) return false;
          const own = yield* server.ownSeal(yield* Ref.get(serverSession));

          if (Option.isNone(own)) return false;
          const { seal, records, kept } = own.value;
          const trusted = yield* AccountKey.record(last, "first");

          const keys = yield* Effect.result(
            Wrapper.renewed(Redacted.make(seed.value), seal.wrapperId, trusted, seal, records),
          );

          if (Result.isFailure(keys) || keys.success.generation < generation) return false;
          yield* Ref.update(renewals, (all) => [
            ...all,
            ...kept.filter(({ receipt }) => all.every((each) => each.receipt !== receipt)),
          ]);
          yield* unlock(keys.success);

          return true;
        });

        return NotebookKeys.Keyring.of({
          unlock: (keys) => unlock(keys),
          // As the engine does: the keys it installed last, which it derives no second time.
          held: (generation) =>
            Effect.map(Ref.get(unlocked), (all) =>
              Option.filter(
                Option.fromNullishOr(all.at(-1)),
                (keys) => keys.generation === generation,
              ),
            ),
          renewTo: (generation) =>
            renewTo(generation).pipe(
              Effect.provideService(CryptoSuite.Service, suite),
              Effect.orDie,
            ),
          // No notebook was sealed on these devices.
          rekey: () =>
            keysMissing ? Effect.succeedNone : Effect.succeedSome({ boxes: [], basis: [] }),
          keep: (renewal) => Ref.update(renewals, (all) => [...all, renewal]),
          keepServed: Ref.get(serverSession).pipe(
            Effect.flatMap(server.ownSeal),
            Effect.flatMap((own) =>
              Ref.update(renewals, (all) => [
                ...all,
                ...Option.match(own, { onNone: () => [], onSome: ({ kept }) => kept }).filter(
                  ({ receipt }) => all.every((each) => each.receipt !== receipt),
                ),
              ]),
            ),
          ),
          toResend: (newest) =>
            Effect.map(Ref.get(renewals), (all) =>
              all
                .filter(({ rotation }) => rotation.record.generation > newest)
                .sort((a, b) => a.rotation.record.generation - b.rotation.record.generation),
            ),
          opened: () => Effect.void,
        });
      }),
    );

    const session = Layer.succeed(Ports.Session)({
      accountId: account,
      token: Effect.map(Ref.get(serverSession), (id) => Option.some(Redacted.make(id))),
      changes: Stream.empty,
      ended: () => Effect.void,
    });

    const signedIn = SessionStore.layer.pipe(
      Layer.provide(DeviceSessions.layer),
      Layer.provide(Layer.succeed(Ports.Server)({ origin: new URL("https://one.example") })),
    );

    const context = yield* Layer.build(
      Layer.mergeAll(keyring, signedIn, NotebookKeys.guard).pipe(
        Layer.provideMerge(session),
        Layer.provideMerge(
          Layer.mergeAll(
            Device.layer({ name: "test" }),
            Layer.succeed(Device.PublicComputer)(publicComputer),
          ),
        ),
        Layer.provideMerge(
          Layer.merge(
            slowSecrets ? slow(Keychain.secrets("test")) : Keychain.secrets("test"),
            Keychain.keyPin("test"),
          ),
        ),
        Layer.provideMerge(MemoryKeychain.layer()),
        Layer.provideMerge(Layer.succeed(KeyServer.Service)(server.server)),
      ),
    );

    const run = <A, E>(
      effect: Effect.Effect<
        A,
        E,
        | NotebookKeys.Keyring
        | NotebookKeys.Guard
        | NotebookKeys.PasskeyAtHand
        | Ports.Session
        | SessionStore.Service
        | Ports.DeviceSecrets
        | Ports.KeyPin
        | Device.PublicComputer
        | KeyServer.Service
        | CryptoSuite.Service
      >,
    ) =>
      Effect.flatMap(Ref.get(serverSession), (current) =>
        Effect.provide(Effect.provideService(effect, KeyServerTesting.Caller, current), context),
      );

    yield* run(
      Effect.flatMap(SessionStore.Service, (store) =>
        store.signedIn({ accountId: account, token: Redacted.make("token"), demo }, publicComputer),
      ),
    );

    const rootKey = run(
      Effect.flatMap(Ports.DeviceSecrets, (secrets) => secrets.get("root-key")),
    ).pipe(Effect.map(Option.map((bytes) => [...bytes].join(","))));

    const seed = run(Effect.flatMap(Ports.DeviceSecrets, (secrets) => secrets.get("device-seed")));

    return { run, unlocked, rootKey, seed, serverSession };
  });

/** The reason a key operation was refused, or the tag of any other failure. */
const reasonOf = <A, R>(
  effect: Effect.Effect<A, NotebookKeys.Problem | Ports.SecretsUnavailable, R>,
) =>
  Effect.map(Effect.flip(effect), (error) =>
    error._tag === "NotebookKeys.Problem" ? error.reason : error._tag,
  );

/**
 * The key upkeep as `KeysState.reconciled` runs it, again only while a round says there is more, and
 * `rounds` at most. Answers how the last one stood.
 */
const upkeep = (rounds = 5) =>
  Effect.gen(function* () {
    const stood = yield* Ref.make(Option.none<NotebookKeys.Reconciled>());
    const round = NotebookKeys.upkeep((stands) => Ref.set(stood, Option.some(stands)));

    yield* Effect.repeat(round, { while: (more) => more, times: rounds - 1 });

    return Option.getOrThrow(yield* Ref.get(stood));
  });

describe("NotebookKeys", () => {
  it("only the server's answer locks the notebook, and any other end of a try says why", () => {
    const unlocked = NotebookKeys.Status.Unlocked();
    const refused = Ports.SecretsUnavailable.make({ secret: "root-key" });
    const busy = NotebookKeys.Status.Unanswered({ why: "busy" });
    const none = Option.none();

    for (const [status, readable, locked, unopened] of [
      [AsyncResult.initial(), none, false, none],
      [AsyncResult.initial(true), none, false, none],
      [AsyncResult.success(unlocked), Option.some(true), false, none],
      [
        AsyncResult.success(NotebookKeys.Status.Locked({ opens: Option.none() })),
        Option.some(false),
        true,
        none,
      ],
      [AsyncResult.success(NotebookKeys.Status.NotHere()), Option.some(false), true, none],
      [AsyncResult.success(busy), Option.some(false), false, Option.some("busy")],
      [AsyncResult.fail(refused), Option.some(false), false, Option.some("not-stored")],
      [
        AsyncResult.fail(refused, { previousSuccess: Option.some(AsyncResult.success(unlocked)) }),
        Option.some(true),
        false,
        none,
      ],
    ] as const) {
      assert.deepStrictEqual(
        [NotebookKeys.unlocked(status), NotebookKeys.locked(status), NotebookKeys.unopened(status)],
        [readable, locked, unopened],
      );
    }
  });

  // Deriving an account's keys computes two public keys, a tenth of a second or more on a phone.
  // The first device derives them for its new key; the key upkeep and the summary that "Profil"
  // shows take them from the engine.
  it.effect("a start's key steps derive the account's keys once", () =>
    Effect.gen(function* () {
      const derived = yield* Ref.make(0);

      const counting = Layer.effect(CryptoSuite.Service)(
        Effect.map(CryptoSuite.Service, (suite) =>
          CryptoSuite.Service.of({
            ...suite,
            sign: {
              ...suite.sign,
              publicKey: (seed) =>
                Effect.andThen(
                  Ref.update(derived, (n) => n + 1),
                  suite.sign.publicKey(seed),
                ),
            },
          }),
        ),
      ).pipe(Layer.provide(TestCrypto.layer("NotebookKeys.test")));

      const steps = yield* Effect.gen(function* () {
        const phone = yield* device(yield* fakeServer);
        const status = (yield* phone.run(NotebookKeys.status))._tag;
        const reconciled = yield* phone.run(NotebookKeys.reconcile);
        const { methods } = yield* phone.run(NotebookKeys.summary);

        return { status, reconciled, methods: methods.length };
      }).pipe(Effect.scoped, Effect.provide(counting));

      assert.deepStrictEqual(
        { ...steps, derived: yield* Ref.get(derived) },
        { status: "Unlocked", reconciled: "current", methods: 1, derived: 1 },
      );
    }),
  );

  it.effect(
    "the first device starts the key, and a second device opens it with the Notfallkarte",
    () =>
      Effect.gen(function* () {
        const server = yield* fakeServer;
        const phone = yield* device(server);
        const laptop = yield* device(server);

        const first = yield* phone.run(NotebookKeys.status);
        const code = Redacted.value(yield* phone.run(createCard));
        const locked = yield* laptop.run(NotebookKeys.status);

        const typo = yield* reasonOf(
          laptop.run(NotebookKeys.unlockWithCode(`${code.slice(0, -1)}X`)),
        );

        yield* laptop.run(NotebookKeys.unlockWithCode(code.toLowerCase()));
        // As the account's key status does once the device holds its key.
        yield* laptop.run(NotebookKeys.reconcile);

        const { records, wrappers } = yield* Ref.get(server.stored);
        const [record] = records;
        const [opened] = yield* Ref.get(laptop.unlocked);

        assert.deepStrictEqual(
          {
            first: first._tag,
            locked: locked._tag,
            typo,
            laptop: (yield* laptop.run(NotebookKeys.status))._tag,
            sameKey: Option.getOrUndefined(yield* laptop.rootKey),
            kinds: wrappers.map(({ statement }) => statement.kind),
          },
          {
            first: "Unlocked",
            locked: "Locked",
            typo: "typo",
            laptop: "Unlocked",
            sameKey: Option.getOrUndefined(yield* phone.rootKey),
            kinds: [Wrapper.kindByte.device, Wrapper.kindByte.code, Wrapper.kindByte.device],
          },
        );
        assert.isTrue(
          opened !== undefined && record !== undefined && AccountKey.matches(opened, record),
        );
      }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  // An account without an address that signed up on a public computer has a card that signs in
  // and no notebook yet. Its first own device starts the key, and the card must open it too.
  it.effect(
    "a card that signed in gets its wrapper and login on the first device, then opens the next one",
    () =>
      Effect.gen(function* () {
        const server = yield* fakeServer;
        const phone = yield* device(server);
        const laptop = yield* device(server);
        const { bytes: code } = yield* RecoveryCode.generate;

        yield* phone.run(NotebookKeys.status);
        yield* phone.run(typed(code));
        // A second sign-in with the same card sends nothing new.
        yield* phone.run(typed(code));

        const locked = yield* laptop.run(NotebookKeys.status);
        yield* laptop.run(typed(code));

        const { wrappers } = yield* Ref.get(server.stored);

        assert.deepStrictEqual(
          {
            logins: yield* Ref.get(server.logins),
            kinds: wrappers.map(({ statement }) => statement.kind),
            locked: locked._tag,
            laptop: (yield* laptop.run(NotebookKeys.status))._tag,
            sameKey: Option.getOrUndefined(yield* laptop.rootKey),
            left: [
              Option.isSome(yield* phone.run(NotebookKeys.pendingCard)),
              Option.isSome(yield* laptop.run(NotebookKeys.pendingCard)),
            ],
          },
          {
            logins: [(yield* NotebookKeys.cardLogin(code)).pipe(Redacted.value, Option.some)],
            kinds: [Wrapper.kindByte.device, Wrapper.kindByte.code],
            locked: "Locked",
            laptop: "Unlocked",
            sameKey: Option.getOrUndefined(yield* phone.rootKey),
            left: [false, false],
          },
        );
      }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  // Two key steps at once on a first device, the first one's answer lost (Sol N3): each could make
  // a key, and the second's refusal would delete the first's, which the server kept.
  it.effect(
    "two overlapping first keys with a lost answer end with one key, here and on the server",
    () =>
      Effect.gen(function* () {
        const server = yield* fakeServer;
        const phone = yield* device(server, { slowSecrets: true });
        yield* Ref.set(server.loseAnswer, true);

        yield* phone.run(
          Effect.all([NotebookKeys.status, NotebookKeys.status], { concurrency: "unbounded" }),
        );

        const after = yield* phone.run(NotebookKeys.status);
        const { records } = yield* Ref.get(server.stored);
        const [record] = records;
        const [opened] = yield* Ref.get(phone.unlocked);

        assert.deepStrictEqual(
          { after: after._tag, records: records.length },
          {
            after: "Unlocked",
            records: 1,
          },
        );
        assert.isTrue(
          opened !== undefined && record !== undefined && AccountKey.matches(opened, record),
          "the device holds the key the server published",
        );
      }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  // A new account's card is its way back as soon as its first device has the key: that device may
  // be gone before the student presses "Ich habe ihn aufgeschrieben".
  it.effect(
    "the first device's key sends the held card with its login, so the card opens the next device",
    () =>
      Effect.gen(function* () {
        const server = yield* fakeServer;
        const phone = yield* device(server);
        const laptop = yield* device(server);
        const { bytes: code } = yield* RecoveryCode.generate;

        yield* phone.run(fresh(code));
        // The account's key status, before the student ever presses "Ich habe ihn aufgeschrieben".
        yield* phone.run(NotebookKeys.settle);

        const locked = yield* laptop.run(NotebookKeys.status);
        yield* laptop.run(typed(code));

        // The press and the key status at once, on another account's first device.
        const other = yield* fakeServer;
        const tablet = yield* device(other);
        const { bytes: second } = yield* RecoveryCode.generate;
        yield* tablet.run(fresh(second, true));

        yield* tablet.run(
          Effect.all([NotebookKeys.settle, NotebookKeys.settle], { concurrency: "unbounded" }),
        );

        const cards = (stored: KeyServerTesting.Stored) =>
          stored.wrappers.filter(({ statement }) => statement.kind === Wrapper.kindByte.code)
            .length;

        assert.deepStrictEqual(
          {
            login: (yield* Ref.get(server.logins)).filter(Option.isSome),
            locked: locked._tag,
            laptop: (yield* laptop.run(NotebookKeys.status))._tag,
            sameKey: Option.getOrUndefined(yield* laptop.rootKey),
            cards: [cards(yield* Ref.get(server.stored)), cards(yield* Ref.get(other.stored))],
          },
          {
            login: [(yield* NotebookKeys.cardLogin(code)).pipe(Redacted.value, Option.some)],
            locked: "Locked",
            laptop: "Unlocked",
            sameKey: Option.getOrUndefined(yield* phone.rootKey),
            cards: [1, 1],
          },
        );
      }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  // The server took a new account's first key, and its answer was lost, so the key status says
  // Offline. "Ich habe ihn aufgeschrieben" after the network is back must not need a restart.
  it.effect(
    "saving the held card settles a first key whose answer was lost, then sends the card",
    () =>
      Effect.gen(function* () {
        const server = yield* fakeServer;
        const phone = yield* device(server);
        const { bytes: code } = yield* RecoveryCode.generate;
        yield* phone.run(fresh(code));
        yield* Ref.set(server.loseAnswer, true);
        const lost = yield* phone.run(NotebookKeys.status);

        // "Ich habe ihn aufgeschrieben".
        const pressed = yield* phone.run(NotebookKeys.settle);
        const { wrappers } = yield* Ref.get(server.stored);

        assert.deepStrictEqual(
          {
            lost: lost._tag,
            pressed: [pressed.status._tag, pressed.card],
            cards: wrappers.filter(({ statement }) => statement.kind === Wrapper.kindByte.code)
              .length,
            // Still unsaved: the card step goes on.
            kept: Option.map(yield* phone.run(NotebookKeys.pendingCard), (card) => card.unsaved),
          },
          {
            lost: "Unanswered",
            pressed: ["Unlocked", Option.none<NotebookKeys.Reason>()],
            cards: 1,
            kept: Option.some(true),
          },
        );
      }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  // A public computer keeps the key in the tab's memory, so it starts one only with a card that
  // outlives the tab. The card step offers no passkey there (Sol N1).
  it.effect(
    "a new card on a public computer starts the notebook's key there, and opens the own device",
    () =>
      Effect.gen(function* () {
        const server = yield* fakeServer;
        const kiosk = yield* device(server, { publicComputer: true });
        const own = yield* device(server);
        const { bytes: code, text } = yield* RecoveryCode.generate;
        yield* kiosk.run(fresh(code));
        const atKiosk = (yield* kiosk.run(NotebookKeys.settle)).status;
        yield* kiosk.run(NotebookKeysTesting.cardSaved);
        const kioskKeeps = Option.isSome(yield* kiosk.run(NotebookKeys.pendingCard));

        const card = yield* text.pipe(Redacted.value, NotebookKeys.typedCard);
        const opened = (yield* own.run(typed(card))).status;

        const unsaved = {
          code,
          text,
          endsAtSaved: false,
          unsaved: true,
          replacing: false,
          replaced: false,
          late: false,
          typed: false,
        };

        assert.deepStrictEqual(
          {
            next: [
              NotebookKeys.afterSaved(unsaved, true),
              NotebookKeys.afterSaved(unsaved, false),
              NotebookKeys.afterSaved({ ...unsaved, endsAtSaved: true }, false),
            ],
            atKiosk: atKiosk._tag,
            kioskKeeps,
            opened: opened._tag,
            sameKey: Option.getOrUndefined(yield* own.rootKey),
          },
          {
            next: ["read-back", "passkey", "done"],
            atKiosk: "Unlocked",
            kioskKeeps: false,
            opened: "Unlocked",
            sameKey: Option.getOrUndefined(yield* kiosk.rootKey),
          },
        );
      }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  // The card that signed in on the account's first own device waits through a first key whose
  // answer was lost, and goes out with the retry (Sol N1).
  it.effect(
    "a typed card outlives an Offline first key, goes out with the retry and opens a third device",
    () =>
      Effect.gen(function* () {
        const server = yield* fakeServer;
        const own = yield* device(server);
        const third = yield* device(server);
        const { bytes: code } = yield* RecoveryCode.generate;
        yield* Ref.set(server.loseAnswer, true);

        const offline = yield* own.run(typed(code));
        const keptOffline = Option.isSome(yield* own.run(NotebookKeys.pendingCard));
        // The engine reaches the server again, and the key status runs once more.
        const retried = yield* own.run(NotebookKeys.settle);

        const locked = yield* third.run(NotebookKeys.status);
        const opened = yield* third.run(typed(code));

        assert.deepStrictEqual(
          {
            offline: [offline.status._tag, offline.card],
            keptOffline,
            retried: [retried.status._tag, retried.card],
            left: Option.isSome(yield* own.run(NotebookKeys.pendingCard)),
            locked: locked._tag,
            opened: [opened.status._tag, opened.card],
            sameKey: Option.getOrUndefined(yield* third.rootKey),
          },
          {
            offline: ["Unanswered", Option.some("offline")],
            keptOffline: true,
            retried: ["Unlocked", Option.none<NotebookKeys.Reason>()],
            left: false,
            locked: "Locked",
            opened: ["Unlocked", Option.none<NotebookKeys.Reason>()],
            sameKey: Option.getOrUndefined(yield* own.rootKey),
          },
        );
      }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  it.effect(
    "a demo account's devices unlock with the key the server derives for it, and publish no wrapper",
    () =>
      Effect.gen(function* () {
        // As the demo seed publishes it (ADR 0027): generation 0 and no wrapper.
        const demo = yield* fakeServer;
        const rootKey = Redacted.make(new Uint8Array(32).fill(5));
        const keys = yield* AccountKey.derive(rootKey, account, 0);
        const record = yield* AccountKey.record(keys, "first");
        yield* Ref.set(demo.stored, { records: [record], wrappers: [] });
        yield* Ref.set(demo.demoKey, Option.some(rootKey));
        const tablet = yield* device(demo, { demo: true });
        const phone = yield* device(demo, { demo: true });
        const tabletStatus = yield* tablet.run(NotebookKeys.status);
        yield* tablet.run(NotebookKeys.reconcile);
        const phoneStatus = yield* phone.run(NotebookKeys.status);
        yield* phone.run(NotebookKeys.reconcile);

        // A server that answers `NotDemo`, then a demo key that doesn't derive the record.
        const other = yield* fakeServer;
        yield* Ref.set(other.stored, { records: [record], wrappers: [] });
        const laptop = yield* device(other, { demo: true });
        const refused = yield* laptop.run(NotebookKeys.status);
        yield* Ref.set(other.demoKey, Option.some(Redacted.make(new Uint8Array(32).fill(6))));
        const wrongKey = yield* laptop.run(NotebookKeys.status);

        // The demo key, and a record of another account that it derives.
        const tomsKeys = yield* AccountKey.derive(rootKey, "tom", 0);
        const toms = yield* AccountKey.record(tomsKeys, "first");
        yield* Ref.set(other.stored, { records: [toms], wrappers: [] });
        yield* Ref.set(other.demoKey, Option.some(rootKey));
        const otherAccount = yield* laptop.run(NotebookKeys.status);

        assert.deepStrictEqual(
          {
            tablet: tabletStatus._tag,
            phone: phoneStatus._tag,
            kept: Option.getOrUndefined(yield* phone.rootKey),
            seeds: [Option.isNone(yield* tablet.seed), Option.isNone(yield* phone.seed)],
            wrappers: (yield* Ref.get(demo.stored)).wrappers.length,
            refused: refused._tag,
            wrongKey: wrongKey._tag,
            otherAccount: otherAccount._tag,
            laptopKey: Option.isNone(yield* laptop.rootKey),
            asked: [yield* Ref.get(demo.demoAsked), yield* Ref.get(other.demoAsked)],
          },
          {
            tablet: "Unlocked",
            phone: "Unlocked",
            kept: [...Redacted.value(rootKey)].join(","),
            seeds: [true, true],
            wrappers: 0,
            refused: "Locked",
            wrongKey: "Locked",
            otherAccount: "Locked",
            laptopKey: true,
            asked: [2, 3],
          },
        );
      }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  // A dishonest server derives a record from a root key of its own, hides the account's device
  // wrappers and answers `Demo.rootKey` with that key.
  it.effect("takes a key from the server only after a sign-in at a demo address", () =>
    Effect.gen(function* () {
      const rootKey = Redacted.make(new Uint8Array(32).fill(7));
      const lenas = yield* AccountKey.derive(rootKey, account, 0);
      const own = yield* AccountKey.record(lenas, "first");

      const ordinary = yield* fakeServer;
      yield* Ref.set(ordinary.stored, { records: [own], wrappers: [] });
      yield* Ref.set(ordinary.demoKey, Option.some(rootKey));
      const notDemo = yield* device(ordinary);
      const planted = yield* notDemo.run(NotebookKeys.status);

      assert.deepStrictEqual(
        {
          planted: planted._tag,
          notDemoKey: Option.isNone(yield* notDemo.rootKey),
          asked: yield* Ref.get(ordinary.demoAsked),
        },
        { planted: "Locked", notDemoKey: true, asked: 0 },
      );
    }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  it.effect(
    "refuses a root key the server sealed to the card itself, and a forged anchor, and keeps nothing",
    () =>
      Effect.gen(function* () {
        const server = yield* fakeServer;
        const phone = yield* device(server);
        const laptop = yield* device(server);
        yield* phone.run(NotebookKeys.status);
        const code = yield* phone.run(createCard);
        const { wrappers } = yield* Ref.get(server.stored);
        const card = wrappers.find(({ statement }) => statement.kind === Wrapper.kindByte.code);

        if (card === undefined) return yield* Effect.die("The card wasn't stored");

        // The server holds the card's public key, so it can seal a root key of its own to it.
        const bytes = yield* code.pipe(Redacted.value, RecoveryCode.parse, Effect.fromResult);
        const own = Redacted.make(new Uint8Array(32).fill(66));
        const planted = yield* AccountKey.derive(own, account, 0);

        const method = {
          id: card.statement.id,
          kind: "code",
          place: "card",
          credentialId: "",
        } as const;

        const plantedSeal = (yield* Wrapper.create(method, bytes, planted)).seal;

        const anchor = (card.statement.anchor ?? new Uint8Array(32)).slice();
        anchor[0] = (anchor[0] ?? 0) ^ 1;

        const { statement } = card;

        const forged = Wrapper.Statement.make({
          format: statement.format,
          suite: statement.suite,
          id: statement.id,
          accountId: statement.accountId,
          kind: statement.kind,
          place: statement.place,
          credentialId: statement.credentialId,
          publicKey: statement.publicKey,
          anchorGeneration: statement.anchorGeneration,
          anchor,
          endorsedGeneration: statement.endorsedGeneration,
          endorsement: statement.endorsement,
        });

        yield* Ref.set(
          server.seals,
          Option.some([Keys.Sealed.make({ statement: card.statement, seal: plantedSeal })]),
        );

        const plantedKey = yield* reasonOf(
          laptop.run(code.pipe(Redacted.value, NotebookKeys.unlockWithCode)),
        );

        yield* Ref.set(
          server.seals,
          Option.some([Keys.Sealed.make({ statement: forged, seal: card.seal })]),
        );

        const forgedAnchor = yield* reasonOf(
          laptop.run(code.pipe(Redacted.value, NotebookKeys.unlockWithCode)),
        );

        assert.deepStrictEqual(
          {
            plantedKey,
            forgedAnchor,
            kept: Option.isNone(yield* laptop.rootKey),
            unlocked: (yield* Ref.get(laptop.unlocked)).length,
          },
          { plantedKey: "untrusted", forgedAnchor: "untrusted", kept: true, unlocked: 0 },
        );
      }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  it.effect(
    "a device that holds its key publishes its own generation 0 again, and never takes another chain, listed or answered as ChainExists",
    () =>
      Effect.gen(function* () {
        const server = yield* fakeServer;
        const phone = yield* device(server);
        yield* phone.run(NotebookKeys.status);
        const [record] = (yield* Ref.get(server.stored)).records;
        const held = yield* phone.rootKey;

        // A restore lost the chain, so the phone publishes its own again, from its own key.
        yield* Ref.set(server.stored, { records: [], wrappers: [] });
        const ownAgain = yield* phone.run(NotebookKeys.reconcile);
        const [republished] = (yield* Ref.get(server.stored)).records;

        // Another device's chain got there first. The phone keeps its key, adopts nothing and
        // says its key doesn't match the account's.
        const other = yield* device(server);
        yield* Ref.set(server.stored, { records: [], wrappers: [] });
        yield* other.run(NotebookKeys.status);
        const listed = yield* phone.run(NotebookKeys.reconcile);
        yield* Ref.set(server.hideRecords, true);
        const answered = yield* phone.run(NotebookKeys.reconcile);
        yield* Ref.set(server.hideRecords, false);

        assert.isTrue(
          record !== undefined &&
            republished !== undefined &&
            KeyServerTesting.samePublicKeys(record, republished),
        );
        assert.deepStrictEqual(
          {
            held: Option.getOrUndefined(yield* phone.rootKey),
            unlocks: (yield* Ref.get(phone.unlocked)).length,
            status: (yield* phone.run(NotebookKeys.status))._tag,
            stale: yield* reasonOf(phone.run(createCard)),
            matches: [ownAgain, listed, answered],
          },
          {
            held: Option.getOrUndefined(held),
            unlocks: 1,
            status: "Unlocked",
            stale: "stale",
            matches: ["current", "mismatch", "mismatch"],
          },
        );
      }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  it.effect(
    "Geräte und Schlüssel counts only what the server holds and the newest generation endorses",
    () =>
      Effect.gen(function* () {
        const server = yield* fakeServer;
        const phone = yield* device(server);
        yield* phone.run(NotebookKeys.status);
        const alone = yield* phone.run(NotebookKeys.summary);
        yield* phone.run(createCard);
        const withCard = yield* phone.run(NotebookKeys.summary);
        const { records, wrappers } = yield* Ref.get(server.stored);
        const [own, card] = wrappers;

        if (own === undefined || card === undefined) return yield* Effect.die("Missing wrappers");

        // A card endorsed by a key that isn't the account's, and the real card lost in a restore.
        const stranger = yield* AccountKey.derive(
          Redacted.make(new Uint8Array(32).fill(9)),
          account,
          0,
        );

        const code = Redacted.make(new Uint8Array(16).fill(4));
        const method = { id: "planted", kind: "code", place: "card", credentialId: "" } as const;
        const planted = Keys.Sealed.make(yield* Wrapper.create(method, code, stranger));
        yield* Ref.set(server.stored, { records, wrappers: [own, planted] });
        const restored = yield* phone.run(NotebookKeys.summary);

        assert.deepStrictEqual(
          [alone, withCard, restored].map(({ securedBy, methods }) => ({
            securedBy,
            methods: methods.map(({ kind, thisDevice }) => `${kind}${thisDevice ? " here" : ""}`),
          })),
          [
            { securedBy: "this-device", methods: ["device here"] },
            { securedBy: "card-or-passkey", methods: ["device here", "code"] },
            { securedBy: "this-device", methods: ["device here"] },
          ],
        );
      }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  // Lena pressed "Später": her phone holds the only copy of the key, and signing out deletes it.
  it.effect("signing out loses the notebook only where this device holds the only way in", () =>
    Effect.gen(function* () {
      const server = yield* fakeServer;
      const phone = yield* device(server);
      yield* phone.run(NotebookKeys.status);
      const alone = yield* phone.run(NotebookKeys.atSignOut);
      yield* Ref.set(server.offline, true);
      const offline = yield* phone.run(NotebookKeys.atSignOut);
      yield* Ref.set(server.offline, false);
      const card = yield* phone.run(createCard);
      const withCard = yield* phone.run(NotebookKeys.atSignOut);
      yield* Ref.set(server.offline, true);
      const offlineWithCard = yield* phone.run(NotebookKeys.atSignOut);
      yield* Ref.set(server.offline, false);
      const { records, wrappers } = yield* Ref.get(server.stored);

      // The server loses the card, as in a restore: the next check asks it again and knows.
      yield* Ref.set(server.stored, { records, wrappers: wrappers.slice(0, 1) });
      const cardLost = yield* phone.run(NotebookKeys.atSignOut);
      yield* Ref.set(server.stored, { records, wrappers });
      const laptop = yield* device(server);
      yield* laptop.run(NotebookKeys.status);
      const locked = yield* laptop.run(NotebookKeys.atSignOut);

      // The laptop opens the notebook, and the card is gone: the phone may go, but nothing secures it.
      yield* laptop.run(NotebookKeys.unlockWithCode(Redacted.value(card)));
      yield* laptop.run(NotebookKeys.reconcile);
      yield* Ref.update(server.stored, (held) => ({
        ...held,
        wrappers: held.wrappers.filter(({ statement }) => statement.kind !== Wrapper.kindByte.code),
      }));
      const twoDevices = yield* phone.run(NotebookKeys.atSignOut);
      const { securedBy } = yield* phone.run(NotebookKeys.summary);

      // A demo account's key comes from the server at every sign-in, and it has no wrapper.
      const demo = yield* fakeServer;
      const rootKey = Redacted.make(new Uint8Array(32).fill(5));
      const keys = yield* AccountKey.derive(rootKey, account, 0);
      yield* Ref.set(demo.stored, {
        records: [yield* AccountKey.record(keys, "first")],
        wrappers: [],
      });
      yield* Ref.set(demo.demoKey, Option.some(rootKey));
      const demoTablet = yield* device(demo, { demo: true });
      yield* demoTablet.run(NotebookKeys.status);
      const demoAccount = yield* demoTablet.run(NotebookKeys.atSignOut);

      // The server took a first device's key, and its answer was lost: only `pending-key` holds it.
      const unanswered = yield* fakeServer;
      yield* Ref.set(unanswered.loseAnswer, true);
      const tablet = yield* device(unanswered);
      const tabletStatus = yield* tablet.run(NotebookKeys.status);
      yield* Ref.set(unanswered.offline, true);
      const pending = yield* tablet.run(NotebookKeys.atSignOut);

      assert.deepStrictEqual(
        {
          alone,
          offline,
          withCard,
          offlineWithCard,
          cardLost,
          locked,
          twoDevices,
          securedBy,
          demoAccount,
          tabletStatus: tabletStatus._tag,
          pending,
        },
        {
          alone: "lost",
          offline: "unknown",
          withCard: "kept",
          offlineWithCard: "unknown",
          cardLost: "lost",
          locked: "kept",
          twoDevices: "devices",
          securedBy: "devices",
          demoAccount: "kept",
          tabletStatus: "Unanswered",
          pending: "unknown",
        },
      );
    }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  it.effect(
    "a card typed on a public computer starts a keyless account's key and sends its wrapper",
    () =>
      Effect.gen(function* () {
        const server = yield* fakeServer;
        const kiosk = yield* device(server, { publicComputer: true });
        const { bytes: code } = yield* RecoveryCode.generate;
        const started = (yield* kiosk.run(typed(code))).status;
        const { wrappers } = yield* Ref.get(server.stored);

        assert.deepStrictEqual(
          {
            started: started._tag,
            cards: wrappers.filter(({ statement }) => statement.kind === Wrapper.kindByte.code)
              .length,
            waits: Option.isSome(yield* kiosk.run(NotebookKeys.pendingCard)),
          },
          { started: "Unlocked", cards: 1, waits: false },
        );
      }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  it.effect(
    "a public computer without a card starts no notebook key and keeps no device seed",
    () =>
      Effect.gen(function* () {
        const server = yield* fakeServer;
        const kiosk = yield* device(server, { publicComputer: true });
        const first = yield* kiosk.run(NotebookKeys.status);
        const phone = yield* device(server);
        yield* phone.run(NotebookKeys.status);
        const code = Redacted.value(yield* phone.run(createCard));
        yield* kiosk.run(NotebookKeys.unlockWithCode(code));

        const seed = yield* kiosk.run(
          Effect.flatMap(Ports.DeviceSecrets, (secrets) => secrets.get("device-seed")),
        );

        assert.deepStrictEqual(
          {
            first: first._tag,
            unlocked: (yield* kiosk.run(NotebookKeys.status))._tag,
            seed: Option.isNone(seed),
            devices: (yield* Ref.get(server.stored)).wrappers.filter(
              ({ statement }) => statement.kind === Wrapper.kindByte.device,
            ).length,
          },
          { first: "NotHere", unlocked: "Unlocked", seed: true, devices: 1 },
        );
      }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  // recovery.md section 4: a synced passkey may give another output on another device.
  it.effect(
    "a passkey that gives a new output heals with a second wrapper, and a new device opens with it",
    () =>
      Effect.gen(function* () {
        const server = yield* fakeServer;
        const phone = yield* device(server);
        const laptop = yield* device(server);
        const outputA = Option.some(Redacted.make(new Uint8Array(32).fill(1)));
        const outputB = Option.some(Redacted.make(new Uint8Array(32).fill(2)));
        yield* phone.run(NotebookKeys.status);
        yield* phone.run(NotebookKeys.usePasskey("cred-1", outputA));
        yield* phone.run(NotebookKeys.usePasskey("cred-1", outputA));
        const before = yield* reasonOf(laptop.run(NotebookKeys.usePasskey("cred-1", outputB)));

        const atHand = yield* laptop.run(
          Effect.flatMap(NotebookKeys.PasskeyAtHand, (passkey) => passkey.get),
        );

        yield* phone.run(NotebookKeys.usePasskey("cred-1", outputB));
        yield* laptop.run(NotebookKeys.usePasskey("cred-1", outputB));

        assert.deepStrictEqual(
          {
            before,
            atHand,
            passkeyWrappers: (yield* Ref.get(server.stored)).wrappers.filter(
              ({ statement }) => statement.kind === Wrapper.kindByte.prf,
            ).length,
            laptop: Option.getOrUndefined(yield* laptop.rootKey),
          },
          {
            before: "passkey-no-match",
            atHand: Option.none(),
            passkeyWrappers: 2,
            laptop: Option.getOrUndefined(yield* phone.rootKey),
          },
        );
      }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  // "Kurz bestätigen" on a locked laptop with a passkey that gives no PRF output: the sign-in it made
  // is the confirmation, though the passkey can't open the notebook.
  it.effect("a passkey that confirmed a sign-in confirms, though it can't unlock the device", () =>
    Effect.gen(function* () {
      const server = yield* fakeServer;
      const phone = yield* device(server);
      const laptop = yield* device(server);
      yield* phone.run(NotebookKeys.status);

      const unlocking = yield* reasonOf(
        laptop.run(NotebookKeys.usePasskey("cred-1", Option.none())),
      );

      const confirmed = yield* Effect.exit(
        laptop.run(NotebookKeys.afterConfirmation("cred-1", Option.none())),
      );

      assert.deepStrictEqual(
        {
          unlocking,
          confirmed: Exit.isSuccess(confirmed),
          locked: Option.isNone(yield* laptop.rootKey),
        },
        { unlocking: "passkey-no-match", confirmed: true, locked: true },
      );
    }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  it.effect(
    "a removal makes the next reconcile renew the key: the card opens the new one, a device sealed to catches up, the removed one is behind, and a planted wrapper goes",
    () =>
      Effect.gen(function* () {
        const server = yield* fakeServer;
        const phone = yield* device(server);
        const laptop = yield* device(server);
        const tablet = yield* device(server);

        yield* phone.run(NotebookKeys.status);
        const code = Redacted.value(yield* phone.run(createCard));

        for (const other of [laptop, tablet]) {
          yield* other.run(NotebookKeys.unlockWithCode(code));
          yield* other.run(NotebookKeys.reconcile);
        }

        const { records, wrappers } = yield* Ref.get(server.stored);
        const tabletSeed = Option.getOrUndefined(yield* tablet.seed);

        const tabletKey =
          tabletSeed === undefined
            ? undefined
            : (yield* Wrapper.derive("device", Redacted.make(tabletSeed), account)).publicKey;

        const tabletWrapper = wrappers.find(
          ({ statement }) => [...statement.publicKey].join() === [...(tabletKey ?? [])].join(),
        );

        // A wrapper the server planted, which no key of the account endorsed.
        const intruder = yield* AccountKey.derive(
          Redacted.make(new Uint8Array(32).fill(8)),
          account,
          0,
        );

        const planted = Keys.Sealed.make(
          yield* Wrapper.create(
            { id: "planted", kind: "code", place: "card", credentialId: "" },
            Redacted.make(new Uint8Array(16).fill(9)),
            intruder,
          ),
        );

        yield* Ref.set(server.stored, { records, wrappers: [...wrappers, planted] });
        // The phone removed the tablet, whose wrapper's session ended with it.
        yield* Ref.set(server.unbound, [tabletWrapper?.statement.id ?? "tablet"]);
        yield* Ref.set(server.due, true);

        const stands = yield* phone.run(NotebookKeys.reconcile);
        const after = yield* Ref.get(server.stored);
        const kept = after.wrappers.map(({ statement }) => statement.id);
        const newest = after.records.at(-1);

        const holdsNewest = (unlocked: Ref.Ref<ReadonlyArray<AccountKey.Keys>>) =>
          Effect.map(Ref.get(unlocked), (all) => {
            const last = all.at(-1);

            return last !== undefined && newest !== undefined && AccountKey.matches(last, newest);
          });

        const laptopStands = yield* laptop.run(NotebookKeys.reconcile);
        const tabletStands = yield* tablet.run(NotebookKeys.reconcile);
        const newPhone = yield* device(server);
        yield* newPhone.run(NotebookKeys.unlockWithCode(code));
        // The tablet, behind, unlocks again with the card.
        yield* tablet.run(NotebookKeys.unlockWithCode(code));

        assert.deepStrictEqual(
          {
            stands,
            planted: kept.includes("planted"),
            generations: after.records.map((record) => record.generation),
            kept: after.wrappers.length,
            phone: yield* holdsNewest(phone.unlocked),
            laptopStands,
            laptop: yield* holdsNewest(laptop.unlocked),
            tabletStands,
            newPhone: yield* holdsNewest(newPhone.unlocked),
            tablet: yield* holdsNewest(tablet.unlocked),
          },
          {
            stands: "current",
            planted: false,
            generations: [0, 1],
            kept: 3,
            phone: true,
            laptopStands: "current",
            laptop: true,
            tabletStands: "behind",
            newPhone: true,
            tablet: true,
          },
        );
      }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  // QA 12.12. (e), F1: an operator's lock ends every session. The device that signs in with the
  // card second holds the generation the first one renewed past, and no seal of its own reaches it.
  it.effect(
    "on a device behind a renewal elsewhere a card opens the newest key, and one the student confirms there still counts",
    () =>
      Effect.gen(function* () {
        const server = yield* fakeServer;
        const phone = yield* device(server);
        const laptop = yield* device(server);

        yield* phone.run(NotebookKeys.status);
        const text = Redacted.value(yield* phone.run(createCard));
        const code = yield* NotebookKeys.typedCard(text);
        yield* laptop.run(NotebookKeys.unlockWithCode(text));
        yield* laptop.run(NotebookKeys.reconcile);

        const renewedOnTheLaptop = Effect.gen(function* () {
          const { wrappers } = yield* Ref.get(server.stored);

          yield* Ref.set(
            server.unbound,
            wrappers.flatMap(({ statement }) =>
              statement.kind === Wrapper.kindByte.device ? [statement.id] : [],
            ),
          );

          yield* Ref.set(server.due, true);

          for (const each of [laptop, phone]) {
            yield* Ref.set(each.serverSession, yield* server.signIn);
          }

          yield* laptop.run(typed(code));
          yield* laptop.run(NotebookKeys.reconcile);
        });

        yield* renewedOnTheLaptop;
        const settled = yield* phone.run(typed(code));
        const stands = yield* phone.run(NotebookKeys.reconcile);
        const { records } = yield* Ref.get(server.stored);
        const newest = records.at(-1);
        const last = (yield* Ref.get(phone.unlocked)).at(-1);
        // The phone shows a new card, and the laptop renews once more before the press.
        yield* phone.run(NotebookKeys.replaceCard);
        yield* renewedOnTheLaptop;
        const waiting = (yield* Ref.get(server.unconfirmed)).size;
        yield* phone.run(NotebookKeysTesting.cardSaved);

        assert.deepStrictEqual(
          {
            waiting,
            confirmed: (yield* Ref.get(server.unconfirmed)).size === 0,
            pressed: Option.isNone(yield* phone.run(NotebookKeys.pendingCard)),
            generations: records.map((record) => record.generation),
            status: settled.status._tag,
            card: settled.card,
            holdsNewest:
              last !== undefined && newest !== undefined && AccountKey.matches(last, newest),
            stands,
          },
          {
            waiting: 1,
            confirmed: true,
            pressed: true,
            generations: [0, 1],
            status: "Unlocked",
            card: Option.none(),
            holdsNewest: true,
            stands: "current",
          },
        );
      }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  // Keys review 12.12., F1: "Kurz bestätigen" whose sign-out of the replaced session failed, or an
  // AUTH_SECRET rotation, leaves the tablet's wrapper bound to a session it no longer uses.
  it.effect(
    "a device on a new session while its old one lives sends its key again, and follows renewals elsewhere",
    () =>
      Effect.gen(function* () {
        const server = yield* fakeServer;
        const phone = yield* device(server);
        const tablet = yield* device(server);
        const laptop = yield* device(server);

        yield* phone.run(NotebookKeys.status);
        const code = Redacted.value(yield* phone.run(createCard));

        for (const other of [tablet, laptop]) {
          yield* other.run(NotebookKeys.unlockWithCode(code));
          yield* other.run(NotebookKeys.reconcile);
        }

        const wrapperOf = (session: string) =>
          Effect.map(Ref.get(server.bound), (bound) =>
            [...bound].flatMap(([id, by]) => (by === session ? [id] : [])),
          );

        const oldWrapper = yield* wrapperOf(yield* Ref.get(tablet.serverSession));
        yield* Ref.set(tablet.serverSession, yield* server.signIn);
        yield* tablet.run(NotebookKeys.reconcile);

        // The phone removes a device, whose wrapper's session ended with it, and renews.
        const renewedWithout = Effect.fn("NotebookKeysTest.renewedWithout")(function* (
          removed: ReadonlyArray<string>,
        ) {
          yield* Ref.set(server.unbound, removed);
          yield* Ref.set(server.due, true);
          yield* phone.run(NotebookKeys.reconcile);
          const stands = yield* tablet.run(NotebookKeys.reconcile);
          const newest = (yield* Ref.get(server.stored)).records.at(-1);
          const last = (yield* Ref.get(tablet.unlocked)).at(-1);

          return {
            stands,
            holdsNewest:
              last !== undefined && newest !== undefined && AccountKey.matches(last, newest),
          };
        });

        const afterRemoval = yield* renewedWithout(
          yield* wrapperOf(yield* Ref.get(laptop.serverSession)),
        );

        // "Geräte" lists the tablet twice, and the student removes the session it left.
        const afterOldEntry = yield* renewedWithout(oldWrapper);

        assert.deepStrictEqual(
          {
            afterRemoval,
            afterOldEntry,
            generations: (yield* Ref.get(server.stored)).records.map((each) => each.generation),
          },
          {
            afterRemoval: { stands: "current", holdsNewest: true },
            afterOldEntry: { stands: "current", holdsNewest: true },
            generations: [0, 1, 2],
          },
        );
      }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  // e2e flakes 12.12.: the own wrapper a card sign-in sends got lost on the way while the device
  // stayed online, and nothing sent it again, so a renewal elsewhere sealed nothing to the device.
  it.effect(
    "a device's own wrapper lost on the way goes again, once, and the device follows a renewal elsewhere",
    () =>
      Effect.gen(function* () {
        const server = yield* fakeServer;
        const sent = yield* Queue.unbounded<void>();

        // Each `addWrapper` once it has left the device.
        const watched: FakeServer = {
          ...server,
          server: KeyServer.Service.of({
            ...server.server,
            addWrapper: (wrapper, login) =>
              Effect.ensuring(
                server.server.addWrapper(wrapper, login),
                Queue.offer(sent, undefined),
              ),
          }),
        };

        const phone = yield* device(server);
        const laptop = yield* device(watched);

        yield* phone.run(NotebookKeys.status);
        const code = Redacted.value(yield* phone.run(createCard));
        yield* laptop.run(NotebookKeys.unlockWithCode(code));
        yield* Ref.set(server.loseRequest, true);

        const reconciling = yield* Effect.forkChild(
          laptop.run(NotebookKeys.untilAnswered(NotebookKeys.reconcile)),
          { startImmediately: true },
        );

        yield* Queue.take(sent);
        // Between tries another key step takes the guard rather than wait out the retry.
        const meanwhile = yield* laptop.run(NotebookKeys.settle);
        yield* TestClock.adjust("5 seconds");
        const answered = yield* Fiber.join(reconciling);
        // The server lists the wrapper as the laptop's own now, so the next round sends nothing.
        yield* laptop.run(NotebookKeys.reconcile);
        const sends = (yield* Ref.get(server.logins)).filter(Option.isNone).length;

        yield* Ref.set(server.due, true);
        yield* phone.run(NotebookKeys.reconcile);
        const stands = yield* laptop.run(NotebookKeys.reconcile);
        const newest = (yield* Ref.get(server.stored)).records.at(-1);
        const last = (yield* Ref.get(laptop.unlocked)).at(-1);

        assert.deepStrictEqual(
          {
            meanwhile: meanwhile.status._tag,
            answered,
            sends,
            stands,
            holdsNewest:
              last !== undefined && newest !== undefined && AccountKey.matches(last, newest),
          },
          {
            meanwhile: "Unlocked",
            answered: "current",
            sends: 2,
            stands: "current",
            holdsNewest: true,
          },
        );
      }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  it.effect("offers a card nobody confirmed only where it is the account's one way", () =>
    Effect.gen(function* () {
      const server = yield* fakeServer;
      const phone = yield* device(server);
      yield* phone.run(NotebookKeys.status);
      yield* phone.run(NotebookKeys.firstCard);
      const beside = { passkey: true, password: false, card: true };
      const alone = { passkey: false, password: false, card: true };

      const card = (ways: typeof beside) =>
        Effect.map(phone.run(NotebookKeys.waysToConfirm(ways)), (offered) => offered.card);

      const waiting = { beside: yield* card(beside), alone: yield* card(alone) };
      yield* phone.run(NotebookKeysTesting.cardSaved);

      assert.deepStrictEqual(
        { waiting, confirmed: yield* card(beside) },
        { waiting: { beside: false, alone: true }, confirmed: true },
      );
    }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  // ADR 0043: "Gerät entfernen" renews with the list the student confirmed, minus what they
  // ticked and the passkey links no kept device made.
  it.effect(
    "a removal that renews seals to exactly the ways in the list kept, and this device keeps the new key",
    () =>
      Effect.gen(function* () {
        const server = yield* fakeServer;
        const phone = yield* device(server);
        const laptop = yield* device(server);
        yield* phone.run(NotebookKeys.status);
        const code = Redacted.value(yield* phone.run(createCard));
        yield* laptop.run(NotebookKeys.unlockWithCode(code));
        yield* laptop.run(NotebookKeys.reconcile);
        const state = yield* server.server.state;
        const listed = state.wrappers.map(({ statement }) => statement.id);
        // The laptop's own wrapper and the card, as ticked rows.
        const dropped = new Set(listed.slice(1));
        const sent = yield* Ref.make<ReadonlyArray<string>>([]);

        const [cards, devices] = [true, false].map((isCard) =>
          state.wrappers
            .filter(({ statement }) => (statement.kind === Wrapper.kindByte.code) === isCard)
            .map(({ statement }) => statement.id),
        );

        // The list as it was before the student confirmed the card.
        yield* Ref.set(server.unconfirmed, new Map(cards?.map((id) => [id, "its login"])));
        const unconfirmed = yield* server.server.state;
        yield* Ref.set(server.unconfirmed, new Map());
        yield* Ref.set(server.due, true);

        // As `WaysIn.remove`, which deletes the removed ways in before it renews.
        const send = (rotation: Keys.Rotation) =>
          Effect.gen(function* () {
            yield* Ref.set(
              sent,
              rotation.wrappers.map(({ statement }) => statement.id),
            );
            yield* Ref.set(server.unbound, [...dropped]);

            return yield* server.server.rotate(rotation);
          });

        // Dropping every way in reaches no server and says what to do first. While a renewal is
        // due, as in a review after a restore, the server takes no new card either.
        const [refused, refusedWhileDue] = yield* Effect.forEach(
          [state, yield* server.server.state],
          (read) =>
            reasonOf(
              phone.run(
                NotebookKeys.removeRenewing(read, new Set(listed), () => Effect.die("sent")),
              ),
            ),
          { concurrency: 1 },
        );

        // As on a public computer: nobody may have the code of a card the student hasn't confirmed.
        const onlyUnconfirmed = yield* reasonOf(
          phone.run(
            NotebookKeys.removeRenewing(unconfirmed, new Set(devices), () => Effect.die("sent")),
          ),
        );

        yield* phone.run(NotebookKeys.removeRenewing(state, dropped, send));

        const newest = (yield* Ref.get(server.stored)).records.at(-1);
        const held = (yield* Ref.get(phone.unlocked)).at(-1);

        assert.deepStrictEqual(
          {
            listed: listed.length,
            refused,
            refusedWhileDue,
            onlyUnconfirmed,
            sent: yield* Ref.get(sent),
            holdsNew:
              held !== undefined && newest !== undefined && AccountKey.matches(held, newest),
          },
          {
            listed: 3,
            refused: "no-way-in",
            refusedWhileDue: "elsewhere",
            onlyUnconfirmed: "no-way-in",
            sent: listed.slice(0, 1),
            holdsNew: true,
          },
        );
      }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  // The server opens a seal to such a wrapper. `KeyStore.listed` leaves it out, and a server that
  // lists it anyway gets no new key through it.
  // `reconcile` must not call the device current then, or nothing tries the renewal again.
  it.effect.each(["offline", "busy", "server-error"] as const)(
    "a renewal the server gave no answer to goes again: %s",
    (why) =>
      Effect.gen(function* () {
        const server = yield* fakeServer;
        const silent = yield* Ref.make(true);

        const phone = yield* device({
          ...server,
          server: {
            ...server.server,
            rotate: (rotation) =>
              Effect.flatMap(Ref.getAndSet(silent, false), (now) =>
                now
                  ? Effect.fail(KeyServer.Unreachable.make({ why }))
                  : server.server.rotate(rotation),
              ),
          },
        });

        yield* phone.run(NotebookKeys.status);
        yield* phone.run(NotebookKeys.reconcile);
        yield* Ref.set(server.due, true);

        const first = yield* reasonOf(phone.run(NotebookKeys.reconcile));
        const stands = yield* phone.run(NotebookKeys.reconcile);

        assert.deepStrictEqual(
          { first, stands, due: yield* Ref.get(server.due) },
          { first: why, stands: "current", due: false },
        );
      }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  it.effect("a renewal seals nothing to a passkey wrapper an empty PRF output made", () =>
    Effect.gen(function* () {
      const fake = yield* fakeServer;
      const sealedTo = yield* Ref.make<ReadonlyArray<string>>([]);

      const server = {
        ...fake,
        server: KeyServer.Service.of({
          ...fake.server,
          rotate: (rotation) =>
            Effect.andThen(
              Ref.update(sealedTo, (ids) => [
                ...ids,
                ...rotation.wrappers.map(({ statement }) => statement.id),
              ]),
              fake.server.rotate(rotation),
            ),
        }),
      };

      const phone = yield* device(server);
      yield* phone.run(NotebookKeys.status);
      const [keys] = yield* Ref.get(phone.unlocked);

      if (keys === undefined) return yield* Effect.die("The phone holds no key");
      const empty = Keys.Sealed.make(yield* EmptyPrfWrapper.make("empty-prf", "cred", keys));

      yield* Ref.update(server.stored, (stored) => ({
        ...stored,
        wrappers: [...stored.wrappers, empty],
      }));

      yield* Ref.set(server.due, true);
      yield* Effect.exit(phone.run(NotebookKeys.reconcile));
      const ids = yield* Ref.get(sealedTo);

      assert.deepStrictEqual(
        { renewed: ids.length > 0, empty: ids.includes("empty-prf") },
        { renewed: true, empty: false },
      );
    }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  // ADR 0036: the laptop renews the key while the phone's new card waits for its read-back.
  it.effect(
    "a card staged before a renewal elsewhere counts once typed back, and opens the new key",
    () =>
      Effect.gen(function* () {
        const server = yield* fakeServer;
        yield* Ref.set(server.cardOnly, true);
        const phone = yield* device(server);
        const laptop = yield* device(server);
        const newPhone = yield* device(server);
        yield* phone.run(NotebookKeys.status);

        const old = (yield* phone.run(
          Effect.tap(NotebookKeys.firstCard, () => NotebookKeysTesting.cardSaved),
        )).text;

        const oldLogin = Option.getOrUndefined(yield* Ref.get(server.cardLogin));
        yield* laptop.run(NotebookKeys.unlockWithCode(Redacted.value(old)));
        yield* laptop.run(NotebookKeys.reconcile);
        const made = yield* phone.run(NotebookKeys.replaceCard);
        // The laptop removed a lost device and renewed; the phone hasn't picked up the new key.
        yield* Ref.set(server.due, true);
        yield* laptop.run(NotebookKeys.reconcile);
        // Writing the code down took longer than a fresh sign-in lasts.
        yield* Ref.set(server.notFresh, true);
        yield* phone.run(NotebookKeys.confirmCard(Redacted.value(made.text)));
        yield* newPhone.run(NotebookKeys.unlockWithCode(Redacted.value(made.text)));
        const newest = (yield* Ref.get(server.stored)).records.at(-1);
        const unlocked = (yield* Ref.get(newPhone.unlocked)).at(-1);

        assert.deepStrictEqual(
          {
            generation: newest?.generation,
            counts: Option.getOrUndefined(yield* Ref.get(server.cardLogin)) !== oldLogin,
            newPhone:
              unlocked !== undefined &&
              newest !== undefined &&
              AccountKey.matches(unlocked, newest),
          },
          { generation: 1, counts: true, newPhone: true },
        );
      }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  it.effect("a passkey unlocks a device again after the account renewed its key elsewhere", () =>
    Effect.gen(function* () {
      const server = yield* fakeServer;
      const phone = yield* device(server);
      const output = Option.some(Redacted.make(new Uint8Array(32).fill(1)));
      yield* phone.run(NotebookKeys.status);
      yield* phone.run(NotebookKeys.usePasskey("cred-1", output));
      const [old] = yield* Ref.get(phone.unlocked);
      const { records, wrappers } = yield* Ref.get(server.stored);
      const [record0] = records;

      if (old === undefined || record0 === undefined) return yield* Effect.die("No key");

      // Another device renewed the key to generation 1 and sealed it to every wrapper.
      const keys1 = yield* AccountKey.derive(Redacted.make(new Uint8Array(32).fill(7)), account, 1);
      const record1 = yield* AccountKey.record(keys1, { keys: old, record: record0 });

      const renewed = yield* Effect.forEach(
        wrappers,
        ({ statement }) =>
          Effect.gen(function* () {
            const kept = yield* Wrapper.reendorse(statement, record0, keys1);

            return Keys.Sealed.make({ statement: kept, seal: yield* Wrapper.seal(kept, keys1) });
          }),
        { concurrency: 1 },
      );

      yield* Ref.set(server.stored, { records: [record0, record1], wrappers: renewed });
      const stale = yield* reasonOf(phone.run(NotebookKeys.summary));
      yield* phone.run(NotebookKeys.usePasskey("cred-1", output));
      const latest = (yield* Ref.get(phone.unlocked)).at(-1);

      assert.deepStrictEqual(
        {
          stale,
          renewed: latest !== undefined && AccountKey.matches(latest, record1),
          securedBy: (yield* phone.run(NotebookKeys.summary)).securedBy,
        },
        { stale: "stale", renewed: true, securedBy: "card-or-passkey" },
      );
    }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  it.effect(
    "a first device whose init answer was lost unlocks on its next try with the key the server took",
    () =>
      Effect.gen(function* () {
        const server = yield* fakeServer;
        const phone = yield* device(server);
        yield* Ref.set(server.loseAnswer, true);
        const lost = yield* phone.run(NotebookKeys.status);
        const heldWhileLost = yield* phone.rootKey;
        const again = yield* phone.run(NotebookKeys.status);
        const { records, wrappers } = yield* Ref.get(server.stored);
        const [record] = records;
        const [opened] = yield* Ref.get(phone.unlocked);

        assert.deepStrictEqual(
          {
            lost: lost._tag,
            heldWhileLost: Option.isNone(heldWhileLost),
            again: again._tag,
            records: records.length,
            devices: wrappers.length,
          },
          { lost: "Unanswered", heldWhileLost: true, again: "Unlocked", records: 1, devices: 1 },
        );
        assert.isTrue(
          opened !== undefined && record !== undefined && AccountKey.matches(opened, record),
        );
      }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  // A passkey sign-up starts the notebook's key with the passkey's PRF output at hand. Offline,
  // the passkey's wrapper waits on the device and goes out with the next key step, without
  // another prompt, so the passkey opens the notebook on a new device.
  it.effect("a passkey's wrapper that couldn't go out goes with the next key step", () =>
    Effect.gen(function* () {
      const server = yield* fakeServer;
      const phone = yield* device(server);
      const laptop = yield* device(server);
      const prf = Redacted.make(new Uint8Array(32).fill(9));
      yield* phone.run(NotebookKeys.status);

      yield* Ref.set(server.offline, true);

      const offline = yield* reasonOf(
        phone.run(NotebookKeys.usePasskey("credential", Option.some(prf))),
      );

      const whileOffline = (yield* phone.run(NotebookKeys.settle)).passkey;
      yield* Ref.set(server.offline, false);

      const settled = (yield* phone.run(NotebookKeys.settle)).passkey;
      yield* laptop.run(NotebookKeys.usePasskey("credential", Option.some(prf)));

      assert.deepStrictEqual(
        {
          offline,
          whileOffline,
          settled,
          opened: Option.getOrUndefined(yield* laptop.rootKey),
        },
        {
          offline: "offline",
          whileOffline: Option.some("offline"),
          settled: Option.none(),
          opened: Option.getOrUndefined(yield* phone.rootKey),
        },
      );
    }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  // A passkey sign-up whose device went offline before the account's first key, and a locked
  // device that signed in with the passkey offline. The output waits on each device, and the key
  // step after reconnecting sends its wrapper or opens the notebook, without another prompt.
  it.effect("a passkey's output from before the first key goes out once the device is back", () =>
    Effect.gen(function* () {
      const server = yield* fakeServer;
      const phone = yield* device(server);
      const tablet = yield* device(server);
      const laptop = yield* device(server);
      const prf = Redacted.make(new Uint8Array(32).fill(8));
      const use = NotebookKeys.usePasskey("credential", Option.some(prf));

      yield* Ref.set(server.offline, true);
      const phoneOffline = yield* reasonOf(phone.run(Effect.andThen(NotebookKeys.settle, use)));
      yield* Ref.set(server.offline, false);
      const phoneBack = yield* phone.run(NotebookKeys.settle);

      yield* Ref.set(server.offline, true);
      const tabletOffline = yield* reasonOf(tablet.run(use));
      yield* Ref.set(server.offline, false);
      const tabletBack = yield* tablet.run(NotebookKeys.settle);

      yield* laptop.run(use);

      const links = Effect.map(Ref.get(server.stored), ({ wrappers }) =>
        wrappers.flatMap(({ statement }) =>
          statement.kind === Wrapper.kindByte.prf ? [statement.id] : [],
        ),
      );

      const own = yield* links;

      // An unlocked device takes no output from its storage, as an older build kept one.
      const stored = yield* Effect.forEach(
        ["", Base64.encode(new Uint8Array(32).fill(6))],
        (output) =>
          phone.run(
            Effect.gen(function* () {
              const secrets = yield* Ports.DeviceSecrets;
              const text = `{"credentialId":"credential","prf":"${output}"}`;
              yield* secrets.set("pending-passkey", new TextEncoder().encode(text));
              const { passkey, status } = yield* NotebookKeys.settle;
              yield* upkeep();

              return [status._tag, passkey, yield* secrets.get("pending-passkey")];
            }),
          ),
        { concurrency: 1 },
      );

      assert.deepStrictEqual(
        {
          phoneOffline,
          phoneBack: [phoneBack.status._tag, phoneBack.passkey],
          tabletOffline,
          tabletBack: [tabletBack.status._tag, tabletBack.passkey],
          tablet: Option.getOrUndefined(yield* tablet.rootKey),
          laptop: Option.getOrUndefined(yield* laptop.rootKey),
          stored,
          links: (yield* links).length === own.length,
        },
        {
          phoneOffline: "offline",
          phoneBack: ["Unlocked", Option.none()],
          tabletOffline: "offline",
          tabletBack: ["Unlocked", Option.none()],
          tablet: Option.getOrUndefined(yield* phone.rootKey),
          laptop: Option.getOrUndefined(yield* phone.rootKey),
          stored: [
            ["Unlocked", Option.none(), Option.none()],
            ["Unlocked", Option.none(), Option.none()],
          ],
          links: true,
        },
      );
    }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  // Nothing says that an output kept while the notebook was locked belongs to the student's passkey
  // when it wasn't what opened it.
  it.effect.each([
    {
      by: "a sign-in",
      open: (text: string) => Effect.flatMap(NotebookKeys.typedCard(text), typed),
    },
    { by: "'Mit der Notfallkarte'", open: NotebookKeys.unlockWithCode },
  ])(
    "a device that a card opened links no output it kept, and keeps it no longer: $by",
    ({ open }) =>
      Effect.gen(function* () {
        const server = yield* fakeServer;
        const phone = yield* device(server);
        yield* phone.run(NotebookKeys.status);
        const text = Redacted.value(yield* phone.run(createCard));
        const laptop = yield* device(server);
        const kept = Redacted.make(new Uint8Array(32).fill(6));

        const left = yield* laptop.run(
          Effect.gen(function* () {
            yield* NotebookKeys.keepPasskey("credential", Option.some(kept));
            yield* open(text);
            const status = yield* NotebookKeys.status;
            yield* upkeep();
            const secrets = yield* Ports.DeviceSecrets;

            return [status._tag, yield* secrets.get("pending-passkey")];
          }),
        );

        const { wrappers } = yield* Ref.get(server.stored);

        assert.deepStrictEqual(
          { left, links: wrappers.filter(({ statement }) => statement.credentialId !== "").length },
          { left: ["Unlocked", Option.none()], links: 0 },
        );
      }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  // The sign-up's key step went offline, and the server answers again by the time the passkey's
  // output arrives. The account has no key yet, so there is no wrapper to open: the output starts
  // the key and sends its wrapper rather than counting as a passkey that opens nothing.
  it.effect("a passkey's output after a first key step that went offline starts the key", () =>
    Effect.gen(function* () {
      const server = yield* fakeServer;
      const phone = yield* device(server);
      const laptop = yield* device(server);
      const prf = Redacted.make(new Uint8Array(32).fill(7));
      const use = NotebookKeys.usePasskey("credential", Option.some(prf));

      yield* Ref.set(server.offline, true);
      const before = (yield* phone.run(NotebookKeys.settle)).status._tag;
      yield* Ref.set(server.offline, false);

      const used = yield* Effect.result(phone.run(use));
      yield* laptop.run(use);

      assert.deepStrictEqual(
        { before, used: used._tag, laptop: Option.getOrUndefined(yield* laptop.rootKey) },
        {
          before: "Unanswered",
          used: "Success",
          laptop: Option.getOrUndefined(yield* phone.rootKey),
        },
      );
    }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  it.effect("a locked notebook names only the ways in that open it", () =>
    Effect.gen(function* () {
      const says = (
        phone: Effect.Success<ReturnType<typeof device>>,
        refused = Option.none<NotebookKeys.Reason>(),
      ) =>
        Effect.map(phone.run(NotebookKeys.status), (now) =>
          NotebookKeys.lockedSentence(AsyncResult.success(now), refused),
        );

      const server = yield* fakeServer;
      const phone = yield* device(server);
      const laptop = yield* device(server);
      yield* phone.run(NotebookKeys.status);
      const none = yield* says(laptop);
      const output = Option.some(Redacted.make(new Uint8Array(32).fill(1)));
      yield* phone.run(NotebookKeys.usePasskey("cred-1", output));
      const passkey = yield* says(laptop);
      const refused = yield* says(laptop, Option.some("passkey-no-match"));
      yield* phone.run(createCard);

      assert.deepStrictEqual(
        {
          none: /Passkey|deiner Notfallkarte/u.test(none),
          noneHelps: none.includes("erstell dort eine Notfallkarte"),
          passkey,
          refused: refused === none,
          both: yield* says(laptop),
          afterRefusal: yield* says(laptop, Option.some("passkey-no-match")),
        },
        {
          none: false,
          noneHelps: true,
          passkey: "Dein Notizbuch ist gesperrt. Du entsperrst es mit deinem Passkey.",
          refused: true,
          both: "Dein Notizbuch ist gesperrt. Du entsperrst es mit deinem Passkey oder deiner Notfallkarte.",
          afterRefusal: "Dein Notizbuch ist gesperrt. Du entsperrst es mit deiner Notfallkarte.",
        },
      );
    }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  // The card step shows it first, until the student has it or has made another one.
  it.effect("a new Notfallkarte waits until the student has it, and a failed press leaves it", () =>
    Effect.gen(function* () {
      const server = yield* fakeServer;
      const phone = yield* device(server);
      const laptop = yield* device(server);
      yield* phone.run(NotebookKeys.status);

      // What the card step shows after a restart.
      const step = Effect.map(
        Effect.andThen(phone.run(NotebookKeys.settle), phone.run(NotebookKeys.pendingCard)),
        Option.map((card) => [Redacted.value(card.text), NotebookKeys.inCardStep(card)]),
      );

      const first = yield* phone.run(NotebookKeys.replaceCard);
      yield* Ref.set(server.notFresh, true);
      const refused = [yield* reasonOf(phone.run(NotebookKeys.replaceCard)), yield* step];
      yield* Ref.set(server.notFresh, false);
      yield* Ref.set(server.loseAnswer, true);
      const lost = [yield* reasonOf(phone.run(NotebookKeys.replaceCard)), yield* step];

      const second = yield* phone.run(NotebookKeys.replaceCard);
      const shown = yield* step;
      yield* phone.run(NotebookKeys.cardSaved(second.text));
      yield* laptop.run(NotebookKeys.unlockWithCode(Redacted.value(second.text)));

      const codes = (yield* Ref.get(server.stored)).wrappers.filter(
        ({ statement }) => statement.kind === Wrapper.kindByte.code,
      );

      const waits = (card: NotebookKeys.NewCard) => Option.some([Redacted.value(card.text), true]);

      assert.deepStrictEqual(
        { refused, lost, shown, after: yield* step, codes: codes.length },
        {
          refused: ["not-fresh", waits(first)],
          lost: ["offline", waits(first)],
          shown: waits(second),
          after: Option.none(),
          codes: 1,
        },
      );
    }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  // QA P7: a card-only account's new card retired the old one before the student had typed it
  // back once.
  it.effect(
    "a new card of an account without an address counts only once typed back, and an email account's opens beside the old one until the student has it",
    () =>
      Effect.gen(function* () {
        const made = (address: boolean) =>
          Effect.gen(function* () {
            const server = yield* fakeServer;
            yield* Ref.set(server.cardOnly, !address);
            const phone = yield* device(server);
            const laptop = yield* device(server);
            yield* phone.run(NotebookKeys.status);

            const old = (yield* phone.run(
              Effect.tap(NotebookKeys.firstCard, () => NotebookKeysTesting.cardSaved),
            )).text;

            const made = yield* phone.run(NotebookKeys.replaceCard);

            const codes = Effect.map(
              Ref.get(server.stored),
              ({ wrappers }) =>
                wrappers.filter(({ statement }) => statement.kind === Wrapper.kindByte.code).length,
            );

            const oldOpens = laptop.run(NotebookKeys.unlockWithCode(Redacted.value(old))).pipe(
              Effect.as("opens"),
              Effect.catchTags({
                "NotebookKeys.Problem": ({ reason }) => Effect.succeed(reason),
              }),
              Effect.tap(() =>
                laptop.run(
                  Effect.flatMap(Ports.DeviceSecrets, (secrets) => secrets.remove("root-key")),
                ),
              ),
            );

            return { server, phone, old, made, codes, oldOpens };
          });

        const email = yield* made(true);
        const pia = yield* made(false);

        const confirm = pia.phone.run(NotebookKeys.confirmCard(Redacted.value(pia.made.text)));

        // Typing the old card back confirms nothing.
        const oldTyped = yield* reasonOf(
          pia.phone.run(NotebookKeys.confirmCard(Redacted.value(pia.old))),
        );

        const flags = Effect.map(
          pia.phone.run(NotebookKeys.pendingCard),
          Option.map(({ replacing, unsaved }) => ({ replacing, unsaved })),
        );

        const staged = {
          codes: yield* pia.codes,
          oldOpens: yield* pia.oldOpens,
          login: yield* Ref.get(pia.server.cardLogin),
          flags: yield* flags,
        };

        // The student left, and the app started again: nothing changed, and nothing shows the card.
        const settled = (yield* pia.phone.run(NotebookKeys.settle)).card;
        // Offline the confirmation can't happen, and nothing is half done.
        yield* Ref.set(pia.server.offline, true);
        const offline = yield* reasonOf(confirm);
        yield* Ref.set(pia.server.offline, false);
        const afterOffline = { codes: yield* pia.codes, oldOpens: yield* pia.oldOpens };
        // Later the sign-in is stale, and the old card answers "Kurz bestätigen". "Notfallkarte
        // erstellen" then shows another code, and its confirmation's answer is lost.
        yield* Ref.set(pia.server.notFresh, true);
        const stale = yield* reasonOf(pia.phone.run(NotebookKeys.replaceCard));
        yield* Ref.set(pia.server.notFresh, false);

        yield* pia.phone.run(
          Effect.gen(function* () {
            const code = yield* NotebookKeys.typedCard(Redacted.value(pia.old));
            yield* NotebookKeys.holdCard({ code, endsAtSaved: false, unsaved: false });
            yield* NotebookKeys.settle;
          }),
        );

        const again = yield* pia.phone.run(NotebookKeys.replaceCard);
        const confirmAgain = pia.phone.run(NotebookKeys.confirmCard(Redacted.value(again.text)));
        yield* Ref.set(pia.server.loseAnswer, true);
        const lost = yield* reasonOf(confirmAgain);
        yield* pia.phone.run(NotebookKeys.settle);

        const shown = Option.exists(
          yield* pia.phone.run(NotebookKeys.pendingCard),
          (held) => held.unsaved && !held.replacing,
        );

        // The device settled the card away before "Prüfen" again, which still confirms.
        yield* pia.phone.run(NotebookKeys.settle);
        const settledAway = Option.isNone(yield* pia.phone.run(NotebookKeys.pendingCard));
        yield* confirmAgain;

        assert.deepStrictEqual(
          {
            email: {
              readBack: email.made.readBack,
              made: { codes: yield* email.codes, oldOpens: yield* email.oldOpens },
              saved: yield* Effect.andThen(
                email.phone.run(NotebookKeysTesting.cardSaved),
                Effect.all({ codes: email.codes, oldOpens: email.oldOpens }, { concurrency: 1 }),
              ),
            },
            readBack: pia.made.readBack,
            staged: { ...staged, login: Option.isSome(staged.login) },
            settled,
            oldTyped,
            offline,
            afterOffline,
            stale,
            another: Redacted.value(again.text) !== Redacted.value(pia.made.text),
            lost,
            shown,
            settledAway,
            confirmed: {
              codes: yield* pia.codes,
              oldOpens: yield* pia.oldOpens,
              pending: Option.isNone(yield* pia.phone.run(NotebookKeys.pendingCard)),
              staged: Option.isNone(yield* Ref.get(pia.server.staged)),
            },
          },
          {
            email: {
              readBack: false,
              made: { codes: 2, oldOpens: "opens" },
              saved: { codes: 1, oldOpens: "no-match" },
            },
            readBack: true,
            staged: {
              codes: 1,
              oldOpens: "opens",
              login: true,
              flags: Option.some({ replacing: true, unsaved: true }),
            },
            settled: Option.none(),
            oldTyped: "not-this-card",
            offline: "offline",
            afterOffline: { codes: 1, oldOpens: "opens" },
            stale: "not-fresh",
            another: true,
            lost: "offline",
            shown: false,
            settledAway: true,
            confirmed: { codes: 1, oldOpens: "no-match", pending: true, staged: true },
          },
        );
      }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  // "Kurz bestätigen" for another step ends the session it replaces (`Account.keep`), and the
  // server's staging with it: `pending_card` goes with its session.
  it.effect("a staged card still counts once typed back after its session ended", () =>
    Effect.gen(function* () {
      const server = yield* fakeServer;
      yield* Ref.set(server.cardOnly, true);
      const phone = yield* device(server);
      yield* phone.run(NotebookKeys.status);

      const first = yield* phone.run(
        Effect.tap(NotebookKeys.firstCard, () => NotebookKeysTesting.cardSaved),
      );

      const loginNow = Effect.map(Ref.get(server.cardLogin), Option.getOrUndefined);
      const old = yield* loginNow;
      const made = yield* phone.run(NotebookKeys.replaceCard);
      const confirm = phone.run(NotebookKeys.confirmCard(Redacted.value(made.text)));
      // The old card answers "Kurz bestätigen" on another page meanwhile.
      const oldCode = yield* phone.run(NotebookKeys.typedCard(Redacted.value(first.text)));
      const signedIn = { code: oldCode, endsAtSaved: false, unsaved: false };
      yield* phone.run(Effect.andThen(NotebookKeys.holdCard(signedIn), NotebookKeys.settle));
      yield* Ref.set(server.staged, Option.none());

      // Past the confirmation's 10 minutes the card can't be staged again, and nothing changed.
      yield* Ref.set(server.notFresh, true);
      const stale = yield* reasonOf(confirm);
      const afterStale = (yield* loginNow) === old;
      yield* Ref.set(server.notFresh, false);

      yield* confirm;
      const login = yield* loginNow;
      const pending = Option.isNone(yield* phone.run(NotebookKeys.pendingCard));

      // Another account's card no longer signs in by now. The one typed back still will.
      const next = yield* phone.run(NotebookKeys.replaceCard);
      const staged = yield* Ref.get(server.staged);
      const nextId = Option.map(staged, ({ wrapper }) => wrapper.statement.id);
      const nextLogin = Option.map(staged, (card) => card.login);

      yield* Ref.set(server.staged, Option.none());
      yield* Ref.set(server.cardOnly, false);
      yield* phone.run(NotebookKeys.confirmCard(Redacted.value(next.text)));

      const cards = (yield* Ref.get(server.stored)).wrappers
        .filter(({ statement }) => statement.kind === Wrapper.kindByte.code)
        .map(({ statement }) => statement.id);

      assert.deepStrictEqual(
        {
          stale,
          afterStale,
          counts: login !== undefined && login !== old,
          pending,
          withAddress: cards,
          withAddressPending: Option.isNone(yield* phone.run(NotebookKeys.pendingCard)),
          withAddressLogin: yield* Ref.get(server.cardLogin),
        },
        {
          stale: "not-staged",
          afterStale: true,
          counts: true,
          pending: true,
          withAddress: Option.toArray(nextId),
          withAddressPending: true,
          withAddressLogin: nextLogin,
        },
      );
    }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  // Before an email account's address goes. A card the server took without a login, as one whose
  // answer was lost, would sign in nowhere afterwards, so it makes way for one that does.
  it.effect(
    "an email account's card that shall sign in waits for its read-back, and gets a login",
    () =>
      Effect.gen(function* () {
        const server = yield* fakeServer;
        const phone = yield* device(server);
        yield* phone.run(NotebookKeys.status);
        yield* phone.run(Effect.tap(NotebookKeys.firstCard, () => NotebookKeysTesting.cardSaved));

        const cards = Effect.map(Ref.get(server.stored), ({ wrappers }) =>
          wrappers
            .filter(({ statement }) => statement.kind === Wrapper.kindByte.code)
            .map(({ statement }) => statement.id),
        );

        yield* Ref.set(server.loseAnswer, true);
        const lost = yield* reasonOf(phone.run(NotebookKeys.replaceCard));
        const before = yield* cards;

        const made = yield* phone.run(NotebookKeys.replaceCardToSignIn);
        const waiting = { cards: yield* cards, login: yield* Ref.get(server.cardLogin) };
        // The student left and came back: another code, and the first one counts for nothing.
        const again = yield* phone.run(NotebookKeys.replaceCardToSignIn);
        const staged = yield* Ref.get(server.staged);

        yield* phone.run(NotebookKeys.confirmCard(Redacted.value(again.text)));

        assert.deepStrictEqual(
          {
            lost,
            readBack: made.readBack,
            waiting,
            another: [Redacted.value(again.text) !== Redacted.value(made.text), again.again],
            confirmed: { cards: yield* cards, login: yield* Ref.get(server.cardLogin) },
          },
          {
            lost: "offline",
            readBack: true,
            waiting: { cards: before, login: Option.none() },
            another: [true, true],
            confirmed: {
              cards: Option.toArray(Option.map(staged, ({ wrapper }) => wrapper.statement.id)),
              login: Option.map(staged, ({ login }) => login),
            },
          },
        );
      }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  // As when the student leaves "Geräte und Schlüssel" at once and goes on with the removal.
  it.effect("the card a removal shows is the one the device holds, whatever runs beside it", () =>
    Effect.gen(function* () {
      const server = yield* fakeServer;
      const phone = yield* device(server);
      yield* phone.run(NotebookKeys.status);
      yield* phone.run(Effect.tap(NotebookKeys.firstCard, () => NotebookKeysTesting.cardSaved));
      yield* phone.run(NotebookKeys.replaceCardToSignIn);

      const [, shown] = yield* phone.run(
        Effect.all([NotebookKeys.replaceCard, NotebookKeys.replaceCardToSignIn], {
          concurrency: "unbounded",
        }),
      );

      const held = yield* phone.run(NotebookKeys.pendingCard);

      assert.deepStrictEqual(
        Option.map(held, ({ text, replacing }) => [Redacted.value(text), replacing]),
        Option.some([Redacted.value(shown.text), true]),
      );
    }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  // What a page and its PDF said about a code stays true only if no other button hands it out again.
  it.effect("every press makes a new code, whatever waits, and says so", () =>
    Effect.gen(function* () {
      const server = yield* fakeServer;
      const phone = yield* device(server);
      yield* phone.run(NotebookKeys.status);
      const first = yield* phone.run(NotebookKeys.firstCard);
      yield* phone.run(NotebookKeysTesting.cardSaved);

      const made = yield* Effect.forEach(
        [
          NotebookKeys.replaceCard,
          NotebookKeys.replaceCard,
          NotebookKeys.replaceCardToSignIn,
          NotebookKeys.replaceCardToSignIn,
          NotebookKeys.replaceCard,
        ],
        (press) => phone.run(press),
        { concurrency: 1 },
      );

      const all = [first, ...made];

      assert.deepStrictEqual(
        {
          codes: new Set(all.map(({ text }) => Redacted.value(text))).size,
          said: all.map(({ replaces, again }) => ({ replaces, again })),
        },
        {
          codes: 6,
          said: [
            { replaces: false, again: false },
            { replaces: true, again: false },
            ...made.slice(1).map(() => ({ replaces: true, again: true })),
          ],
        },
      );
    }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  // Two pages can make a card at the same time, and the device holds the later one.
  it.effect("the student's word counts only for the code their page showed", () =>
    Effect.gen(function* () {
      const server = yield* fakeServer;
      const phone = yield* device(server);
      yield* phone.run(NotebookKeys.status);
      const old = yield* phone.run(NotebookKeys.firstCard);
      yield* phone.run(NotebookKeys.cardSaved(old.text));

      const says = (card: NotebookKeys.NewCard) =>
        phone.run(
          NotebookKeys.cardSaved(card.text).pipe(
            Effect.as("counts"),
            Effect.catchTags({ "NotebookKeys.Problem": ({ reason }) => Effect.succeed(reason) }),
          ),
        );

      const waiting = Effect.map(Ref.get(server.unconfirmed), (cards) => cards.size);

      const shown = yield* phone.run(NotebookKeys.replaceCard);
      const toTypeBack = yield* phone.run(NotebookKeys.replaceCardToSignIn);
      const beside = [yield* says(shown), yield* says(toTypeBack), yield* says(old)];
      const later = yield* phone.run(NotebookKeys.replaceCard);
      const again = yield* says(shown);
      const before = yield* waiting;

      assert.deepStrictEqual(
        {
          beside,
          again,
          before,
          later: [yield* says(later), yield* says(later)],
          after: yield* waiting,
        },
        {
          // The old card counts, as the student was told, and the page of one that does closes.
          beside: ["not-staged", "not-staged", "counts"],
          again: "not-staged",
          before: 2,
          later: ["counts", "counts"],
          after: 0,
        },
      );
    }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  // The session that staged the card is gone, and so is the card, and a renewal came due meanwhile.
  it.effect("a card typed back while a renewal is due counts after it", () =>
    Effect.gen(function* () {
      const server = yield* fakeServer;
      const phone = yield* device(server);
      yield* phone.run(NotebookKeys.status);
      yield* phone.run(Effect.tap(NotebookKeys.firstCard, () => NotebookKeysTesting.cardSaved));
      const made = yield* phone.run(NotebookKeys.replaceCardToSignIn);
      yield* Ref.set(server.staged, Option.none());
      yield* Ref.set(server.due, true);

      const typed = yield* phone.run(
        NotebookKeys.confirmCard(Redacted.value(made.text)).pipe(
          Effect.as("counts"),
          Effect.catchTags({ "NotebookKeys.Problem": ({ reason }) => Effect.succeed(reason) }),
        ),
      );

      const typedBack = Redacted.value(made.text);
      const code = yield* phone.run(NotebookKeys.typedCard(typedBack));
      const login = yield* phone.run(NotebookKeys.cardLogin(code));

      assert.deepStrictEqual(
        {
          typed,
          renewals: (yield* Ref.get(server.rotations)).length,
          login: yield* Ref.get(server.cardLogin),
        },
        { typed: "counts", renewals: 1, login: Option.some(Redacted.value(login)) },
      );
    }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  // Another device made a new card while this one still showed the old one, or held it to send.
  it.effect(
    "a card another one retired stops its work here, and the card step says so, also for one the student has",
    () =>
      Effect.gen(function* () {
        const server = yield* fakeServer;
        const phone = yield* device(server);
        const tablet = yield* device(server);
        const laptop = yield* device(server);
        yield* phone.run(NotebookKeys.status);

        // The phone's new card is on the server, and the card step still shows it. The tablet,
        // unlocked and offline, holds the card the student typed there.
        const first = (yield* RecoveryCode.generate).bytes;
        const text = first.pipe(RecoveryCode.text, Redacted.value);
        yield* phone.run(Effect.andThen(fresh(first), NotebookKeys.settle));
        yield* tablet.run(NotebookKeys.unlockWithCode(text));
        yield* Ref.set(server.offline, true);
        yield* tablet.run(typed(first));
        yield* Ref.set(server.offline, false);

        // The laptop opens the notebook with it and makes a new one.
        yield* laptop.run(NotebookKeys.unlockWithCode(text));
        yield* laptop.run(createCard);

        const unsaved = (yield* phone.run(NotebookKeys.settle)).card;
        const keptForTheStep = Option.isSome(yield* phone.run(NotebookKeys.pendingCard));
        yield* phone.run(NotebookKeys.leaveCard(first));

        const saved = (yield* tablet.run(NotebookKeys.settle)).card;
        const again = Option.isSome((yield* tablet.run(NotebookKeys.settle)).card);

        assert.deepStrictEqual(
          {
            unsaved,
            keptForTheStep,
            afterWeiter: Option.isNone(yield* phone.run(NotebookKeys.pendingCard)),
            saved,
            again,
            tabletSays: Option.map(
              yield* tablet.run(NotebookKeys.pendingCard),
              (card) => card.replaced && NotebookKeys.inCardStep(card),
            ),
          },
          {
            unsaved: Option.some("retired"),
            keptForTheStep: true,
            afterWeiter: true,
            saved: Option.some("retired"),
            again: false,
            tabletSays: Option.some(true),
          },
        );
      }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  // A renewal or a restore took the card between the device's look and its word. That says nothing
  // about the card, which the device called replaced.
  it.effect("a card the server doesn't have to confirm stays, and goes out again", () =>
    Effect.gen(function* () {
      const server = yield* fakeServer;
      const gone = yield* Ref.make(true);

      const phone = yield* device({
        ...server,
        server: KeyServer.Service.of({
          ...server.server,
          confirmCard: (login) =>
            Effect.flatMap(Ref.get(gone), (now) =>
              now ? Keys.Invalid.make({ reason: "unstaged" }) : server.server.confirmCard(login),
            ),
        }),
      });

      yield* phone.run(NotebookKeys.status);
      yield* phone.run(NotebookKeys.replaceCard);
      yield* phone.run(NotebookKeysTesting.cardSaved);

      const held = Effect.map(
        phone.run(NotebookKeys.pendingCard),
        Option.map((card) => (card.replaced ? "replaced" : "waits")),
      );

      const pressed = yield* held;
      yield* Ref.set(gone, false);
      yield* phone.run(NotebookKeys.settle);

      assert.deepStrictEqual(
        {
          pressed,
          next: yield* held,
          counts: NotebookKeys.holdsCard(yield* phone.run(NotebookKeys.summary)),
        },
        { pressed: Option.some("waits"), next: Option.none(), counts: true },
      );
    }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  it.effect(
    "a new device makes no second key when the server lost the records of a sealed notebook",
    () =>
      Effect.gen(function* () {
        const server = yield* fakeServer;
        const phone = yield* device(server);
        const laptop = yield* device(server);
        yield* phone.run(NotebookKeys.status);
        const [record] = (yield* Ref.get(server.stored)).records;
        yield* Ref.set(server.sealedWith, Option.fromNullishOr(record));
        yield* Ref.set(server.stored, { records: [], wrappers: [] });
        const laptopStatus = yield* laptop.run(NotebookKeys.status);
        const recordsAfterLaptop = (yield* Ref.get(server.stored)).records.length;
        const phoneMatches = yield* phone.run(NotebookKeys.reconcile);
        const [back] = (yield* Ref.get(server.stored)).records;

        assert.deepStrictEqual(
          {
            laptopStatus: laptopStatus._tag,
            recordsAfterLaptop,
            laptopKey: Option.isNone(yield* laptop.rootKey),
            phoneMatches,
            back:
              back !== undefined &&
              record !== undefined &&
              KeyServerTesting.samePublicKeys(back, record),
          },
          {
            laptopStatus: "Locked",
            recordsAfterLaptop: 0,
            laptopKey: true,
            phoneMatches: "current",
            back: true,
          },
        );
      }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );
});

// A server that kept generation 0's root key from a lost phone forks the chain after the honest
// renewal to generation 1 (recovery-freshness, ADR 0026). The device's pin is the newest record
// it verified, and it outlives sign-out and the wipe that a removal the server reports starts.
// The server went back to a backup from before a renewal (M5.35, ADR 0046).
describe("after a restore of the server", () => {
  const prf = Redacted.make(new Uint8Array(32).fill(1));

  /** Two of Lena's devices that hold her key, and a backup of the server. */
  const twoDevices = Effect.gen(function* () {
    const server = yield* fakeServer;
    const laptop = yield* device(server);
    const tablet = yield* device(server);
    yield* laptop.run(NotebookKeys.status);
    yield* laptop.run(NotebookKeys.usePasskey("cred-1", Option.some(prf)));
    yield* tablet.run(NotebookKeys.usePasskey("cred-1", Option.some(prf)));
    yield* laptop.run(NotebookKeys.reconcile);
    yield* tablet.run(NotebookKeys.reconcile);
    yield* server.backup;

    return { server, laptop, tablet };
  });

  type Two = Effect.Success<typeof twoDevices>;

  const renewedBy = (one: Two["laptop"], server: FakeServer) =>
    Effect.andThen(Ref.set(server.due, true), one.run(NotebookKeys.reconcile));

  const generations = (server: FakeServer) =>
    Effect.map(Ref.get(server.stored), ({ records }) => records.map((each) => each.generation));

  it.effect("a device sends the renewals the restore took back again, before it judges", () =>
    Effect.gen(function* () {
      const { server, laptop, tablet } = yield* twoDevices;
      yield* renewedBy(laptop, server);
      yield* renewedBy(laptop, server);
      // The tablet made neither, and learned of both with its own seal.
      const behind = yield* tablet.run(NotebookKeys.reconcile);
      yield* server.restore;
      const restored = yield* generations(server);
      // The first try's answer is lost, so the device sends them once more.
      yield* Ref.set(server.loseAnswer, true);
      const lost = yield* reasonOf(tablet.run(NotebookKeys.reconcile));

      const stands = yield* Effect.all(
        [tablet.run(NotebookKeys.reconcile), laptop.run(NotebookKeys.reconcile)],
        { concurrency: "unbounded" },
      );

      assert.deepStrictEqual(
        { behind, restored, lost, stands, after: yield* generations(server) },
        {
          behind: "current",
          restored: [0],
          lost: "offline",
          stands: ["current", "current"],
          after: [0, 1, 2],
        },
      );
    }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  it.effect("a device that unlocked after the renewal sends it again for one that is gone", () =>
    Effect.gen(function* () {
      const { server, laptop } = yield* twoDevices;
      yield* renewedBy(laptop, server);
      // The passkey opens the new key once it is used on a device that has it.
      yield* laptop.run(NotebookKeys.usePasskey("cred-1", Option.some(prf)));
      const phone = yield* device(server);
      yield* phone.run(NotebookKeys.usePasskey("cred-1", Option.some(prf)));
      yield* phone.run(Effect.tap(NotebookKeys.reconcile, NotebookKeys.keepServed));
      yield* server.restore;

      assert.deepStrictEqual(
        { stands: yield* phone.run(NotebookKeys.reconcile), after: yield* generations(server) },
        { stands: "current", after: [0, 1] },
      );
    }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  it.effect(
    "a renewal left due waits for the student's review, which renews to what they kept",
    () =>
      Effect.gen(function* () {
        const { server, laptop, tablet } = yield* twoDevices;
        yield* renewedBy(laptop, server);
        yield* server.restore;
        yield* Ref.set(server.reopened, true);

        const waits = yield* laptop.run(NotebookKeys.reconcile);
        // The tablet saw the restored server before the laptop came back, and is open all along.
        const tabletFinds = yield* tablet.run(NotebookKeys.unsettled);
        // An answer lost on the way hides no notice.
        yield* Ref.set(server.loseRotation, true);
        const lost = yield* reasonOf(laptop.run(NotebookKeys.reconcile));
        // Signing in for another reason reviews nothing.
        const still = yield* laptop.run(NotebookKeys.reconcile);
        const unrenewed = yield* generations(server);
        const reviewed = yield* laptop.run(Effect.flatMap(KeyServer.Service, (each) => each.state));

        // The review's renewal leaves the next one due, as when the notebook is two epochs behind.
        yield* laptop.run(
          NotebookKeys.removeRenewing(reviewed, new Set(), (rotation) =>
            Effect.tap(server.take(rotation), () => Ref.set(server.due, true)),
          ),
        );
        yield* laptop.run(
          NotebookKeys.renewReviewed(
            new Set(reviewed.wrappers.map(({ statement }) => statement.id)),
            server.take,
          ),
        );

        assert.deepStrictEqual(
          {
            waits,
            tabletFinds,
            lost,
            still,
            unrenewed,
            stands: [
              yield* laptop.run(NotebookKeys.reconcile),
              yield* tablet.run(NotebookKeys.reconcile),
            ],
            settled: yield* tablet.run(NotebookKeys.unsettled),
            after: yield* generations(server),
          },
          {
            waits: "unreviewed",
            tabletFinds: true,
            lost: "offline",
            still: "unreviewed",
            unrenewed: [0, 1],
            stands: ["current", "current"],
            settled: false,
            after: [0, 1, 2, 3],
          },
        );
      }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  it.effect("a renewal made on the restored chain first leaves the other device a mismatch", () =>
    Effect.gen(function* () {
      const { server, laptop, tablet } = yield* twoDevices;
      yield* renewedBy(laptop, server);
      yield* server.restore;
      const listed = yield* tablet.run(Effect.flatMap(KeyServer.Service, (each) => each.state));
      yield* Ref.set(server.due, true);
      yield* tablet.run(NotebookKeys.removeRenewing(listed, new Set(), server.take));
      const [before] = yield* Ref.get(server.kept);

      assert.deepStrictEqual(
        {
          laptop: yield* laptop.run(NotebookKeys.reconcile),
          tablet: yield* tablet.run(NotebookKeys.reconcile),
          kept: before?.rotation.record.generation,
          after: yield* generations(server),
        },
        { laptop: "mismatch", tablet: "current", kept: 1, after: [0, 1] },
      );
    }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  it.effect("a card the re-send dropped shows, so the student makes a new one", () =>
    Effect.gen(function* () {
      const { server, laptop } = yield* twoDevices;
      yield* Ref.set(server.droppedCard, true);
      const dropped = yield* laptop.run(NotebookKeys.reconcile);
      yield* Ref.set(server.droppedCard, false);

      assert.deepStrictEqual(
        [dropped, yield* laptop.run(NotebookKeys.reconcile)],
        ["card-dropped", "current"],
      );
    }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );
});

it.effect("a passkey that signs in while a renewal is due links itself after it", () =>
  Effect.gen(function* () {
    const server = yield* fakeServer;
    const phone = yield* device(server);
    yield* phone.run(NotebookKeys.status);
    yield* phone.run(NotebookKeys.reconcile);
    yield* Ref.set(server.due, true);

    const waits = yield* reasonOf(
      phone.run(
        NotebookKeys.usePasskey("cred-1", Option.some(Redacted.make(new Uint8Array(32).fill(1)))),
      ),
    );

    const linked = Effect.map(Ref.get(server.stored), ({ wrappers }) =>
      wrappers.some(({ statement }) => statement.kind === Wrapper.kindByte.prf),
    );

    const before = yield* linked;
    const stands = yield* phone.run(upkeep());

    assert.deepStrictEqual(
      { waits, before, stands, after: yield* linked },
      { waits: "renewal-due", before: false, stands: "current", after: true },
    );
  }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
);

// An operator ended the sessions, so the renewal due drops the link that just unlocked (ADR 0047).
it.effect.each(["offline", "busy", "server-error"] as const)(
  "a passkey that unlocked links itself after a renewal whose first try got no answer: %s",
  (why) =>
    Effect.gen(function* () {
      const server = yield* fakeServer;
      const phone = yield* device(server);
      const prf = Option.some(Redacted.make(new Uint8Array(32).fill(1)));
      yield* phone.run(NotebookKeys.status);
      yield* phone.run(NotebookKeys.usePasskey("cred-1", prf));
      yield* phone.run(NotebookKeys.reconcile);

      const links = Effect.map(Ref.get(server.stored), ({ wrappers }) =>
        wrappers.flatMap(({ statement }) =>
          statement.kind === Wrapper.kindByte.prf ? [statement.id] : [],
        ),
      );

      const old = yield* links;
      const silent = yield* Ref.make(true);

      const tablet = yield* device({
        ...server,
        server: {
          ...server.server,
          rotate: (rotation) =>
            Effect.flatMap(Ref.getAndSet(silent, false), (now) =>
              now
                ? Effect.fail(KeyServer.Unreachable.make({ why }))
                : server.server.rotate(rotation),
            ),
        },
      });

      yield* Ref.set(server.unbound, old);
      yield* Ref.set(server.due, true);
      yield* tablet.run(NotebookKeys.usePasskey("cred-1", prf));
      const first = yield* reasonOf(tablet.run(upkeep()));
      const stands = yield* tablet.run(upkeep());
      const now = yield* links;

      assert.deepStrictEqual(
        {
          first,
          stands,
          due: yield* Ref.get(server.due),
          again: now.length,
          old: old.includes(now[0] ?? ""),
        },
        { first: why, stands: "current", due: false, again: 1, old: false },
      );
    }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
);

// The renewal that drops the link comes later than the first settled step.
it.effect.each([
  { left: "another device was faster", stands: "current" },
  { left: "the student's review is due", stands: "unreviewed" },
] as const)(
  "a passkey that unlocked links itself after a renewal that came later: $left",
  ({ left, stands }) =>
    Effect.gen(function* () {
      const server = yield* fakeServer;
      const phone = yield* device(server);
      const prf = Option.some(Redacted.make(new Uint8Array(32).fill(1)));
      yield* phone.run(NotebookKeys.status);
      yield* phone.run(NotebookKeys.usePasskey("cred-1", prf));
      yield* phone.run(NotebookKeys.reconcile);

      const links = Effect.map(Ref.get(server.stored), ({ wrappers }) =>
        wrappers.flatMap(({ statement }) =>
          statement.kind === Wrapper.kindByte.prf ? [statement.id] : [],
        ),
      );

      const old = yield* links;
      const first = yield* Ref.make(stands === "current");
      const suite = yield* CryptoSuite.Service;

      const tablet = yield* device({
        ...server,
        server: {
          ...server.server,
          // The phone renews between the tablet's read and its own renewal.
          rotate: (rotation) =>
            Effect.flatMap(Ref.getAndSet(first, false), (now) =>
              now
                ? phone
                    .run(upkeep())
                    .pipe(
                      Effect.provideService(CryptoSuite.Service, suite),
                      Effect.orDie,
                      Effect.andThen(Effect.fail(Keys.Stale.make())),
                    )
                : server.server.rotate(rotation),
            ),
        },
      });

      yield* Ref.set(server.unbound, old);
      yield* Ref.set(server.due, true);
      yield* Ref.set(server.quarantined, stands === "unreviewed");
      yield* tablet.run(NotebookKeys.usePasskey("cred-1", prf));
      const answered = yield* tablet.run(upkeep());

      // "Ja, das gehört alles mir", within ten minutes of the sign-in, so without another prompt.
      if (stands === "unreviewed") {
        const state = yield* tablet.run(Effect.flatMap(KeyServer.Service, (each) => each.state));
        yield* tablet.run(NotebookKeys.removeRenewing(state, new Set(old), server.take));
        yield* tablet.run(upkeep());
      }

      assert.deepStrictEqual(
        { left, answered, due: yield* Ref.get(server.due), links: (yield* links).length },
        { left, answered: stands, due: false, links: 1 },
      );
    }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
);

// After a rollback the server reads no new link of a renewal. A device with a key of its own renews
// and links the passkey after it, and a public computer waits, as the release before does there.
it.effect.each([
  { publicComputer: false, stands: "current", due: false, links: 1 },
  { publicComputer: true, stands: "unconfirmed", due: true, links: 0 },
] as const)(
  "a server one release back leaves the new link out, on a public computer: $publicComputer",
  ({ publicComputer, ...expected }) =>
    Effect.gen(function* () {
      const server = yield* fakeServer;
      const phone = yield* device(server);
      const prf = Option.some(Redacted.make(new Uint8Array(32).fill(1)));
      yield* phone.run(NotebookKeys.status);
      yield* phone.run(NotebookKeys.usePasskey("cred-1", prf));
      const { wrappers } = yield* Ref.get(server.stored);
      yield* Ref.set(server.olderServer, true);
      yield* Ref.set(server.due, true);
      const computer = yield* device(server, { publicComputer });
      yield* computer.run(NotebookKeys.usePasskey("cred-1", prf));
      // The phone is gone, and its session with it.
      const [phoneKey] = wrappers;
      yield* Ref.set(server.unbound, [phoneKey?.statement.id ?? ""]);
      const stands = yield* computer.run(upkeep());
      const state = yield* computer.run(Effect.flatMap(KeyServer.Service, (each) => each.state));

      assert.deepStrictEqual(
        {
          stands,
          due: state.renewal,
          links: state.wrappers.filter(({ statement }) => statement.credentialId !== "").length,
        },
        expected,
      );
    }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
);

it.effect("each round that waits for the student says until when, as the server says it then", () =>
  Effect.gen(function* () {
    const server = yield* fakeServer;
    const phone = yield* device(server);
    const prf = Option.some(Redacted.make(new Uint8Array(32).fill(1)));
    yield* phone.run(NotebookKeys.status);
    yield* phone.run(NotebookKeys.usePasskey("cred-1", prf));
    const computer = yield* device(server, { publicComputer: true });
    yield* computer.run(NotebookKeys.usePasskey("cred-1", prf));
    const [phoneKey] = (yield* Ref.get(server.stored)).wrappers;
    yield* Ref.set(server.unbound, [phoneKey?.statement.id ?? ""]);
    yield* Ref.set(server.olderServer, true);
    yield* Ref.set(server.due, true);
    const heard = yield* Ref.make<ReadonlyArray<string>>([]);
    const say = (what: string) => Ref.update(heard, (all) => [...all, what]);

    const round = NotebookKeys.upkeep(
      say,
      () => Effect.void,
      (until) => say(Option.match(until, { onNone: () => "none", onSome: DateTime.formatIso })),
    );

    // A second reset moves the end, and an operator's lock has none.
    for (const until of [
      Option.some(DateTime.makeUnsafe("2026-12-26T08:00:00Z")),
      Option.some(DateTime.makeUnsafe("2026-12-26T19:00:00Z")),
      Option.none(),
    ]) {
      yield* Ref.set(server.waitsUntil, until);
      yield* computer.run(round);
    }

    assert.deepStrictEqual(yield* Ref.get(heard), [
      "2026-12-26T08:00:00.000Z",
      "unconfirmed",
      "2026-12-26T19:00:00.000Z",
      "unconfirmed",
      "none",
      "unconfirmed",
    ]);
  }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
);

it.effect.each([
  { publicComputer: false, answer: "renewed", links: 0 },
  { publicComputer: true, answer: "no-way-in", links: 1 },
] as const)(
  "a passkey at hand that is removed gets no new link, on a public computer: $publicComputer",
  ({ publicComputer, ...expected }) =>
    Effect.gen(function* () {
      const server = yield* fakeServer;
      const phone = yield* device(server);
      const prf = Option.some(Redacted.make(new Uint8Array(32).fill(1)));
      yield* phone.run(NotebookKeys.status);
      yield* phone.run(NotebookKeys.usePasskey("cred-1", prf));
      const here = yield* device(server, { publicComputer });
      yield* here.run(NotebookKeys.usePasskey("cred-1", prf));
      yield* here.run(upkeep());
      // "Kurz bestätigen" before the removal.
      yield* here.run(NotebookKeys.afterConfirmation("cred-1", prf));
      const { wrappers } = yield* Ref.get(server.stored);

      const old = wrappers.flatMap(({ statement }, index) =>
        // The phone's own key, which came first, goes with every passkey link.
        index === 0 || statement.kind === Wrapper.kindByte.prf ? [statement.id] : [],
      );

      const state = yield* here.run(Effect.flatMap(KeyServer.Service, (each) => each.state));

      const removed = here.run(
        NotebookKeys.removeRenewing(
          state,
          new Set(old),
          (rotation) =>
            Effect.gen(function* () {
              yield* Ref.set(server.due, true);
              yield* Ref.set(server.unbound, old.slice(0, 1));

              return yield* server.take(rotation);
            }),
          new Set(["cred-1"]),
        ),
      );

      const answer = yield* Effect.match(removed, {
        onFailure: (error) => (error._tag === "NotebookKeys.Problem" ? error.reason : error._tag),
        onSuccess: () => "renewed",
      });

      const { wrappers: after } = yield* Ref.get(server.stored);

      assert.deepStrictEqual(
        {
          answer,
          links: after.filter(({ statement }) => statement.kind === Wrapper.kindByte.prf).length,
        },
        expected,
      );
    }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
);

// The device keeps each passkey to its own sign-in, since a later one may be another way in.
it.effect.each([
  { answered: true, again: false, links: 1 },
  { answered: true, again: true, links: 0 },
  // The sign-in's passkey opened the notebook only once the server answered.
  { answered: false, again: false, links: 1 },
  { answered: false, again: true, links: 0 },
])(
  "a renewal links the passkey of its own sign-in: answered $answered, signed in again $again",
  ({ answered, again, links }) =>
    Effect.gen(function* () {
      const server = yield* fakeServer;
      const phone = yield* device(server);
      const tablet = yield* device(server);
      const prf = Option.some(Redacted.make(new Uint8Array(32).fill(1)));
      yield* phone.run(NotebookKeys.status);
      yield* phone.run(NotebookKeys.usePasskey("cred-1", prf));
      yield* Ref.set(server.offline, !answered);
      yield* Effect.exit(tablet.run(NotebookKeys.usePasskey("cred-1", prf)));
      yield* Ref.set(server.offline, false);

      if (again) yield* Ref.set(tablet.serverSession, yield* server.signIn);

      const { status } = yield* tablet.run(NotebookKeys.settle);
      yield* Ref.set(server.due, true);
      const stands = yield* tablet.run(upkeep());
      const { records, wrappers } = yield* Ref.get(server.stored);

      assert.deepStrictEqual(
        {
          status: status._tag,
          stands,
          records: records.length,
          links: wrappers.filter(({ statement }) => statement.kind === Wrapper.kindByte.prf).length,
        },
        { status: "Unlocked", stands: "current", records: 2, links },
      );
    }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
);

it.effect("a device whose renewal came second has the first one's key in the same round", () =>
  Effect.gen(function* () {
    const server = yield* fakeServer;
    const phone = yield* device(server);
    const prf = Option.some(Redacted.make(new Uint8Array(32).fill(1)));
    yield* phone.run(NotebookKeys.status);
    yield* phone.run(NotebookKeys.usePasskey("cred-1", prf));
    const suite = yield* CryptoSuite.Service;
    const faster = yield* Ref.make(true);

    const tablet = yield* device({
      ...server,
      server: {
        ...server.server,
        // The phone renews between the tablet's read and its own renewal.
        rotate: (rotation) =>
          Effect.flatMap(Ref.getAndSet(faster, false), (now) =>
            now
              ? phone
                  .run(upkeep())
                  .pipe(
                    Effect.provideService(CryptoSuite.Service, suite),
                    Effect.orDie,
                    Effect.andThen(server.server.rotate(rotation)),
                  )
              : server.server.rotate(rotation),
          ),
      },
    });

    yield* tablet.run(NotebookKeys.usePasskey("cred-1", prf));
    yield* tablet.run(upkeep());
    // Nothing waits here any more that would bring another round.
    yield* TestClock.adjust(Duration.minutes(Keys.freshSignInMinutes));
    yield* Ref.set(server.due, true);
    const stands = yield* tablet.run(upkeep(1));

    assert.deepStrictEqual(
      {
        stands,
        unsettled: yield* tablet.run(NotebookKeys.unsettled),
        records: (yield* Ref.get(server.stored)).records.length,
      },
      { stands: "current", unsettled: false, records: 2 },
    );
  }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
);

// It holds no seal of its own, so a renewal cut off after the server took it would lock it out.
it.effect("a renewal the student walks away from still reaches a public computer", () =>
  Effect.gen(function* () {
    const server = yield* fakeServer;
    const phone = yield* device(server);
    yield* phone.run(NotebookKeys.status);
    const code = Redacted.value(yield* phone.run(createCard));
    const taken = yield* Deferred.make<void>();
    const answers = yield* Deferred.make<void>();

    const kiosk = yield* device(
      {
        ...server,
        server: {
          ...server.server,
          rotate: (rotation) =>
            server.server.rotate(rotation).pipe(
              Effect.tap(() => Deferred.succeed(taken, undefined)),
              Effect.tap(() => Deferred.await(answers)),
            ),
        },
      },
      { publicComputer: true },
    );

    yield* kiosk.run(NotebookKeys.unlockWithCode(code));
    yield* Ref.set(server.due, true);
    const engine = yield* Effect.scope;

    const step = yield* kiosk
      .run(
        NotebookKeys.renewFirst.pipe(
          Effect.provideService(NotebookKeys.Around, (renewal) =>
            Effect.provideService(EngineScope.run(renewal), EngineScope.Service, engine),
          ),
        ),
      )
      .pipe(Effect.forkChild({ startImmediately: true }));

    yield* Deferred.await(taken);
    yield* Fiber.interrupt(step);
    yield* Deferred.succeed(answers, undefined);

    assert.strictEqual(yield* kiosk.run(NotebookKeys.reconcile), "current");
  }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
);

// "E-Mail-Adresse entfernen" and "Notfallkarte erstellen" can't go on before a due renewal.
it.effect("a step that needs the renewal makes it, or says what the student does first", () =>
  Effect.gen(function* () {
    const attempt = (
      before: (server: Effect.Success<typeof fakeServer>) => Effect.Effect<void>,
      { unlocks = true, ...setup }: Setup & { readonly unlocks?: boolean } = {},
    ) =>
      Effect.gen(function* () {
        const server = yield* fakeServer;
        const phone = yield* device(server);
        const laptop = yield* device(server, setup);
        const stood = yield* Ref.make<NotebookKeys.Reconciled | "unheard">("unheard");
        yield* phone.run(NotebookKeys.status);
        const code = Redacted.value(yield* phone.run(createCard));

        if (unlocks) yield* laptop.run(NotebookKeys.unlockWithCode(code));

        yield* Ref.set(server.due, true);
        yield* before(server);

        const answered = yield* laptop.run(
          NotebookKeys.renewFirst.pipe(
            Effect.as("renewed"),
            Effect.catchTags({ "NotebookKeys.Problem": ({ reason }) => Effect.succeed(reason) }),
            Effect.provideService(NotebookKeys.Stood, (found) => Ref.set(stood, found)),
          ),
        );

        const due = (yield* Ref.get(server.due)) ? "still due" : "done";

        return [answered, yield* Ref.get(stood), due];
      });

    assert.deepStrictEqual(
      {
        renews: yield* attempt(() => Effect.void),
        locked: yield* attempt(() => Effect.void, { unlocks: false }),
        keysMissing: yield* attempt(() => Effect.void, { keysMissing: true }),
        review: yield* attempt((server) => Ref.set(server.quarantined, true)),
        // As after a password reset, while the passkey is the only other way into the notebook.
        waits: yield* attempt((server) =>
          Ref.set(server.waitsUntil, Option.some(DateTime.makeUnsafe("2026-12-26T08:00:00Z"))),
        ),
        noAnswer: yield* attempt((server) => Ref.set(server.offline, true)),
      },
      {
        renews: ["renewed", "current", "done"],
        locked: ["locked", "unheard", "still due"],
        // The notice above the tabs names the other device by the same sign, at once.
        keysMissing: ["elsewhere", "keys-missing", "still due"],
        review: ["unreviewed", "unreviewed", "still due"],
        waits: ["not-fresh", "unconfirmed", "still due"],
        noAnswer: ["offline", "unheard", "still due"],
      },
    );
  }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
);

it.effect("a passkey that unlocked is forgotten once its sign-in can't add a link any more", () =>
  Effect.gen(function* () {
    const server = yield* fakeServer;
    const phone = yield* device(server);
    const prf = Option.some(Redacted.make(new Uint8Array(32).fill(1)));
    yield* phone.run(NotebookKeys.status);
    yield* phone.run(NotebookKeys.usePasskey("cred-1", prf));
    yield* phone.run(upkeep());
    const { wrappers } = yield* Ref.get(server.stored);
    const old = wrappers.map(({ statement }) => statement.id);
    const tablet = yield* device(server);
    yield* Ref.set(server.unbound, old);
    yield* Ref.set(server.due, true);
    yield* Ref.set(server.quarantined, true);
    yield* tablet.run(NotebookKeys.usePasskey("cred-1", prf));
    const waits = yield* tablet.run(upkeep());
    yield* TestClock.adjust(Duration.minutes(Keys.freshSignInMinutes));
    // The review comes now. The fake server takes a link from any sign-in, however old.
    const state = yield* tablet.run(Effect.flatMap(KeyServer.Service, (each) => each.state));
    yield* tablet.run(NotebookKeys.removeRenewing(state, new Set(old), server.take));
    const stands = yield* tablet.run(upkeep());
    const { methods, securedBy } = yield* tablet.run(NotebookKeys.summary);

    // What the line above the tabs goes by: only this device opens the notebook.
    assert.deepStrictEqual(
      { waits, stands, securedBy, kinds: methods.map(({ kind }) => kind) },
      { waits: "unreviewed", stands: "current", securedBy: "this-device", kinds: ["device"] },
    );
  }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
);

// "Kurz bestätigen" by passkey ends the session that linked it. The review's renewal drops every
// old link and brings a new one for the passkey at hand.
it.effect("the passkey that confirmed a review opens the notebook again after it", () =>
  Effect.gen(function* () {
    const server = yield* fakeServer;
    const phone = yield* device(server);
    const prf = Option.some(Redacted.make(new Uint8Array(32).fill(1)));
    yield* phone.run(NotebookKeys.status);
    yield* phone.run(NotebookKeys.usePasskey("cred-1", prf));
    yield* phone.run(NotebookKeys.reconcile);
    yield* Ref.set(server.due, true);
    yield* Ref.set(server.quarantined, true);

    const links = Effect.map(Ref.get(server.stored), ({ wrappers }) =>
      wrappers.flatMap(({ statement }) =>
        statement.kind === Wrapper.kindByte.prf ? [statement.id] : [],
      ),
    );

    const old = yield* links;
    yield* phone.run(NotebookKeys.afterConfirmation("cred-1", prf));
    const state = yield* phone.run(Effect.flatMap(KeyServer.Service, (each) => each.state));
    yield* phone.run(
      NotebookKeys.removeRenewing(state, new Set(old), (rotation) =>
        Effect.andThen(Ref.set(server.unbound, old), server.take(rotation)),
      ),
    );
    const renewed = yield* links;
    const stands = yield* phone.run(upkeep());

    assert.deepStrictEqual(
      { new: renewed.filter((id) => !old.includes(id)).length, stands, kept: yield* links },
      { new: 1, stands: "current", kept: renewed },
    );
  }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
);

describe("the device's pin", () => {
  /**
   * The account's generation 1 with a root key from `fill`, linked from generation 0, and every
   * wrapper the server holds now re-endorsed and sealed to it: the honest renewal, or the server's
   * fork with the stolen generation 0.
   */
  const successor = (server: FakeServer, old: AccountKey.Keys, fill: number) =>
    Effect.gen(function* () {
      const { records, wrappers } = yield* Ref.get(server.stored);
      const [record0] = records;

      if (record0 === undefined) return yield* Effect.die("No key");
      const root = Redacted.make(new Uint8Array(32).fill(fill));
      const keys = yield* AccountKey.derive(root, account, 1);
      const record = yield* AccountKey.record(keys, { keys: old, record: record0 });

      const sealed = yield* Effect.forEach(
        wrappers,
        ({ statement }) =>
          Effect.gen(function* () {
            const kept = yield* Wrapper.reendorse(statement, record0, keys);

            return Keys.Sealed.make({ statement: kept, seal: yield* Wrapper.seal(kept, keys) });
          }),
        { concurrency: 1 },
      );

      return { records: [record0, record], wrappers: sealed };
    });

  /** The engine's wipe after a removal the server reports: every secret goes, the pin stays. */
  const wipe = Effect.flatMap(Ports.DeviceSecrets, (secrets) =>
    Effect.forEach(Ports.SecretName.literals, (name) => secrets.remove(name), {
      concurrency: 1,
      discard: true,
    }),
  );

  /** A phone that started the key with a passkey, and Lena's card. */
  const phoneWithCard = Effect.gen(function* () {
    const server = yield* fakeServer;
    const phone = yield* device(server);
    const output = Option.some(Redacted.make(new Uint8Array(32).fill(1)));
    yield* phone.run(NotebookKeys.status);
    yield* phone.run(NotebookKeys.usePasskey("cred-1", output));
    const code = Redacted.value(yield* phone.run(createCard));
    const [old] = yield* Ref.get(phone.unlocked);

    if (old === undefined) return yield* Effect.die("No key");

    const holds = (fill: number) =>
      Effect.map(Ref.get(phone.unlocked), (all) => {
        const last = all.at(-1);

        return last !== undefined && [...Redacted.value(last.rootKey)].every((b) => b === fill);
      });

    return { server, phone, output, code, old, holds };
  });

  it.effect("a device that holds the renewed key keeps it when an unlock meets a fork", () =>
    Effect.gen(function* () {
      const { server, phone, output, code, old, holds } = yield* phoneWithCard;
      const honest = yield* successor(server, old, 7);
      const fork = yield* successor(server, old, 66);

      yield* Ref.set(server.stored, honest);
      yield* phone.run(NotebookKeys.usePasskey("cred-1", output));
      const renewed = yield* holds(7);

      yield* Ref.set(server.stored, fork);
      const passkey = yield* reasonOf(phone.run(NotebookKeys.usePasskey("cred-1", output)));
      const card = yield* reasonOf(phone.run(NotebookKeys.unlockWithCode(code)));

      assert.deepStrictEqual(
        { renewed, passkey, card, kept: yield* holds(7) },
        { renewed: true, passkey: "untrusted", card: "untrusted", kept: true },
      );
    }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  it.effect("a device the server reported removed recovers no fork, and the honest key", () =>
    Effect.gen(function* () {
      const { server, phone, code, old, holds } = yield* phoneWithCard;
      const honest = yield* successor(server, old, 7);
      const fork = yield* successor(server, old, 66);

      yield* Ref.set(server.stored, honest);
      yield* phone.run(NotebookKeys.unlockWithCode(code));
      yield* phone.run(wipe);

      yield* Ref.set(server.stored, fork);
      const locked = (yield* phone.run(NotebookKeys.status))._tag;
      const refused = yield* reasonOf(phone.run(NotebookKeys.unlockWithCode(code)));
      const keyAfterFork = Option.isSome(yield* phone.rootKey);

      yield* Ref.set(server.stored, honest);
      yield* phone.run(NotebookKeys.unlockWithCode(code));

      assert.deepStrictEqual(
        { locked, refused, keyAfterFork, honest: yield* holds(7) },
        { locked: "Locked", refused: "untrusted", keyAfterFork: false, honest: true },
      );
    }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );

  it.effect("a device removed while behind at generation 0 recovers the honest generation 1", () =>
    Effect.gen(function* () {
      const { server, phone, code, old, holds } = yield* phoneWithCard;
      yield* phone.run(wipe);
      yield* Ref.set(server.stored, yield* successor(server, old, 7));
      yield* phone.run(NotebookKeys.unlockWithCode(code));

      assert.deepStrictEqual(
        { status: (yield* phone.run(NotebookKeys.status))._tag, honest: yield* holds(7) },
        { status: "Unlocked", honest: true },
      );
    }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
  );
});

// A key that doesn't check out here, or one a newer app wrote, says nothing about the card. The device
// forgot it all the same.
it.effect.each([{ stands: "locked" }, { stands: "behind" }] as const)(
  "a $stands device keeps a card whose key it can't accept",
  ({ stands }) =>
    Effect.gen(function* () {
      const server = yield* fakeServer;
      const phone = yield* device(server);
      // A public computer has no seal of its own, so a renewal elsewhere leaves it behind.
      const other = yield* device(server, { publicComputer: stands === "behind" });
      yield* phone.run(NotebookKeys.status);
      const text = yield* phone.run(createCard);
      const code = yield* NotebookKeys.typedCard(Redacted.value(text));

      if (stands === "behind") {
        yield* other.run(NotebookKeys.unlockWithCode(Redacted.value(text)));
        yield* Ref.set(server.due, true);
        yield* phone.run(NotebookKeys.reconcile);
      }

      const { wrappers } = yield* Ref.get(server.stored);
      const card = wrappers.find(({ statement }) => statement.kind === Wrapper.kindByte.code);

      if (card === undefined) return yield* Effect.die("The card wasn't stored");

      const planted = yield* AccountKey.derive(
        Redacted.make(new Uint8Array(32).fill(66)),
        account,
        0,
      );

      const { seal } = yield* Wrapper.create(
        { id: card.statement.id, kind: "code", place: "card", credentialId: "" },
        code,
        planted,
      );

      yield* Ref.set(
        server.seals,
        Option.some([Keys.Sealed.make({ statement: card.statement, seal })]),
      );

      yield* other.run(typed(code));
      const refused = (yield* other.run(NotebookKeys.settle)).card;

      assert.deepStrictEqual(
        { refused, kept: Option.isSome(yield* other.run(NotebookKeys.pendingCard)) },
        { refused: Option.some("untrusted"), kept: true },
      );
    }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
);

// The card opened the notebook, and the student's word that they have it got no answer.
it.effect("a card stays until the server answered that it counts", () =>
  Effect.gen(function* () {
    const server = yield* fakeServer;
    const phone = yield* device(server);
    const laptop = yield* device(server);
    yield* phone.run(NotebookKeys.status);
    const { text } = yield* phone.run(NotebookKeys.replaceCard);
    const held = Effect.map(laptop.run(NotebookKeys.pendingCard), Option.isSome);
    yield* Ref.set(server.loseAnswer, true);
    const code = yield* NotebookKeys.typedCard(Redacted.value(text));
    yield* laptop.run(typed(code));
    const opened = (yield* laptop.run(NotebookKeys.status))._tag;
    const unanswered = yield* held;
    yield* laptop.run(NotebookKeys.settle);

    assert.deepStrictEqual(
      { opened, unanswered, answered: yield* held },
      { opened: "Unlocked", unanswered: true, answered: false },
    );
  }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
);

// The release before this one stored the mark too, by the server's word only.
it.effect("a retired card an earlier release stored still says so, and ends with the student", () =>
  Effect.gen(function* () {
    const phone = yield* device(yield* fakeServer);
    const code = (yield* RecoveryCode.generate).bytes;
    const [endsAtSaved, replaced] = [1, 8];

    yield* phone.run(
      Effect.flatMap(Ports.DeviceSecrets, (secrets) =>
        secrets.set(
          "pending-card",
          new Uint8Array([...Redacted.value(code), endsAtSaved + replaced]),
        ),
      ),
    );

    yield* phone.run(NotebookKeys.settle);
    const card = Option.getOrThrow(yield* phone.run(NotebookKeys.pendingCard));
    yield* phone.run(NotebookKeys.leaveCard(code));

    assert.deepStrictEqual(
      {
        says: card.replaced && NotebookKeys.inCardStep(card),
        late: card.late,
        left: Option.isSome(yield* phone.run(NotebookKeys.pendingCard)),
      },
      { says: true, late: false, left: false },
    );
  }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
);

// Signing out forgets the card with the device, and the server may never have got it.
it.effect("signing out of a locked device takes a card that waits there", () =>
  Effect.gen(function* () {
    const server = yield* fakeServer;
    const phone = yield* device(server);
    yield* phone.run(NotebookKeys.status);
    const text = yield* phone.run(createCard);

    const asks = (endsAtSaved: boolean) =>
      Effect.gen(function* () {
        const laptop = yield* device(server);
        yield* laptop.run(fresh((yield* RecoveryCode.generate).bytes, endsAtSaved));
        const shown = yield* laptop.run(NotebookKeys.atSignOut);
        yield* laptop.run(NotebookKeysTesting.cardSaved);
        const saved = yield* laptop.run(NotebookKeys.atSignOut);
        yield* laptop.run(NotebookKeys.unlockWithCode(Redacted.value(text)));

        return [shown, saved, yield* laptop.run(NotebookKeys.atSignOut)];
      });

    assert.deepStrictEqual(
      { login: yield* asks(false), card: yield* asks(true) },
      { login: ["code", "login-waits", "kept"], card: ["code", "card-waits", "kept"] },
    );
  }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("NotebookKeys.test"))),
);
