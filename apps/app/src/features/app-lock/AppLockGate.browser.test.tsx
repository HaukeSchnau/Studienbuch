import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import { Ports } from "@stu/sync/client";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Stream from "effect/Stream";
import { router, Stack } from "expo-router";
import { Text, View } from "react-native";
import { vi } from "vite-plus/test";

import { DeviceOwner } from "../../infra/device-owner/DeviceOwner.ts";
import { AccountEngineTesting } from "../../infra/runtime/AccountEngineTesting.ts";
import { reduceMotion } from "../../infra/testing/reduce-motion.ts";
import { render } from "../../infra/testing/render.tsx";
import { AppLockGate } from "./AppLockGate.tsx";
import { AppLockState } from "./AppLockState.ts";

// `AppLockGate` promises that unlocking after a long absence starts on the first screen, and it
// keeps that promise only by unmounting the routes: Expo Router then seeds the root navigator
// afresh. This pins that behaviour of the router, so an upgrade that keeps the old state fails here.

const open = Atom.make(true);

const Gate = () =>
  useAtomValue(open) ? <Stack screenOptions={{ headerShown: false }} /> : <Text>Gesperrt</Text>;

it("a route tree unmounted while locked comes back on its first screen", async () => {
  const registry = AtomRegistry.make();

  await using view = await render(<Text>Übersicht</Text>, {
    routes: {
      _layout: () => (
        <RegistryContext.Provider value={registry}>
          <Gate />
        </RegistryContext.Provider>
      ),
      "hausaufgaben/[id]": () => <Text>Hausaufgabe</Text>,
    },
  });

  await expect.element(view.getByText("Übersicht")).toBeVisible();
  router.push("/hausaufgaben/1");
  await expect.element(view.getByText("Hausaufgabe")).toBeVisible();

  registry.set(open, false);
  await expect.element(view.getByText("Gesperrt")).toBeVisible();

  registry.set(open, true);
  await expect.element(view.getByText("Übersicht")).toBeVisible();
  await expect.element(view.getByText("Hausaufgabe")).not.toBeInTheDocument();
});

const title = "Studienbuch ist gesperrt";

/** The phone's own check of its owner and its lifecycle, both in the test's hands. */
const phone = Effect.gen(function* () {
  // One per prompt of the system, answered by the test.
  const prompts = yield* Queue.unbounded<Deferred.Deferred<void, DeviceOwner.Refused>>();
  const moves = yield* Queue.unbounded<Ports.LifecycleState>();

  const layer = Layer.merge(
    Layer.succeed(DeviceOwner.Service)({
      method: Effect.succeed("biometrics"),
      confirm: () =>
        Effect.gen(function* () {
          const answer = yield* Deferred.make<void, DeviceOwner.Refused>();
          yield* Queue.offer(prompts, answer);

          return yield* Deferred.await(answer);
        }),
    }),
    Layer.succeed(Ports.Lifecycle)({ changes: Stream.fromQueue(moves) }),
  );

  return {
    layer,
    prompts,
    move: (foreground: boolean) => Queue.offer(moves, { foreground, online: true }),
  };
});

/** Moves the app on or off the screen, and waits until its lock knows. */
const inFront =
  (registry: AtomRegistry.AtomRegistry, move: Effect.Success<typeof phone>["move"]) =>
  (is: boolean) =>
    Effect.andThen(
      move(is),
      Effect.promise(() => expect.poll(() => registry.get(AppLockState.foreground)).toBe(is)),
    );

/** A phone whose app lock is on, with `AppLockGate` around a route that notes each time it draws. */
const locked = Effect.fn("Test.locked")(function* (accountId: string) {
  const { layer, prompts, move } = yield* phone;

  const { registry, result } = yield* AccountEngineTesting.offline(
    accountId,
    [],
    [[AppLockState.device.layer, layer]],
  );

  registry.mount(AppLockState.on(accountId));
  // Once the stored setting was read, which would replace it.
  yield* result(AppLockState.on(accountId));
  registry.set(AppLockState.on(accountId), true);

  yield* move(true);

  // Whether the lock screen stood over the route, each time the route reached the page.
  const drawn: Array<boolean> = [];

  const Route = () => (
    <View ref={() => void drawn.push(document.body.textContent.includes(title))}>
      <Text>Moin, Lena!</Text>
    </View>
  );

  const view = yield* Effect.acquireDisposable(
    Effect.promise(() =>
      render(
        <RegistryContext.Provider value={registry}>
          <View style={{ height: 640 }}>
            <AppLockGate>
              <Route />
            </AppLockGate>
          </View>
        </RegistryContext.Provider>,
      ),
    ),
  );

  return {
    registry,
    drawn,
    move,
    prompt: Queue.take(prompts),
    prompts: Queue.size(prompts),
    lock: view.getByText(title),
    app: view.getByText("Moin, Lena!"),
    shows: (text: string) =>
      Effect.promise(() => expect.element(view.getByText(text)).toBeVisible()),
    press: (name: string) => Effect.promise(() => view.getByRole("button", { name }).click()),
  };
});

