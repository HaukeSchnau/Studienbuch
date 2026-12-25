import type { ReactNode } from "react";

/** The web reads pointer events where they happen. */
export function GestureRoot({ children }: { readonly children: ReactNode }) {
  return children;
}
