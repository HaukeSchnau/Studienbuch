import { assert, it } from "@effect/vitest";
import { Keys } from "@stu/api/Keys";
import { AccountKey, RecoveryCode, Wrapper } from "@stu/e2ee";
import { TestCrypto } from "@stu/e2ee/testing";
import { Ports, SyncClient } from "@stu/sync/client";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import * as Struct from "effect/Struct";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";

import { SessionStore } from "../../infra/auth/SessionStore.ts";
import { Device } from "../../infra/device/Device.ts";
import { DeviceSessions } from "../../infra/keychain/DeviceSessions.ts";
import { Keychain } from "../../infra/keychain/Keychain.ts";
import { MemoryKeychain } from "../../infra/keychain/MemoryKeychain.ts";
import { AppLifecycle } from "../../infra/lifecycle/AppLifecycle.ts";
import { EngineScope } from "../../infra/runtime/EngineScope.ts";
import { AccountState } from "../account/AccountState.ts";
import { KeyServer } from "./KeyServer.ts";
import { WaysInState } from "../ways-in/WaysInState.ts";
import { KeysState } from "./KeysState.ts";
import { NotebookKeys } from "./NotebookKeys.ts";
import { Offered } from "./Offered.ts";

const accountId = "lena";

/** The session of a sign-in that hands a card over. */
const newSession = Redacted.make("new");

const offline: SyncClient.Status = {
  connection: "offline",
  pushing: false,
  pulling: false,
  waiting: 0,
  updateRequired: Option.none(),
  held: Option.none(),
  revoked: false,
  behind: false,
};

const signedIn = AsyncResult.success(
  Option.some({ accountId, token: Option.none(), demo: false, publicComputer: false }),
);

/** A device of an account whose notebook no passkey and no card opens. */
const device = (
  keyring: Partial<NotebookKeys.Keyring["Service"]>,
  status: SyncClient.Status = offline,
) =>
  Layer.mergeAll(
    Layer.mock(NotebookKeys.Keyring)(keyring),
    Layer.mock(SyncClient.Service)({
      status: {
        get: Effect.succeed(status),
        changes: Stream.concat(Stream.make(status), Stream.never),
      },
    }),
    NotebookKeys.guard,
    SessionStore.layer.pipe(
      Layer.provide(DeviceSessions.layer),
      Layer.provide(Layer.succeed(Ports.Server)({ origin: new URL("https://one.example") })),
    ),
    Layer.unwrap(
      Effect.gen(function* () {
        const keys = yield* AccountKey.generate(accountId, 0);
        const records = [yield* AccountKey.record(keys, "first")];

        const state = Keys.State.make({
          records,
          wrappers: [],
          renewal: false,
          staged: [],
          renewalWaitsUntil: null,
          newPasswordUntil: null,
          droppedCard: false,
          untilRenewal: [],
          droppedLink: false,
          restoredTo: null,
        });

        return Layer.mock(KeyServer.Service)({
          state: Effect.succeed(state),
          fetchSeals: () => Effect.succeed(Keys.Seals.make({ records, wrappers: [] })),
        });
      }),
    ),
  ).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(Ports.Session)({
          accountId,
          token: Effect.succeedSome(newSession),
          changes: Stream.make(Option.some(newSession)),
          ended: () => Effect.void,
        }),
        Device.layer({ name: "test" }),
        Layer.succeed(Device.PublicComputer)(false),
        Keychain.secrets("test"),
        Keychain.keyPin("test"),
        TestCrypto.layer("KeysState.test"),
      ),
    ),
    Layer.provideMerge(MemoryKeychain.layer()),
  );

const locked = device({});

/** It holds the newest key, and no renewal is due. */
const settledDevice = (status: SyncClient.Status = offline) =>
  Layer.unwrap(
    Effect.map(AccountKey.generate(accountId, 0), (keys) =>
      device({ held: () => Effect.succeedSome(keys) }, status),
    ),
  ).pipe(Layer.provide(TestCrypto.layer("KeysState.test")));

const output = Option.some(Redacted.make(new Uint8Array(32).fill(7)));

