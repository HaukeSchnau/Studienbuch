/// <reference lib="dom" />
import { type ComponentRef, type RefObject, useEffect } from "react";
import type { View } from "react-native";

/**
 * The sheet's `panel` takes the focus when the element that had it goes, such as the "Schließen" shown
 * while the lesson is read. Modal only answers a focus that moves, not a lost one.
 */
export function useFocusKeptInside(panel: RefObject<ComponentRef<typeof View> | null>) {
  useEffect(() => {
    const element: unknown = panel.current;

    if (!(element instanceof HTMLElement)) return;

    const observer = new MutationObserver(() => {
      if (document.activeElement !== null && document.activeElement !== document.body) return;

      // Only now, because Modal gives the focus to the first element that takes it on opening.
      element.tabIndex = -1;
      element.focus({ preventScroll: true });
    });

    observer.observe(element, { childList: true, subtree: true });

    return () => observer.disconnect();
  }, [panel]);
}
