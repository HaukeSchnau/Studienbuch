import { RegistryContext } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import { use, useEffect } from "react";

// Whether a secret that opens the account stands on the screen, such as a Notfallkarte's code. The app
// switcher's picture then shows nothing, also without the app lock (`AppLockState.cover`).

export * as ShownSecret from "./ShownSecret.ts";

const count = Atom.make(0).pipe(Atom.keepAlive);

/** Whether one is on screen now. */
export const shown = Atom.map(count, (secrets) => secrets > 0);

/** Counts what the caller draws as a secret on screen for as long as it is mounted. */
export function useShownSecret() {
  const registry = use(RegistryContext);

  useEffect(() => {
    registry.update(count, (secrets) => secrets + 1);

    return () => registry.update(count, (secrets) => secrets - 1);
  }, [registry]);
}
