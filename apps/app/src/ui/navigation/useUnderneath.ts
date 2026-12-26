import { useIsFocused } from "expo-router";
import { useState } from "react";

import { useAfterStart } from "../useAfterStart.ts";

/**
 * Whether a page builds its content yet. One that a page opened by its address covers from the start,
 * as the Übersicht below Fehlzeiten, waits (`useAfterStart`), or its reads would come before those of
 * the page the student sees. Going back builds it at once.
 */
export function useUnderneath(covered: () => boolean) {
  const focused = useIsFocused();
  const [waits, setWaits] = useState(covered);

  if (focused && waits) setWaits(false);

  return useAfterStart(waits) || focused;
}
