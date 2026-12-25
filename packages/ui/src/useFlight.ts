import { useEffect } from "react";
import {
  Easing,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { at, type Bit, lasts } from "./confetti.ts";
import { useStableCallback } from "./useStableCallback.ts";

/** Seconds since a throw left. */
export type Flight = SharedValue<number>;

/** Runs one throw's clock from its mount, and says when it is over. */
export function useFlight(onLanded: () => void): Flight {
  const seconds = useSharedValue(0);
  const landed = useStableCallback(onLanded);

  useEffect(() => {
    seconds.set(
      withTiming(lasts, { duration: lasts * 1000, easing: Easing.linear }, () => {
        "worklet";

        scheduleOnRN(landed);
      }),
    );
  }, [seconds, landed]);

  return seconds;
}

/** One bit's place on its flight. */
export function useBit(bit: Bit, seconds: Flight) {
  return useAnimatedStyle(() => {
    const { x, y, turned, flat, opacity } = at(bit, seconds.get());

    return {
      opacity,
      transform: [
        { translateX: x },
        { translateY: y },
        { rotate: `${String(turned)}rad` },
        { scaleY: flat },
      ],
    };
  });
}
