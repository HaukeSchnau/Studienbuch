import { startTransition, useEffect, useState } from "react";

/** Rows drawn at once: more than a phone shows, few enough to come with the screen. */
const step = 12;

/**
 * How many of `total` rows to draw now, for rows in a scroll view that no list windows: the first
 * ones with the screen, the rest in steps once it stands, so a long list doesn't hold the screen
 * back. Once all are drawn, a row that joins is too. An emptied list starts over.
 */
export function useRowsInSteps(total: number) {
  const [drawn, setDrawn] = useState(step);
  const now = total === 0 ? step : drawn >= total ? Number.POSITIVE_INFINITY : drawn;
  const more = now < total;

  if (now !== drawn) setDrawn(now);

  useEffect(() => {
    if (!more) return;

    const timer = setTimeout(() => startTransition(() => setDrawn(drawn + step)), 50);

    return () => clearTimeout(timer);
  }, [drawn, more]);

  return now;
}
