import { assert, it } from "@effect/vitest";
import { Keys } from "@stu/api/Keys";
import { AccountKey } from "@stu/e2ee";
import { TestCrypto } from "@stu/e2ee/testing";
import { Ports } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";

import { SessionStore } from "../../infra/auth/SessionStore.ts";
import { Device } from "../../infra/device/Device.ts";
import { DeviceSessions } from "../../infra/keychain/DeviceSessions.ts";
import { Keychain } from "../../infra/keychain/Keychain.ts";
import { MemoryKeychain } from "../../infra/keychain/MemoryKeychain.ts";
import { AccountState } from "../account/AccountState.ts";
import { KeyServer } from "./KeyServer.ts";
import { KeysState } from "./KeysState.ts";
import { NotebookKeys } from "./NotebookKeys.ts";
import { Offered } from "./Offered.ts";

const accountId = "lena";

/** A device without the key of an account whose notebook no passkey and no card opens. */
const locked = Layer.mergeAll(
  Layer.mock(NotebookKeys.Keyring)({}),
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
        droppedCard: false,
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
        token: Effect.succeedNone,
        changes: Stream.empty,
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

/** What a sign-in with a passkey leaves for the step, with the PRF output where the passkey has one. */
const passkey =
  (prf: Option.Option<Redacted.Redacted<Uint8Array>>) => (registry: AtomRegistry.AtomRegistry) =>
    registry.set(Offered.prf, Option.some({ accountId, credentialId: "cred", prf }));

const card = (registry: AtomRegistry.AtomRegistry) =>
  registry.set(
    Offered.card,
    Option.some({
      accountId,
      code: Redacted.make(new Uint8Array(16).fill(7)),
      endsAtSaved: false,
      unsaved: false,
    }),
  );

// "Notizbuch entsperren" opens after the sign-in and says why it didn't open the notebook already.
it.effect.each([
  { by: "a passkey that only signs in", offer: passkey(Option.none()), says: "passkey-no-match" },
  {
    by: "a passkey whose link is gone",
    offer: passkey(Option.some(Redacted.make(new Uint8Array(32).fill(7)))),
    says: "passkey-no-match",
  },
  { by: "a Notfallkarte that opens nothing", offer: card, says: "no-match" },
] as const)("the reason stays after a sign-in with $by", ({ offer, says }) =>
  Effect.gen(function* () {
    const registry = AtomRegistry.make({
      initialValues: [
        [KeysState.runtime(accountId).layer, locked],
        [
          AccountState.current,
          AsyncResult.success(
            Option.some({ accountId, token: Option.none(), demo: false, publicComputer: false }),
          ),
          { skipInitialRun: true },
        ],
      ],
    });

    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));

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

    const status = yield* AtomRegistry.getResult(registry, KeysState.status(accountId), {
      suspendOnWaiting: true,
    });

    assert.deepStrictEqual(
      { status: status._tag, says: registry.get(KeysState.signInProblem) },
      { status: "Locked", says: Option.some(says) },
    );
  }).pipe(Effect.scoped),
);
