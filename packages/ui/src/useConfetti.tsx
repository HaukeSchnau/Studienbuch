import { type ComponentRef, type RefObject, useRef, useState } from "react";
import type { View } from "react-native";

import { bits } from "./confetti.ts";
import { type Burst, Confetti } from "./Confetti.tsx";
import { useReducedMotion } from "./useReducedMotion.ts";

export interface Throw {
  readonly colors: ReadonlyArray<string>;
  /** Bits of paper, 24 for one homework. */
  readonly count?: number;
  readonly power?: number;
}

/**
 * Confetti for a moment that earns it: `burst(view, { colors })` throws it from the middle of a view,
 * or without one from the middle of the layer.
 * Draw `layer` last in the screen, above everything it flies over. With reduced motion there is none.
 */
export function useConfetti() {
  const still = useReducedMotion();
  const [bursts, setBursts] = useState<ReadonlyArray<Burst>>([]);
  const next = useRef(0);
  const air = useRef<ComponentRef<typeof View>>(null);

  return {
    burst: (
      from: RefObject<ComponentRef<typeof View> | null> | undefined,
      { colors, count = 24, power = 0.8 }: Throw,
    ) => {
      const over = air.current;

      if (still || over === null) return;

      // Both now, as the layer moves with what is scrolled.
      over.measureInWindow((left, top) => {
        (from?.current ?? over).measureInWindow((x, y, width, height) => {
          const id = next.current++;

          setBursts((flying) => [
            ...flying,
            {
              id,
              x: x - left + width / 2,
              y: y - top + height / 2,
              bits: bits(colors, count, power),
            },
          ]);
        });
      });
    },
    layer: (
      <Confetti
        air={air}
        bursts={bursts}
        onLanded={(id) => setBursts((flying) => flying.filter((each) => each.id !== id))}
      />
    ),
  };
}
