import { RegistryContext } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { use } from "react";

/**
 * Clears what `action` was refused for, as it may no longer hold once the student changed something. A
 * run of it stays: without it `useRunning` would let a second press save again.
 */
export function useClearRefusal<Arg>(
  action: Atom.Writable<AsyncResult.AsyncResult<unknown, unknown>, Arg | Atom.Reset>,
) {
  const registry = use(RegistryContext);

  return () => {
    const last = registry.get(action);

    if (AsyncResult.isFailure(last) && !last.waiting) registry.set(action, Atom.Reset);
  };
}
