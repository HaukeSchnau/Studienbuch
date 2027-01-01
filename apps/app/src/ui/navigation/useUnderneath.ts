import { useIsFocused } from "expo-router";
import { useEffect, useState } from "react";

import { useAfterStart } from "../useAfterStart.ts";

/** What a native stack tells of a screen: it starts to show, or to go. */
export interface Transitions {
  addListener(
    type: "transitionStart",
    listener: (event: { readonly data: { readonly closing: boolean } }) => void,
  ): () => void;
}

/**
 * Whether a page builds its content yet. One that a page opened by its address covers from the start,
 * as the Übersicht below Fehlzeiten, waits (`useAfterStart`), or its reads would come before those of
 * the page the student sees. Going back builds it at once, and so does the finger that starts to on iOS.
 */
export function useUnderneath(navigation: Transitions, covered: () => boolean) {
  const focused = useIsFocused();
  const [waits, setWaits] = useState(covered);

  if (focused && waits) setWaits(false);

  useEffect(() => {
    if (!waits) return;

    return navigation.addListener("transitionStart", ({ data }) => {
      if (!data.closing) setWaits(false);
    });
  }, [navigation, waits]);

  return useAfterStart(waits) || focused;
}
