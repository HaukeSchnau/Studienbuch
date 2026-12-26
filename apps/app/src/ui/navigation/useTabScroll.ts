import { useReducedMotion } from "@stu/ui/useReducedMotion";
import { useScrollToTop } from "expo-router";
import { useImperativeHandle, useRef } from "react";
import { Platform, type ScrollViewInstance } from "react-native";

import { isIPad } from "../is-ipad.ts";

/**
 * The ref for a tab's scroll view: a second press on the tab in front scrolls it to the top, as the
 * system's bars do. iOS's own bar does it by itself where the scroll view is the page's first view, which
 * the Übersicht's isn't. On an iPad it goes to `inset`, which the page starts below.
 */
export function useTabScroll(inset: number) {
  const still = useReducedMotion();
  const view = useRef<ScrollViewInstance>(null);
  const top = useRef<{ readonly scrollToTop: () => void }>(null);

  useImperativeHandle(
    top,
    () => ({
      scrollToTop: () => {
        if (Platform.OS !== "ios" || isIPad) {
          view.current?.scrollTo({ y: isIPad ? -inset : 0, animated: !still });
        }
      },
    }),
    [still, inset],
  );

  useScrollToTop(top);

  return view;
}
