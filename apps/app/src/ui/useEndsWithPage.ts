import { RegistryContext } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import { use, useEffect } from "react";

/**
 * Ends the step `action` runs once the component that started it is gone. By itself it would run on:
 * whoever waits for its result (`useAtom` with "promiseExit") keeps the atom alive until it has one.
 */
export function useEndsWithPage<Arg, A, E>(action: Atom.AtomResultFn<Arg, A, E>) {
  const registry = use(RegistryContext);

  useEffect(
    () => () => {
      if (registry.get(action).waiting) registry.set(action, Atom.Interrupt);
    },
    [registry, action],
  );
}
