import { useState } from "react";
import type { NativeScrollEvent, NativeSyntheticEvent } from "react-native";

/** Whether a scroll view has left its top, for what lies over its edge only then. */
export function useScrolled() {
  const [scrolled, setScrolled] = useState(false);

  return {
    scrolled,
    onScroll: ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) =>
      setScrolled(nativeEvent.contentOffset.y > 1),
  };
}