/** What a sign-in with a passkey leaves for the step, with the PRF output where the passkey has one. */
const passkey =
  (prf: Option.Option<Redacted.Redacted<Uint8Array>>) => (registry: AtomRegistry.AtomRegistry) =>
    registry.set(Offered.prf, Option.some({ accountId, credentialId: "cred", prf }));

const card = (registry: AtomRegistry.AtomRegistry) =>
  registry.set(
    Offered.card,
    Option.some({
      accountId,
      token: newSession,
      code: Redacted.make(new Uint8Array(16).fill(7)),
      endsAtSaved: false,
      unsaved: false,
    }),
  );

// "Notizbuch entsperren" opens after the sign-in and says why it didn't open the notebook already.
it.effect.each([
  { by: "a passkey that only signs in", offer: passkey(Option.none()), says: "passkey-no-match" },
  { by: "a passkey whose link is gone", offer: passkey(output), says: "passkey-no-match" },
  { by: "a Notfallkarte that opens nothing", offer: card, says: "no-match" },
  // Its output waits here since a sign-in the server gave no answer to.
  { by: "a card after a passkey that waits", offer: card, says: "no-match", waits: output },
] as const)("the reason stays after a sign-in with $by", ({ offer, says, waits = Option.none() }) =>
  Effect.gen(function* () {
    const registry = AtomRegistry.make({
      initialValues: [
        [KeysState.runtime(accountId).layer, locked],
        [AccountState.current, signedIn, { skipInitialRun: true }],
      ],
    });

    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));

    if (Option.isSome(waits)) {
      yield* AtomRegistry.getResult(
        registry,
        KeysState.runtime(accountId).atom(NotebookKeys.keepPasskey("cred-old", waits)),
      );
    }

    offer(registry);
    registry.mount(KeysState.status(accountId));

    // The step clears what the sign-in left, and must not run again for that and lose the reason.
    yield* Effect.forEach(
      [Offered.prf, Offered.card],
      (offered) =>
        AtomRegistry.toStream<Option.Option<unknown>>(registry, offered).pipe(
          Stream.filter(Option.isNone),
          Stream.runHead,
        ),
      { concurrency: 1 },
    );

    const settled = Effect.map(
      AtomRegistry.getResult(registry, KeysState.status(accountId), { suspendOnWaiting: true }),
      (status) => ({ status: status._tag, says: registry.get(KeysState.signInProblem) }),
    );

    const first = yield* settled;
    // As after a passkey prompt the student cancelled.
    registry.refresh(KeysState.status(accountId));

    assert.deepStrictEqual(
      [first, yield* settled],
      [
        { status: "Locked", says: Option.some(says) },
        { status: "Locked", says: Option.some(says) },
      ],
    );
  }).pipe(Effect.scoped),
);

