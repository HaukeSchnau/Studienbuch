import { useEffect, useRef } from "react";
import { useAnimatedStyle, useSharedValue, withDelay } from "react-native-reanimated";

import { useLayout } from "./useLayout.ts";
import { useSpring } from "./useSpring.ts";

/** Moves `Fold` between its content's height and nothing. */
export function useFold(open: boolean, arrives: boolean, closesAfter: number) {
  const { layout, onLayout } = useLayout();
  const height = layout?.height ?? 0;
  const room = useSharedValue(arrives ? 0 : 1);
  const was = useRef(!arrives);
  const spring = useSpring();

  useEffect(() => {
    if (was.current === open) return;

    was.current = open;
    room.set(open ? spring("rowClose", 1) : withDelay(closesAfter, spring("rowClose", 0)));
  }, [open, closesAfter, room, spring]);

  const style = useAnimatedStyle(() => {
    const share = room.get();

    // At rest its content decides, so text that wraps anew never waits for a measurement.
    return share === 1
      ? { height: "auto", opacity: 1 }
      : { height: Math.max(0, share) * height, opacity: Math.min(1, Math.max(0, share)) };
  });

  return { style, onLayout };
}
