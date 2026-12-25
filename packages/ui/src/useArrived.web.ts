import { useEffect, useState } from "react";

/**
 * `false` for the first paint of something that `arrives`, then `true`, so a CSS transition has a
 * start to leave from. `true` at once for what was there before.
 */
export function useArrived(arrives: boolean) {
  const [arrived, setArrived] = useState(!arrives);

  useEffect(() => {
    // Two frames: the browser has painted the start by the second.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setArrived(true));
    });

    return () => cancelAnimationFrame(frame);
  }, []);

  return arrived;
}
