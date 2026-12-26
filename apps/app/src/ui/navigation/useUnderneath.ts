import { useIsFocused } from "expo-router";
import { useEffect, useState } from "react";

/** How long the page in front has the start to itself, in ms. A slow phone shows its content by then. */
const alone = 2000;

/**
 * Whether a page builds its content yet. One that a page opened by its address covers from the start,
 * as the Übersicht below Fehlzeiten, waits a moment: the device answers one read after the other, and
 * its reads would come before those of the page the student sees. Going back builds it at once.
 */
export function useUnderneath(covered: () => boolean) {
  const focused = useIsFocused();
  const [built, setBuilt] = useState(() => !covered());

  if (focused && !built) setBuilt(true);

  useEffect(() => {
    if (built) return;

    const timer = setTimeout(() => setBuilt(true), alone);

    return () => clearTimeout(timer);
  }, [built]);

  return built || focused;
}
