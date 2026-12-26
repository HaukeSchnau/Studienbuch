import { useEffect } from "react";

import type { DropProps } from "./Drop.tsx";
import { useReducedMotion } from "./useReducedMotion.ts";
import { useStableCallback } from "./useStableCallback.ts";

/** Milliseconds a thing takes to fall out of sight. */
export const falling = 480;

/** Says when a `Drop` is gone, and whether it is seen falling, which it isn't with reduced motion. */
export function useDrop({ falls, onGone }: Pick<DropProps, "falls" | "onGone">) {
  const still = useReducedMotion();
  const gone = useStableCallback(onGone);

  useEffect(() => {
    if (!falls) return;

    const timer = setTimeout(gone, still ? 0 : falling);

    return () => clearTimeout(timer);
  }, [falls, still, gone]);

  return falls && !still;
}