// `Account.keep` hands the card over before it stores the session. A key call in between went out with
// the one that ended, and nobody asked again: another card had the device's place, so this one was
// gone, or the notebook stayed closed until the connection changed.
it.effect.each([
  { holds: "no key", status: "Locked" },
  { holds: "an older key", status: "Unlocked" },
])(
  "a card that signed in beside another one waits for its session on a device with $holds",
  ({ holds, status: expected }) =>
    Effect.gen(function* () {
      const session = yield* SubscriptionRef.make(Option.some(Redacted.make("ended")));
      const answers = { refused: 0, seals: 0 };
      const old = yield* AccountKey.generate(accountId, 0);
      const first = yield* AccountKey.record(old, "first");
      const next = yield* AccountKey.generate(accountId, 1);
      const records = [first, yield* AccountKey.record(next, { keys: old, record: first })];

      const signsIn = Layer.succeed(Ports.Session)({
        accountId,
        token: SubscriptionRef.get(session),
        changes: SubscriptionRef.changes(session),
        ended: () => Effect.void,
      });

      const server = Layer.effect(KeyServer.Service)(
        Effect.map(KeyServer.Service, (inner) =>
          KeyServer.Service.of({
            ...inner,
            state: Effect.flatMap(SubscriptionRef.get(session), (token) => {
              if (SessionStore.sameToken(token, Option.some(newSession))) {
                return Effect.map(inner.state, (state) =>
                  Keys.State.make(Struct.assign(state, { records })),
                );
              }

              answers.refused += 1;

              return Keys.SignedOut.make();
            }),
            fetchSeals: (method) => {
              answers.seals += 1;

              return inner.fetchSeals(method);
            },
          }),
        ),
      );

      const registry = AtomRegistry.make({
        initialValues: [
          [
            KeysState.runtime(accountId).layer,
            Layer.merge(server, signsIn).pipe(
              Layer.provideMerge(device({ held: () => Effect.succeedNone })),
            ),
          ],
          [AccountState.current, signedIn, { skipInitialRun: true }],
        ],
      });

      yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
      const code = Redacted.make(new Uint8Array(16).fill(8));
      yield* AtomRegistry.getResult(
        registry,
        KeysState.runtime(accountId).atom(
          Effect.gen(function* () {
            if (holds === "an older key") {
              yield* (yield* Ports.DeviceSecrets).set("root-key", Redacted.value(old.rootKey));
            }

            yield* NotebookKeys.holdCard({ code, endsAtSaved: true, unsaved: true });
          }),
        ),
      );

      card(registry);
      const status = KeysState.status(accountId);
      registry.mount(status);
      // Long enough for a key call that doesn't wait.
      yield* Effect.repeat(Effect.yieldNow, { times: 50 });
      yield* SubscriptionRef.set(session, Option.some(newSession));
      const { _tag } = yield* AtomRegistry.getResult(registry, status, { suspendOnWaiting: true });

      assert.deepStrictEqual(
        { status: _tag, ...answers, offered: Option.isSome(registry.get(Offered.card)) },
        { status: expected, refused: 0, seals: 1, offered: false },
      );
    }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("KeysState.test"))),
);

// Another device may have linked a passkey or made the first card. Nothing tells this one, whose line
// above the tabs would stand for as long as it stays online.
it.effect.each([
  { onlyDevices: true, droppedLink: false, runs: true },
  // Its notice says which passkey to use, until the student did so on any device.
  { onlyDevices: false, droppedLink: true, runs: true },
  { onlyDevices: false, droppedLink: false, runs: false },
])(
  "counts the ways in again on a look at the page: $onlyDevices, $droppedLink",
  ({ onlyDevices, droppedLink, runs }) =>
    Effect.gen(function* () {
      const registry = AtomRegistry.make({
        initialValues: [
          [KeysState.runtime(accountId).layer, settledDevice()],
          [AccountState.current, signedIn, { skipInitialRun: true }],
          [KeysState.onlyDevices, onlyDevices],
          [KeysState.droppedLink, droppedLink],
        ],
      });

      yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
      // Offline here, so a round ends at once.
      const round = KeysState.reconciled(accountId);
      registry.mount(round);
      yield* AtomRegistry.getResult(registry, round, { suspendOnWaiting: true });
      let again = false;

      registry.subscribe(round, () => {
        again = true;
      });

      yield* AtomRegistry.getResult(registry, KeysState.checkedHere(accountId), {
        suspendOnWaiting: true,
      });

      assert.strictEqual(again, runs);
    }).pipe(Effect.scoped),
);

// The notice for "unconfirmed" names the time the wait ends, which only the round after the step reads.
it.effect.each([
  { found: "keys-missing", notice: "keys-missing" },
  { found: "unconfirmed", notice: "current" },
] as const)("a step that may renew tells the notice at once: $found", ({ found, notice }) =>
  Effect.gen(function* () {
    const engine = Layer.succeed(EngineScope.Service, yield* Effect.scope);

    const registry = AtomRegistry.make({
      initialValues: [
        [KeysState.runtime(accountId).layer, Layer.merge(locked, engine)],
        [AccountState.current, signedIn, { skipInitialRun: true }],
      ],
    });

    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));

    const step = KeysState.runtime(accountId).fn<void>()((_, get) =>
      Effect.flatMap(NotebookKeys.Stood, (tell) => tell(found)).pipe(
        KeysState.mayRenew(accountId, get),
      ),
    );

    registry.mount(step);
    registry.set(step, undefined);
    yield* AtomRegistry.getResult(registry, step, { suspendOnWaiting: true });

    assert.strictEqual(registry.get(KeysState.stands), notice);
  }).pipe(Effect.scoped),
);

