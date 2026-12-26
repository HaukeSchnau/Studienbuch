import { useEffect, useState } from "react";

/** How long the first page has the start to itself, in ms. A slow phone shows its content by then. */
const alone = 2000;

/**
 * Whether the first page has had the start to itself since the caller mounted. The device answers one
 * read after the other, so what the page doesn't need waits for this. `waits`: false for no wait.
 */
export function useAfterStart(waits = true) {
  const [after, setAfter] = useState(false);

  useEffect(() => {
    if (!waits) return;

    const timer = setTimeout(() => setAfter(true), alone);

    return () => clearTimeout(timer);
  }, [waits]);

  return after || !waits;
}
