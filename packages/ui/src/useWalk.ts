import { useEffect } from "react";
import { useAnimatedStyle, useSharedValue } from "react-native-reanimated";

import { useReducedMotion } from "./useReducedMotion.ts";
import { useSpring } from "./useSpring.ts";
import { stride } from "./way.ts";

const percent = (share: number) => {
  "worklet";

  return `${String(share * 100)}%` as const;
};

/** Walks `Way`'s walker `from` `to` as it mounts, and on from there when `to` changes. */
export function useWalk(from: number, to: number) {
  const spring = useSpring();
  const still = useReducedMotion();
  // The stretch it walks, and how much of it is behind.
  const start = useSharedValue(from);
  const end = useSharedValue(to);
  const share = useSharedValue(still || from === to ? 1 : 0);

  useEffect(() => {
    if (end.get() !== to) {
      start.set(start.get() + (end.get() - start.get()) * share.get());
      end.set(to);
      share.set(0);
    }

    share.set(spring("walk", 1));
  }, [start, end, share, spring, to]);

  return {
    feet: useAnimatedStyle(() => {
      const { x, ground } = stride(start.get(), end.get(), share.get());

      return { left: percent(x), top: percent(ground) };
    }),
    body: useAnimatedStyle(() => {
      const { hop, lean } = stride(start.get(), end.get(), share.get());

      return { transform: [{ translateY: -hop }, { rotate: `${String(lean)}deg` }] };
    }),
    gone: useAnimatedStyle(() => ({
      width: percent(Math.max(0, stride(start.get(), end.get(), share.get()).x)),
    })),
  };
}
