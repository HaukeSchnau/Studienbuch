/// <reference lib="dom" />
import { useEffect, useRef, type ComponentRef } from "react";
import type { View } from "react-native";

import { focusInView } from "./focus-in-view.web.ts";

/**
 * useFocusOnMount.ts on the web: the view's element takes the keyboard focus, so a screen reader
 * reads it and Tab continues from there. On a page that just loaded, nobody pressed anything yet: a
 * screen reader starts at the top by itself, and the browser would draw its focus ring even for a
 * mouse, so the focus stays where it is. Give the view `tabIndex={-1}`.
 */
export function useFocusOnMount() {
  const ref = useRef<ComponentRef<typeof View>>(null);

  useEffect(() => {
    const element: unknown = ref.current;

    if (navigator.userActivation.hasBeenActive && element instanceof HTMLElement) {
      focusInView(element);
    }
  }, []);

  return ref;
}
