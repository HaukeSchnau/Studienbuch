import { useState } from "react";

/**
 * The page that showed as `grown` last changed. Its days spring to their new widths, while those of
 * its neighbours jump there unseen. Turning to another page changes nothing, so no week is drawn
 * again for it.
 */
export function useGrewOn(grown: number | undefined, page: number) {
  const [last, setLast] = useState({ grown, page });

  if (last.grown === grown) return last.page;

  setLast({ grown, page });

  return page;
}
