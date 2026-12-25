import { Ports } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Stream from "effect/Stream";
import { AppState } from "react-native";

import { onlineNow, onOnlineChange } from "./network.ts";
import { Logging } from "../telemetry/Logging.ts";

// React Native's AppState follows the app on iOS and Android and the tab's visibility in
// react-native-web. The network comes from expo-network on phones and from the browser's own
// events on the web (network.ts).

export * as AppLifecycle from "./AppLifecycle.ts";

const foreground = (state: string | null | undefined) => state === "active";

const same = (a: Ports.LifecycleState, b: Ports.LifecycleState) =>
  a.foreground === b.foreground && a.online === b.online;

const changes = Stream.callback<Ports.LifecycleState>((queue) =>
  Effect.gen(function* () {
    let state: Ports.LifecycleState = {
      foreground: foreground(AppState.currentState),
      online: true,
    };

    const update = (next: Partial<Ports.LifecycleState>) => {
      state = { ...state, ...next };

      Queue.offerUnsafe(queue, state);
    };

    const app = AppState.addEventListener("change", (next) =>
      update({ foreground: foreground(next) }),
    );

    const stopNetwork = onOnlineChange((online) => update({ online }));

    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        app.remove();
        stopNetwork();
      }),
    );

    // A platform that can't say whether it is online still tells when the app leaves or comes back,
    // and the app lock, the sync and the clock follow that.
    update({
      online: yield* Effect.tryPromise(onlineNow).pipe(Effect.orElseSucceed(() => state.online)),
    });
  }),
).pipe(Stream.changesWith(same));

/** An element each time the app or its tab comes back to the front. */
export const returns = changes.pipe(
  Stream.map((state) => state.foreground),
  Stream.changes,
  Stream.drop(1),
  Stream.filter((shown) => shown),
);

/** `Ports.Lifecycle` from the app's state and the platform's network. */
export const layer = Layer.succeed(Ports.Lifecycle)({ changes });

/** The same states for screens: the latest one. */
export const state = Logging.runtime.atom(changes).pipe(Atom.keepAlive);

/** Whether the app or its tab is in front. */
export const inFront = Atom.map(state, (latest) =>
  Option.match(AsyncResult.value(latest), {
    onNone: () => true,
    onSome: (each) => each.foreground,
  }),
);
