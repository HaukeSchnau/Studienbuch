/// <reference lib="dom" />
import { useEffect, useRef, type ComponentRef } from "react";
import type { View } from "react-native";

import { focusInView } from "./focus-in-view.web.ts";

/** useFocusReturns.ts on the web, where a dialog gives the focus back only to a control still there. */
export function useFocusReturns(returns: boolean, after: number) {
  const ref = useRef<ComponentRef<typeof View>>(null);

  useEffect(() => {
    if (!returns) return;

    const timer = setTimeout(() => {
      const element: unknown = ref.current;
      const lost = document.activeElement === null || document.activeElement === document.body;

      if (lost && element instanceof HTMLElement) focusInView(element);
    }, after);

    return () => clearTimeout(timer);
  }, [returns, after]);

  return ref;
}
