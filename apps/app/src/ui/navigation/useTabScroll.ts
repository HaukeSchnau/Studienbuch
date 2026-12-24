import { useReducedMotion } from "@stu/ui/useReducedMotion";
import { useScrollToTop } from "expo-router";
import { useImperativeHandle, useRef } from "react";
import { Platform, type ScrollViewInstance } from "react-native";

/**
 * The ref for a tab's scroll view: a second press on the tab in front scrolls it to the top, as the
 * system's bars do. iOS's own bar does it by itself.
 */
export function useTabScroll() {
  const still = useReducedMotion();
  const view = useRef<ScrollViewInstance>(null);
  const top = useRef<{ readonly scrollToTop: () => void }>(null);

  useImperativeHandle(
    top,
    () => ({
      scrollToTop: () => {
        if (Platform.OS !== "ios") view.current?.scrollTo({ y: 0, animated: !still });
      },
    }),
    [still],
  );

  useScrollToTop(top);

  return view;
}
