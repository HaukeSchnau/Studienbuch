/// <reference lib="dom" />
import { useReducedMotion } from "@stu/ui/useReducedMotion";
import { type ComponentRef, useContext, useEffect, useRef } from "react";
import type { View } from "react-native";

import { Scroll } from "./scroll-around.ts";
import { toShow } from "./showing.ts";

/** useShown.ts in the browser, which measures at once. */
export function useShown(arrives: boolean, after: number) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const scroll = useContext(Scroll);
  const still = useReducedMotion();

  useEffect(() => {
    if (!arrives) return;

    const timer = setTimeout(() => {
      const element: unknown = ref.current;
      const view: unknown = scroll.current?.getScrollableNode();

      if (!(element instanceof HTMLElement) || !(view instanceof HTMLElement)) return;

      const by = toShow(element.getBoundingClientRect(), view.getBoundingClientRect());

      view.scrollBy({ top: by, behavior: still ? "auto" : "smooth" });
    }, after);

    return () => clearTimeout(timer);
  }, [arrives, after, scroll, still]);

  return ref;
}
