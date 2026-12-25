import { useEffect } from "react";
import { useAnimatedStyle, useSharedValue } from "react-native-reanimated";

import type { Springs } from "./Springs.ts";
import { useSpring } from "./useSpring.ts";

/** The style that brings `Stretch`'s view to `left` and `width` on the named spring as they change. */
export function useStretch(left: number, width: number, name: Springs.SpringName, still: boolean) {
  const from = useSharedValue(left);
  const across = useSharedValue(width);
  // Where it is going, because a spring to where it stands lays out everything in it again.
  const goal = useSharedValue({ left, width });
  const spring = useSpring();

  useEffect(() => {
    if (goal.get().left === left && goal.get().width === width) return;

    goal.set({ left, width });
    from.set(still ? left : spring(name, left));
    across.set(still ? width : spring(name, width));
  }, [goal, from, across, spring, name, still, left, width]);

  return useAnimatedStyle(() => ({ left: from.get(), width: across.get() }));
}
