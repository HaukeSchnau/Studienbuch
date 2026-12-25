/// <reference lib="dom" />
import { type ComponentRef, useEffect, useRef } from "react";
import type { View } from "react-native";

import { elementOf } from "./element-of.web.ts";
import { Springs } from "./Springs.ts";
import { pulled, push, thrown } from "./swinging.ts";
import { useDrag } from "./useDrag.web.ts";
import { useReducedMotion } from "./useReducedMotion.ts";
import { useStableCallback } from "./useStableCallback.ts";

/** Slower and closer to the middle than this it hangs still, in degrees. */
const rest = 0.05;

/** useSwing.ts on the web. Each frame steps the same spring on from where the last one left it. */
export function useSwing(onPass: (() => void) | undefined) {
  const hanging = useRef<ComponentRef<typeof View>>(null);
  const still = useReducedMotion();
  const angle = useRef(0);
  const speed = useRef(0);
  const from = useRef(0);
  const frame = useRef<number>(undefined);

  // Stable, as the steps of a swing go on while the screen draws again.
  const paint = useStableCallback((next: number) => {
    const element = elementOf(hanging.current);

    angle.current = next;

    if (element !== undefined) element.style.transform = `rotate(${next.toFixed(2)}deg)`;
  });

  const stop = useStableCallback(() => {
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);

    frame.current = undefined;
  });

  const swing = useStableCallback((start: number) => {
    stop();
    speed.current = start;
    let last: number | undefined;

    const step = (now: number) => {
      const { stiffness, damping } = Springs.slow.swing;
      const passed = Math.min(0.032, (now - (last ?? now)) / 1000);

      last = now;
      speed.current += (-stiffness * angle.current - damping * speed.current) * passed;
      paint(angle.current + speed.current * passed);

      const resting = Math.abs(speed.current) < rest && Math.abs(angle.current) < rest;

      frame.current = resting && passed > 0 ? undefined : requestAnimationFrame(step);
    };

    frame.current = requestAnimationFrame(step);
  });

  useEffect(() => {
    if (still) paint(0);
    else swing(push);

    return stop;
  }, [still, paint, stop, swing]);

  const { handlers } = useDrag({
    axis: "x",
    onTake: () => {
      if (still) return;

      stop();
      from.current = angle.current;

      return elementOf(hanging.current);
    },
    onMove: (by) => {
      const next = pulled(from.current, by);

      if (next * angle.current < 0) onPass?.();

      paint(next);
    },
    onRelease: (end) => swing(thrown(end.speed)),
  });

  return { hanging, handlers };
}
