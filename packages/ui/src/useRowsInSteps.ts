import { startTransition, useEffect, useState } from "react";

/** Rows drawn at once: more than a phone shows, few enough to come with the screen. */
const step = 12;

/**
 * How many of `total` rows to draw now, for rows in a scroll view that no list windows: the first
 * ones with the screen, the rest in steps once it stands, so a long list doesn't hold the screen
 * back. It never goes back to fewer.
 */
export function useRowsInSteps(total: number) {
  const [drawn, setDrawn] = useState(step);

  useEffect(() => {
    if (drawn >= total) return;

    const timer = setTimeout(() => startTransition(() => setDrawn(drawn + step)), 50);

    return () => clearTimeout(timer);
  }, [drawn, total]);

  return drawn;
}
