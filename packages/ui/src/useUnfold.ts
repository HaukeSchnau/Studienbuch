import { useEffect, useState } from "react";

import { Springs } from "./Springs.ts";
import { useReducedMotion } from "./useReducedMotion.ts";

/**
 * Whether an `Unfold`'s content is there, which it is until it has folded in, and whether it grows as
 * it comes. What was open from the start just stands there.
 */
export function useUnfold(open: boolean) {
  const still = useReducedMotion();
  const [there, setThere] = useState(open);
  const [arrives, setArrives] = useState(false);

  if (open && !there) {
    setThere(true);
    setArrives(true);
  }

  useEffect(() => {
    if (open) return;

    const timer = setTimeout(() => setThere(false), still ? 0 : Springs.takes("rowClose"));

    return () => clearTimeout(timer);
  }, [open, still]);

  return { there, arrives };
}
