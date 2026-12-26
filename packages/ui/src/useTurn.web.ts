/// <reference lib="dom" />
import { type ComponentRef, useLayoutEffect, useRef } from "react";
import type { View } from "react-native";

import { elementOf } from "./element-of.web.ts";
import { Springs } from "./Springs.ts";
import { perPoint, perspective, restingAt, showsBack, towards } from "./turning.ts";
import { useDrag } from "./useDrag.web.ts";
import { useReducedMotion } from "./useReducedMotion.ts";
import { useStableCallback } from "./useStableCallback.ts";

/** The spring has settled by then, in ms. */
const settled = 1300;

/** useTurn.ts on the web: it writes both sides' styles itself, so a drag draws nothing again. */
export function useTurn(turned: boolean, onTurn: (turned: boolean) => void) {
  const card = useRef<ComponentRef<typeof View>>(null);
  const frontSide = useRef<ComponentRef<typeof View>>(null);
  const backSide = useRef<ComponentRef<typeof View>>(null);
  const still = useReducedMotion();
  const angle = useRef(turned ? 180 : 0);
  const from = useRef(0);
  const target = useRef(turned ? 180 : 0);
  const frame = useRef<number>(undefined);

  // Stable, as the steps of a turn go on while the screen draws again.
  const paint = useStableCallback((next: number) => {
    angle.current = next;

    const back = showsBack(next);

    for (const [side, over, up] of [
      [frontSide.current, 0, !back],
      [backSide.current, 180, back],
    ] as const) {
      const element = elementOf(side);

      if (element === undefined) continue;

      element.style.transform = `perspective(${String(perspective)}px) rotateY(${(next + over).toFixed(2)}deg)`;
      element.style.opacity = up ? "1" : "0";
    }
  });

  const stop = useStableCallback(() => {
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);

    frame.current = undefined;
  });

  const go = useStableCallback((to: number, speed: number) => {
    stop();
    target.current = to;

    const start = angle.current;
    const way = to - start;

    if (still || (way === 0 && speed === 0)) {
      paint(to);

      return;
    }

    let began: number | undefined;
    // Let go right on its side, it still swings on: a way of a degree carries the speed.
    const length = Math.abs(way) < 1 ? 1 : way;

    const step = (now: number) => {
      began ??= now;
      const passed = now - began;
      const share = Springs.position(Springs.slow.turn, passed / 1000, speed / length);

      paint(passed > settled ? to : to - length * (1 - share));
      frame.current = passed > settled ? undefined : requestAnimationFrame(step);
    };

    frame.current = requestAnimationFrame(step);
  });

  // React has just drawn both sides without their angle.
  useLayoutEffect(() => {
    paint(angle.current);

    return stop;
  }, [paint, stop]);

  useLayoutEffect(() => {
    if (showsBack(target.current) !== turned) go(towards(target.current, turned), 0);
  }, [go, turned]);

  const handlers = useDrag({
    axis: "x",
    onTake: () => {
      stop();
      from.current = angle.current;

      return elementOf(card.current);
    },
    onMove: (by) => paint(from.current + by * perPoint),
    onRelease: ({ speed, cancelled }) => {
      const before = showsBack(target.current);
      const to = cancelled ? target.current : restingAt(angle.current, speed);

      go(to, cancelled ? 0 : speed * perPoint);

      if (showsBack(to) !== before) onTurn(showsBack(to));
    },
  });

  return { card, frontSide, backSide, handlers };
}
