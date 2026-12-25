import { useEffect } from "react";
import { useAnimatedStyle, useSharedValue, withDelay } from "react-native-reanimated";

import type { Springs } from "./Springs.ts";
import { useReducedMotion } from "./useReducedMotion.ts";
import { useSpring } from "./useSpring.ts";

/**
 * The style that brings `Glide`'s view to `x`, `y` and `scale` on the named spring, `delay`
 * milliseconds after they change.
 */
export function useGlide(
  x: number,
  y: number,
  scale: number,
  name: Springs.SpringName,
  delay: number,
) {
  const left = useSharedValue(x);
  const top = useSharedValue(y);
  const size = useSharedValue(scale);
  const spring = useSpring();
  const still = useReducedMotion();

  useEffect(() => {
    const wait = still ? 0 : delay;

    const to = (goal: number) =>
      wait === 0 ? spring(name, goal) : withDelay(wait, spring(name, goal));

    left.set(to(x));
    top.set(to(y));
    size.set(to(scale));
  }, [left, top, size, spring, still, name, delay, x, y, scale]);

  return useAnimatedStyle(() => ({
    transform: [{ translateX: left.get() }, { translateY: top.get() }, { scale: size.get() }],
  }));
}
