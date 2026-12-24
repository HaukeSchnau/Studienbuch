import { useEffect } from "react";
import { useAnimatedStyle, useSharedValue, withDelay } from "react-native-reanimated";

import type { Springs } from "./Springs.ts";
import { useReducedMotion } from "./useReducedMotion.ts";
import { useSpring } from "./useSpring.ts";

/**
 * The style that moves `Glide`'s view to `x` and `y` on the named spring, `delay` milliseconds after
 * they change.
 */
export function useGlide(x: number, y: number, name: Springs.SpringName, delay: number) {
  const left = useSharedValue(x);
  const top = useSharedValue(y);
  const spring = useSpring();
  const still = useReducedMotion();

  useEffect(() => {
    const wait = still ? 0 : delay;

    left.set(wait === 0 ? spring(name, x) : withDelay(wait, spring(name, x)));
    top.set(wait === 0 ? spring(name, y) : withDelay(wait, spring(name, y)));
  }, [left, top, spring, still, name, delay, x, y]);

  return useAnimatedStyle(() => ({
    transform: [{ translateX: left.get() }, { translateY: top.get() }],
  }));
}
