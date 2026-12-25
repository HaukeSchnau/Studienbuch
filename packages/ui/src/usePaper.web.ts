/// <reference lib="dom" />
import { useEffect, useRef } from "react";

import { at, lasts } from "./confetti.ts";
import type { Burst, ConfettiProps } from "./Confetti.tsx";
import { useStableCallback } from "./useStableCallback.ts";

/**
 * Paints the throws on `canvas`, one frame after another, until all landed. Their places are in
 * `air`, which the canvas follows as the page scrolls.
 */
export function usePaper({ air, bursts, onLanded }: ConfettiProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const left = useRef(new Map<number, number>());

  const paint = useStableCallback((now: number) => {
    const element = canvas.current;
    const context = element?.getContext("2d");

    if (element === null || context === null || context === undefined) return;

    const { innerWidth, innerHeight, devicePixelRatio } = window;

    element.width = innerWidth * devicePixelRatio;
    element.height = innerHeight * devicePixelRatio;
    context.scale(devicePixelRatio, devicePixelRatio);

    const over: unknown = air.current;

    if (over instanceof HTMLElement) {
      const { left: x, top: y } = over.getBoundingClientRect();

      context.translate(x, y);
    }

    for (const burst of bursts) {
      const start = left.current.get(burst.id) ?? now;

      left.current.set(burst.id, start);

      const seconds = (now - start) / 1000;

      if (seconds < lasts) draw(context, burst, seconds);
      else {
        left.current.delete(burst.id);
        onLanded(burst.id);
      }
    }
  });

  const flying = bursts.length > 0;

  useEffect(() => {
    if (!flying) return;

    const step = (now: number) => {
      paint(now);
      frame = requestAnimationFrame(step);
    };

    let frame = requestAnimationFrame(step);

    return () => cancelAnimationFrame(frame);
  }, [flying, paint]);

  return canvas;
}

const draw = (context: CanvasRenderingContext2D, { x, y, bits }: Burst, seconds: number) => {
  for (const bit of bits) {
    const place = at(bit, seconds);

    context.save();
    context.translate(x + place.x, y + place.y);
    context.rotate(place.turned);
    context.scale(1, place.flat);
    context.globalAlpha = place.opacity;
    context.fillStyle = bit.color;
    context.beginPath();
    context.roundRect(-bit.size / 2, -bit.size * 0.35, bit.size, bit.size * 0.7, 1.6);
    context.fill();
    context.restore();
  }
};
