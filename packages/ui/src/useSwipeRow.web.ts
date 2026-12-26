/// <reference lib="dom" />
import { type ComponentRef, useRef } from "react";
import type { View } from "react-native";

import { Springs } from "./Springs.ts";
import { passed, pull } from "./swiping.ts";
import { useDrag } from "./useDrag.web.ts";
import { useReducedMotion } from "./useReducedMotion.ts";
import type { Swipe } from "./useSwipeRow.ts";

declare module "react-native" {
  interface ViewStyle {
    touchAction?: string;
    readonly visibility?: "hidden" | "visible";
  }
}

const elementOf = (view: ComponentRef<typeof View> | null) =>
  view instanceof HTMLElement ? view : undefined;

const back = Springs.css("rowBack");

/**
 * useSwipeRow.ts on the web: the refs of the row and of the band below it, and the handlers for the
 * view around both. A browser keeps the swipe from its own edge to itself, so it takes no `edge`. It writes the transform itself, so a drag draws no row again.
 */
export function useSwipeRow({ onPass, onSwipe, disabled = false, turn = 0 }: Omit<Swipe, "edge">) {
  const row = useRef<ComponentRef<typeof View>>(null);
  const band = useRef<ComponentRef<typeof View>>(null);
  const past = useRef(false);
  const still = useReducedMotion();

  const place = (x: number, transition: string) => {
    Object.assign(elementOf(row.current)?.style ?? {}, {
      transition,
      transform: x === 0 ? "" : `translateX(${String(x)}px) rotate(${String(x * turn)}deg)`,
    });
  };

  const { handlers } = useDrag({
    axis: "x",
    onTake: (dx) => {
      past.current = false;

      const element = disabled || dx < 0 ? undefined : elementOf(row.current);

      if (element !== undefined)
        elementOf(band.current)?.style.setProperty("visibility", "visible");

      return element;
    },
    onMove: (dx) => {
      place(pull(dx), "none");

      const now = passed(dx);

      if (now === past.current) return;

      past.current = now;
      onPass(now);
    },
    onRelease: ({ by: dx, cancelled }) => {
      const element = elementOf(row.current);

      place(
        0,
        still ? "none" : `transform ${back.transitionDuration} ${back.transitionTimingFunction}`,
      );

      const hide = () => elementOf(band.current)?.style.setProperty("visibility", "hidden");

      // A row that is back already moves no more, so no transition ends.
      if (still || pull(dx) === 0) hide();
      else element?.addEventListener("transitionend", hide, { once: true });

      if (!cancelled && past.current) onSwipe();
    },
  });

  return { row, band, handlers };
}