const failed = DeviceOwner.Refused.make({ reason: "failed", detail: "" });

it.effect("no route is mounted before the owner confirmed, and then under the notebook", () =>
  Effect.gen(function* () {
    const { drawn, prompt, lock, app, shows, press } = yield* locked("gate-lena");

    const first = yield* prompt;
    yield* shows(title);
    expect(drawn).toEqual([]);

    // The words are the drawing's, in place of the line under the title.
    yield* Deferred.fail(first, failed);
    yield* shows("Entsperren hat nicht geklappt. Versuch es noch mal.");
    yield* press("Entsperren");
    const second = yield* prompt;
    expect(drawn).toEqual([]);

    yield* Deferred.succeed(second, undefined);
    yield* Effect.promise(() => expect.element(app).toBeInTheDocument());
    // The route first drew while the notebook still stood, so nothing lies open between the two.
    expect(drawn[0]).toBe(true);

    yield* Effect.promise(async () => {
      await expect.element(lock).not.toBeInTheDocument();
      await expect.element(app).toBeVisible();
    });
  }).pipe(Effect.scoped),
);

// On iOS the system's sheet takes the app off screen, and the answer can come before the app is back.
it.effect("the lock waits for the app to come back, and a long way there locks again", () =>
  Effect.gen(function* () {
    const { registry, drawn, move, prompt, prompts, lock, app, shows, press } =
      yield* locked("gate-away");

    const clock = vi.spyOn(Date, "now").mockReturnValue(0);
    yield* Effect.addFinalizer(() => Effect.sync(() => clock.mockRestore()));

    const foreground = inFront(registry, move);

    // A try that fails there shakes the lock only once someone sees it.
    const first = yield* prompt;
    yield* foreground(false);
    yield* Deferred.fail(first, failed);
    yield* shows("Entsperren hat nicht geklappt. Versuch es noch mal.");
    expect(registry.get(AppLockState.failures)).toBe(0);
    yield* foreground(true);
    expect(registry.get(AppLockState.failures)).toBe(1);

    yield* press("Entsperren");
    const second = yield* prompt;
    yield* foreground(false);
    yield* Deferred.succeed(second, undefined);
    yield* Effect.promise(() => expect.element(app).toBeInTheDocument());

    expect({
      view: registry.get(AppLockState.view),
      opens: registry.get(AppLockState.opens),
      covered: lock.elements().length,
    }).toEqual({ view: "opening", opens: false, covered: 1 });

    clock.mockReturnValue(120_000);
    yield* move(true);
    yield* Effect.promise(() => expect.element(app).not.toBeInTheDocument());
    yield* shows(title);
    const before = drawn.length;
    const again = yield* prompt;
    expect({ prompts: yield* prompts, drawn: drawn.length }).toEqual({ prompts: 0, drawn: before });

    yield* Deferred.succeed(again, undefined);
    yield* Effect.promise(() => expect.element(lock).not.toBeInTheDocument());
    yield* Effect.promise(() => expect.element(app).toBeVisible());
  }).pipe(Effect.scoped),
);

// Two tries in a row lost the second shake: nobody held the count while the sheet hid the app.
it.effect("each failed try behind the system's sheet counts once the app is back", () =>
  Effect.gen(function* () {
    const { layer, prompts, move } = yield* phone;
    // Without an idle time, so what nobody holds is gone at once rather than after a while.
    const registry = AtomRegistry.make({ initialValues: [[AppLockState.device.layer, layer]] });
    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
    registry.mount(AppLockState.failures);
    registry.mount(AppLockState.unlock);

    const foreground = inFront(registry, move);

    const counts: Array<number> = [];

    for (const _ of [1, 2]) {
      registry.set(AppLockState.unlock, undefined);
      const answer = yield* Queue.take(prompts);
      yield* foreground(false);
      yield* Deferred.fail(answer, failed);

      yield* Effect.promise(() =>
        expect.poll(() => registry.get(AppLockState.unlock).waiting).toBe(false),
      );

      counts.push(registry.get(AppLockState.failures));
      yield* foreground(true);
      counts.push(registry.get(AppLockState.failures));
    }

    expect(counts).toEqual([0, 1, 1, 2]);
  }).pipe(Effect.scoped),
);

it.effect("with reduced motion the notebook is gone at once", () =>
  Effect.gen(function* () {
    yield* Effect.acquireDisposable(Effect.promise(() => reduceMotion()));
    const { registry, prompt, lock } = yield* locked("gate-still");

    yield* Deferred.succeed(yield* prompt, undefined);
    yield* Effect.promise(() => expect.poll(() => registry.get(AppLockState.view)).toBe("open"));
    yield* Effect.promise(() => expect.element(lock).not.toBeInTheDocument());
  }).pipe(Effect.scoped),
);
