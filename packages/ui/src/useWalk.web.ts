/// <reference lib="dom" />
import { type ComponentRef, useLayoutEffect, useRef, useState } from "react";
import type { View } from "react-native";

import { elementOf } from "./element-of.web.ts";
import { Springs } from "./Springs.ts";
import { useReducedMotion } from "./useReducedMotion.ts";
import { stride } from "./way.ts";

/** The walk has settled by then, in ms. */
const settled = 1400;

/** useWalk.ts on the web: it writes the walker's place itself, so a step draws nothing again. */
export function useWalk(from: number, to: number) {
  const feet = useRef<ComponentRef<typeof View>>(null);
  const body = useRef<ComponentRef<typeof View>>(null);
  const gone = useRef<ComponentRef<typeof View>>(null);
  const still = useReducedMotion();
  // Where it stands while React draws, before the first step.
  const [start] = useState(from);
  const at = useRef(from);

  // Before the paint, because React has just drawn it back at the start.
  useLayoutEffect(() => {
    const begin = at.current;
    let frame: number | undefined;
    let began: number | undefined;

    const paint = (share: number) => {
      const { x, ground, hop, lean } = stride(begin, to, share);
      const stands = elementOf(feet.current);
      const person = elementOf(body.current);
      const behind = elementOf(gone.current);

      at.current = x;

      if (stands !== undefined) {
        stands.style.left = `${String(x * 100)}%`;
        stands.style.top = `${String(ground * 100)}%`;
      }

      if (person !== undefined) {
        person.style.transform = `translateY(${String(-hop)}px) rotate(${String(lean)}deg)`;
      }

      if (behind !== undefined) behind.style.width = `${String(Math.max(0, x) * 100)}%`;
    };

    if (still || begin === to) {
      paint(1);

      return;
    }

    const step = (now: number) => {
      began ??= now;
      const passed = now - began;

      paint(passed > settled ? 1 : Springs.position(Springs.slow.walk, passed / 1000));

      if (passed <= settled) frame = requestAnimationFrame(step);
    };

    paint(0);
    frame = requestAnimationFrame(step);

    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [to, still]);

  return { feet, body, gone, start };
}
