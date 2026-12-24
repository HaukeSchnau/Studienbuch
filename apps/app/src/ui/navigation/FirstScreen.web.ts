import type { ReactNode } from "react";

// The web's tab bar builds a tab on its first visit, so no tab waits for the Übersicht. A gate here
// would blank a tab whose screen shows under a sheet opened by its address, such as an exam result.

export * as FirstScreen from "./FirstScreen.web.ts";

/** The Übersicht's signal, which the web's tabs don't need. */
export function Shown() {
  return null;
}

/** A tab's content, at once. */
export function Tab({ children }: { readonly children: ReactNode }) {
  return children;
}
