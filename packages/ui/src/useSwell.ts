import { useEffect, useRef } from "react";
import { useAnimatedStyle, useSharedValue } from "react-native-reanimated";

import { useSpring } from "./useSpring.ts";

/** The scale of `Swell`: it starts at `size` and springs to every later one. */
export function useSwell(size: number) {
  const spring = useSpring();
  const scale = useSharedValue(size);
  const to = useRef(size);

  useEffect(() => {
    // `spring` is new on every render, which must not start the way there anew.
    if (to.current === size) return;

    to.current = size;
    scale.set(spring("land", size));
  }, [scale, size, spring]);

  return useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
}
