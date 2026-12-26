import { useState } from "react";

/**
 * `value`, or from `hold` on what it was then, until `release`. A sheet that saves holds what it shows:
 * its own save changes it, and the sheet still has to slide away.
 */
export function useHeld<A>(value: A) {
  const [held, setHeld] = useState<{ readonly value: A }>();

  return {
    value: held === undefined ? value : held.value,
    hold: () => setHeld({ value }),
    release: () => setHeld(undefined),
  };
}
