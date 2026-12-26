/// <reference lib="dom" />
import { useSyncExternalStore } from "react";

const subscribe = (onChange: () => void) => {
  window.addEventListener("resize", onChange);

  return () => window.removeEventListener("resize", onChange);
};

/**
 * useWindowHeight.ts on the web, where React Native takes an open keyboard off the window's height.
 * The page's own height keeps it, also while the browser pushes the page up to show a field.
 */
export function useWindowHeight() {
  return useSyncExternalStore(
    subscribe,
    () => window.innerHeight,
    () => 0,
  );
}