// "Geräte und Schlüssel" says that a new key is on its way, and has to stop by itself once it's there.
it.effect("the list of ways in reads the server again after each key round", () =>
  Effect.gen(function* () {
    const registry = AtomRegistry.make({
      initialValues: [
        [KeysState.runtime(accountId).layer, settledDevice({ ...offline, connection: "online" })],
        [AccountState.current, signedIn, { skipInitialRun: true }],
      ],
    });

    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
    const round = KeysState.reconciled(accountId);
    const list = WaysInState.listed(accountId);
    registry.mount(round);
    registry.mount(list);

    const settled = Effect.all(
      [
        AtomRegistry.getResult(registry, KeysState.status(accountId), { suspendOnWaiting: true }),
        AtomRegistry.getResult(registry, round, { suspendOnWaiting: true }),
        // No server answers here, which ends a read as well.
        Effect.exit(AtomRegistry.getResult(registry, list, { suspendOnWaiting: true })),
      ],
      { concurrency: 1 },
    );

    yield* settled;
    let reads = 0;

    registry.subscribe(list, (now) => {
      if (!now.waiting) reads += 1;
    });
    registry.refresh(round);
    yield* settled;

    assert.isAbove(reads, 0);
  }).pipe(Effect.scoped),
);

// The app may stay open for days, and what it knows changes meanwhile.
it.effect(
  "the check every five minutes goes by what the last round counted, not by the first",
  () =>
    Effect.gen(function* () {
      const registry = AtomRegistry.make({
        initialValues: [
          [
            KeysState.runtime(accountId).layer,
            Layer.merge(settledDevice({ ...offline, connection: "online" }), TestClock.layer()),
          ],
          [AccountState.current, signedIn, { skipInitialRun: true }],
          [
            AppLifecycle.state,
            AsyncResult.success({ foreground: true, online: true }),
            { skipInitialRun: true },
          ],
        ],
      });

      yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
      const round = KeysState.reconciled(accountId);
      registry.mount(round);
      // The round runs again once these two are known.
      yield* AtomRegistry.getResult(registry, KeysState.connected(accountId));
      yield* AtomRegistry.getResult(registry, KeysState.status(accountId), {
        suspendOnWaiting: true,
      });
      yield* AtomRegistry.getResult(registry, round, { suspendOnWaiting: true });
      let rounds = 0;

      registry.subscribe(round, (now) => {
        if (!now.waiting) rounds += 1;
      });

      /** Five minutes on this device, and how many rounds they brought. */
      const fiveMinutes = Effect.gen(function* () {
        const before = rounds;

        yield* AtomRegistry.getResult(
          registry,
          KeysState.runtime(accountId).atom(TestClock.adjust("5 minutes")),
          { suspendOnWaiting: true },
        );
        yield* AtomRegistry.getResult(registry, round, { suspendOnWaiting: true });

        return rounds > before;
      });

      registry.mount(KeysState.watched(accountId));
      const atFirst = yield* fiveMinutes;
      registry.set(KeysState.onlyDevices, true);
      const onlyDevices = yield* fiveMinutes;
      registry.set(KeysState.onlyDevices, false);

      assert.deepStrictEqual(
        { atFirst, onlyDevices, secured: yield* fiveMinutes },
        { atFirst: false, onlyDevices: true, secured: false },
      );
    }).pipe(Effect.scoped),
);

