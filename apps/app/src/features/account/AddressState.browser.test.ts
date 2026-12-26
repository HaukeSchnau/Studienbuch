import { assert, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { AuthApi } from "../../infra/auth/AuthApi.ts";
import { PendingStepTesting } from "../../infra/auth/PendingStepTesting.ts";
import { SessionStore } from "../../infra/auth/SessionStore.ts";
import { AppLifecycle } from "../../infra/lifecycle/AppLifecycle.ts";
import { AccountState } from "./AccountState.ts";
import { Address } from "./Address.ts";
import { AddressState } from "./AddressState.ts";

const signed: Option.Option<SessionStore.Signed> = Option.some({
  accountId: "noa",
  token: Option.some(Redacted.make("token-noa")),
  demo: false,
  publicComputer: false,
  schoolEnded: false,
});

// Profil froze: each answer that came in the same tick started the read over, before anything
// listened to it.
it.effect("a read whose answer is there at once doesn't start itself over", () =>
  Effect.gen(function* () {
    let asked = 0;

    const device = Address.layer.pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          PendingStepTesting.layer,
          Layer.mock(SessionStore.Service)({
            attempt: yield* SubscriptionRef.make({ running: false, generation: 0 }),
            current: Effect.succeed(signed),
            changes: Stream.concat(Stream.make(signed), Stream.never),
          }),
          Layer.mock(AuthApi.Service)({
            address: () =>
              Effect.suspend(() => {
                asked += 1;

                // A loop would never give the test its turn again.
                return asked > 9 ? Effect.never : Effect.succeedSome("noa@example.org");
              }),
          }),
        ),
      ),
    );

    const registry = AtomRegistry.make({
      initialValues: [
        [AccountState.runtime.layer, device],
        [
          AppLifecycle.state,
          AsyncResult.success({ foreground: true, online: true }),
          { skipInitialRun: true },
        ],
      ],
    });

    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));

    const knows = AccountState.runtime.atom(
      Effect.flatMap(Address.Service, ({ standing }) =>
        SubscriptionRef.changes(standing).pipe(
          Stream.filter(({ known }) => known._tag === "Confirmed"),
          Stream.runHead,
        ),
      ),
    );

    // The first look at Profil, which the student then leaves.
    const leave = registry.mount(AddressState.reading);
    yield* AtomRegistry.getResult(registry, knows);
    yield* AtomRegistry.getResult(registry, AddressState.reading, { suspendOnWaiting: true });
    leave();
    yield* Effect.promise(() =>
      vi.waitFor(() => assert.isFalse(registry.getNodes().has(AddressState.reading))),
    );

    asked = 0;
    registry.mount(AddressState.reading);
    yield* AtomRegistry.getResult(registry, AddressState.reading, { suspendOnWaiting: true });

    assert.strictEqual(asked, 1);
  }).pipe(Effect.scoped),
);
