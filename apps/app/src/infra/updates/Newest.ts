import * as Effect from "effect/Effect";
import * as Updates from "expo-updates";
import { AppState } from "react-native";

// The newest over-the-air update for this build, on demand: the server deploys before its update
// (ADR 0041), so a phone the server just turned away may find the fix one fetch away.

export * as Newest from "./Newest.ts";

/**
 * Restarts into the newest update the server has for this build: one downloaded already, or one
 * fetched now. False when there is none, in a build without updates, or offline. An update that
 * arrives after the app left the screen waits for `ApplyUpdates`, which knows when a restart in
 * the background is safe, or for the next launch (ADR 0044).
 */
export const run = Effect.gen(function* () {
  if (!Updates.isEnabled) return false;

  if (!Updates.latestContext.isUpdatePending) {
    const fetched = yield* Effect.tryPromise(() => Updates.fetchUpdateAsync());

    if (!fetched.isNew && !fetched.isRollBackToEmbedded) return false;
  }

  if (AppState.currentState !== "active") return true;

  yield* Effect.tryPromise(() => Updates.reloadAsync());

  return true;
}).pipe(Effect.orElseSucceed(() => false));