// A public computer has no seal of its own, so a renewal elsewhere leaves it behind until the student
// unlocks. Each look asked for the card's seal again, and the account has 20 such requests a day. A
// device without the key asks for none before the server lists its card.
it.effect.each([
  { holds: "an older key", listed: true, stands: "behind", atFirst: 1, atAPress: true },
  { holds: "no key", listed: false, stands: "current", atFirst: 0, atAPress: false },
])("a device with $holds asks for its card's seal by no look of its own", (row) =>
  Effect.gen(function* () {
    const code = (yield* RecoveryCode.generate).bytes;
    const old = yield* AccountKey.generate(accountId, 0);
    const first = yield* AccountKey.record(old, "first");
    const next = yield* AccountKey.generate(accountId, 1);
    const renewed = yield* AccountKey.record(next, { keys: old, record: first });
    const records = [first, renewed];

    const { statement } = yield* Wrapper.create(
      { id: "card", kind: "code", place: "card", credentialId: "" },
      code,
      old,
    );

    const createdAt = DateTime.makeUnsafe("2026-12-25T08:00:00Z");
    let asked = 0;

    const server = Layer.mock(KeyServer.Service)({
      state: Effect.succeed(
        Keys.State.make({
          records,
          wrappers: row.listed
            ? [Keys.Listed.make({ statement, createdAt, own: false, confirmed: true })]
            : [],
          untilRenewal: [],
          droppedLink: false,
          renewal: false,
          renewalWaitsUntil: null,
          staged: [],
          newPasswordUntil: null,
          droppedCard: false,
          restoredTo: null,
        }),
      ),
      fetchSeals: () =>
        Effect.sync(() => {
          asked += 1;

          return Keys.Seals.make({ records, wrappers: [] });
        }),
    });

    // The student pressed "Ich habe ihn gesichert", and the server hasn't heard it yet.
    const kept = Layer.effectDiscard(
      Effect.gen(function* () {
        const secrets = yield* Ports.DeviceSecrets;

        if (row.listed) yield* secrets.set("root-key", Redacted.value(old.rootKey));

        yield* NotebookKeys.holdCard({ code, endsAtSaved: true, unsaved: false });
      }),
    );

    const behind = device(
      {
        held: () => Effect.succeedNone,
        renewTo: () => Effect.succeed(false),
        toResend: () => Effect.succeed([]),
      },
      { ...offline, connection: "online" },
    );

    const registry = AtomRegistry.make({
      initialValues: [
        [
          KeysState.runtime(accountId).layer,
          Layer.mergeAll(
            kept.pipe(Layer.provideMerge(behind)),
            server,
            Layer.effect(EngineScope.Service, Effect.scope),
            TestClock.layer(),
          ),
        ],
        [AccountState.current, signedIn, { skipInitialRun: true }],
        [
          AppLifecycle.state,
          AsyncResult.success({ foreground: true, online: true }),
          { skipInitialRun: true },
        ],
      ],
    });

    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
    const round = KeysState.reconciled(accountId);
    registry.mount(round);
    yield* AtomRegistry.getResult(registry, KeysState.connected(accountId));
    yield* AtomRegistry.getResult(registry, KeysState.status(accountId), {
      suspendOnWaiting: true,
    });
    yield* AtomRegistry.getResult(registry, round, { suspendOnWaiting: true });
    const stands = registry.get(KeysState.stands);
    let rounds = 0;

    registry.subscribe(round, (now) => {
      if (!now.waiting) rounds += 1;
    });

    registry.mount(KeysState.watched(accountId));
    const atFirst = asked;

    for (let minutes = 0; minutes < 60; minutes += 5) {
      yield* AtomRegistry.getResult(
        registry,
        KeysState.runtime(accountId).atom(TestClock.adjust("5 minutes")),
        { suspendOnWaiting: true },
      );
      yield* AtomRegistry.getResult(registry, round, { suspendOnWaiting: true });
    }

    const inTheHour = asked - atFirst;
    registry.set(KeysState.cardSaved(accountId), RecoveryCode.text(code));
    yield* Effect.exit(
      AtomRegistry.getResult(registry, KeysState.cardSaved(accountId), { suspendOnWaiting: true }),
    );

    assert.deepStrictEqual(
      {
        stands,
        looks: rounds >= 12,
        atFirst,
        inTheHour,
        atAPress: asked > atFirst + inTheHour,
      },
      {
        stands: row.stands,
        looks: true,
        atFirst: row.atFirst,
        inTheHour: 0,
        atAPress: row.atAPress,
      },
    );
  }).pipe(Effect.scoped, Effect.provide(TestCrypto.layer("KeysState.test"))),
);
