import { useEffect } from "react";

import type { DropProps } from "./Drop.tsx";
import { useReducedMotion } from "./useReducedMotion.ts";
import { useStableCallback } from "./useStableCallback.ts";

/** Milliseconds a thing takes to get out of sight, by the way it goes. */
export const falling = { aside: 480, off: 420, right: 480, below: 480, away: 140 } as const;

/** Says when a `Drop` is gone, and whether it is seen falling, which it isn't with reduced motion. */
export function useDrop({
  falls,
  onGone = () => undefined,
  way = "aside",
  delay = 0,
}: Pick<DropProps, "falls" | "onGone" | "way" | "delay">) {
  const still = useReducedMotion();
  const gone = useStableCallback(onGone);

  useEffect(() => {
    if (!falls) return;

    const timer = setTimeout(gone, still ? 0 : delay + falling[way]);

    return () => clearTimeout(timer);
  }, [falls, still, gone, way, delay]);

  return falls && !still;
}
