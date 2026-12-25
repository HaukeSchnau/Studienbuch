import { useEffect } from "react";
import { useAnimatedStyle, useSharedValue } from "react-native-reanimated";

import type { Springs } from "./Springs.ts";
import { useSpring } from "./useSpring.ts";

/** The style that brings `Glide`'s view to `x`, `y` and `scale` on the named spring as they change. */
export function useGlide(x: number, y: number, scale: number, name: Springs.SpringName) {
  const left = useSharedValue(x);
  const top = useSharedValue(y);
  const size = useSharedValue(scale);
  const spring = useSpring();

  useEffect(() => {
    left.set(spring(name, x));
    top.set(spring(name, y));
    size.set(spring(name, scale));
  }, [left, top, size, spring, name, x, y, scale]);

  return useAnimatedStyle(() => ({
    transform: [{ translateX: left.get() }, { translateY: top.get() }, { scale: size.get() }],
  }));
}
