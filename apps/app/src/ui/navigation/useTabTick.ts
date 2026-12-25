import { useEffect, useRef } from "react";

import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { useCurrentTab } from "./useCurrentTab.ts";

/** Ticks when another tab shows, whichever bar or link led there. */
export function useTabTick() {
  const haptic = useHaptics();
  const tab = useCurrentTab();
  const before = useRef(tab);

  useEffect(() => {
    if (tab !== undefined && before.current !== undefined && before.current !== tab) haptic("tick");

    before.current = tab;
  }, [haptic, tab]);
}
