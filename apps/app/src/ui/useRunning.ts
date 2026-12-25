import { RegistryContext } from "@effect/atom-react";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import { use } from "react";

/**
 * Whether `action` runs now, read from the registry when called. A second press can come before the
 * screen drew the first run, and would interrupt it, or save twice where it runs on
 * (`AccountEngine.inEngineScope`).
 */
export function useRunning(action: Atom.Atom<AsyncResult.AsyncResult<unknown, unknown>>) {
  const registry = use(RegistryContext);

  return () => registry.get(action).waiting;
}
