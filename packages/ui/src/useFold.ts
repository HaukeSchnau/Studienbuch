import { useEffect, useRef } from "react";
import {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";

import { useLayout } from "./useLayout.ts";
import { useReducedMotion } from "./useReducedMotion.ts";
import { useSpring } from "./useSpring.ts";

/** Moves `Fold` between its content's height and nothing. */
export function useFold(open: boolean, arrives: boolean, closesAfter: number) {
  const { layout, onLayout } = useLayout();
  const height = layout?.height ?? 0;
  const room = useSharedValue(arrives ? 0 : 1);
  const was = useRef(!arrives);
  const spring = useSpring();
  const still = useReducedMotion();

  useEffect(() => {
    if (was.current === open) return;

    was.current = open;

    if (open) {
      room.set(spring("rowClose", 1));

      return;
    }

    // With reduced motion the row still waits, then goes at once. `spring` is then a bare number,
    // which `withDelay` can't run, and by itself `withDelay` would skip the wait.
    const close = still
      ? withTiming(0, { duration: 0, reduceMotion: ReduceMotion.Never })
      : spring("rowClose", 0);

    room.set(withDelay(closesAfter, close, ReduceMotion.Never));
  }, [open, closesAfter, room, spring, still]);

  const style = useAnimatedStyle(() => {
    const share = room.get();

    // At rest its content decides, so text that wraps anew never waits for a measurement, and a
    // sticker that hops shows whole.
    return share === 1
      ? { height: "auto", opacity: 1, overflow: "visible" }
      : {
          height: Math.max(0, share) * height,
          opacity: Math.min(1, Math.max(0, share)),
          // Clips as "hidden" does. Under "hidden", Yoga measures the content no taller than the fold,
          // so one that opens from nothing would never learn its height and jump open at the end.
          overflow: "scroll",
        };
  });

  return { style, onLayout };
}
