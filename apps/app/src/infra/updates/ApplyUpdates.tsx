import { useAtomMount } from "@effect/atom-react";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Atom from "effect/reactivity/Atom";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as Updates from "expo-updates";
import { usePathname } from "expo-router";
import { AppState, type AppStateStatus } from "react-native";

import { Cover } from "../device/Cover.ts";

// Over-the-air updates (ADR 0041) without waiting for cold starts, which students rarely make:
// expo-updates checks only at launch, so a return to the app checks too, and a downloaded update
// runs when the student leaves the app while it rests (`ApplyUpdates`), not at the next launch.
// Checking reads nothing of the account, so it runs from the start, also while the app lock asks.

/** How long after the last check a return to the app asks for a newer update. */
const checkEvery = Duration.minutes(30);

const moves = Stream.callback<AppStateStatus>((queue) =>
  Effect.gen(function* () {
    const subscription = AppState.addEventListener("change", (state) =>
      Queue.offerUnsafe(queue, state),
    );

    yield* Effect.addFinalizer(() => Effect.sync(() => subscription.remove()));
  }),
).pipe(Stream.changes);

// The launch's own check counts as the first. A failed check, such as offline, waits for the next.
const checks = Atom.make(
  Effect.gen(function* () {
    const checkedAt = yield* Ref.make(yield* Clock.currentTimeMillis);

    yield* Stream.runForEach(
      Stream.filter(moves, (state) => state === "active"),
      Effect.fnUntraced(function* () {
        const now = yield* Clock.currentTimeMillis;

        if (now - (yield* Ref.get(checkedAt)) < Duration.toMillis(checkEvery)) return;

        yield* Ref.set(checkedAt, now);
        yield* Effect.ignore(Effect.tryPromise(() => Updates.fetchUpdateAsync()));
      }),
    );
  }),
);

// expo-updates queues a reload behind a running check or download, which would then reload in the
// student's hands. With the app lock on, Android's restart tells the locked new run it is on
// screen while it is away, the system refuses the prompt it opens, and the lock screen would wait
// for good. Either way the update waits for the next launch.
const ready = () => {
  const { isUpdatePending, isChecking, isDownloading } = Updates.latestContext;

  return isUpdatePending && !isChecking && !isDownloading && !Cover.isProtecting();
};

// It stops the moment the Übersicht goes, not after the registry's idle time.
const reloads = Atom.make(
  Stream.runForEach(
    Stream.filter(moves, (state) => state === "background" && ready()),
    () => Effect.ignore(Effect.tryPromise(() => Updates.reloadAsync())),
  ),
).pipe(Atom.setIdleTTL(0));

const idle = Atom.make(Effect.void);

/** Checks for an update on returns to the app. The root layout renders it. */
export function CheckForUpdates() {
  useAtomMount(Updates.isEnabled ? checks : idle);

  return null;
}

/**
 * Runs a downloaded update when the app goes to the background from the Übersicht, the screen a
 * launch shows too (ADR 0044). The tabs render it, so it runs signed in, onboarded and unlocked only.
 */
export function ApplyUpdates() {
  const home = usePathname() === "/";

  useAtomMount(Updates.isEnabled && home ? reloads : idle);

  return null;
}
