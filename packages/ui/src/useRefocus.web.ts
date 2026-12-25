/// <reference lib="dom" />
import { useRef, type ComponentRef } from "react";
import type { View } from "react-native";

/**
 * useRefocus.ts on the web: the control's element takes the keyboard focus on `refocus`, so focus
 * doesn't fall back to the page when the part it opened unmounts. The page scrolls there only for a
 * keyboard, because after a finger or the mouse nobody sees the focus.
 */
export function useRefocus() {
  const ref = useRef<ComponentRef<typeof View>>(null);

  return {
    ref,
    refocus: () => {
      const element: unknown = ref.current;

      if (!(element instanceof HTMLElement)) return;

      const seen = document.activeElement?.matches(":focus-visible") === true;

      element.focus({ preventScroll: !seen });
    },
  };
}
