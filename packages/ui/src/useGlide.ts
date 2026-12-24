import { useEffect } from "react";
import { useAnimatedStyle, useSharedValue } from "react-native-reanimated";

import type { Springs } from "./Springs.ts";
import { useSpring } from "./useSpring.ts";

/** The style that moves `Glide`'s view to `x` and `y` on the named spring whenever they change. */
export function useGlide(x: number, y: number, name: Springs.SpringName) {
  const left = useSharedValue(x);
  const top = useSharedValue(y);
  const spring = useSpring();

  useEffect(() => {
    left.set(spring(name, x));
    top.set(spring(name, y));
  }, [left, top, spring, name, x, y]);

  return useAnimatedStyle(() => ({
    transform: [{ translateX: left.get() }, { translateY: top.get() }],
  }));
}
