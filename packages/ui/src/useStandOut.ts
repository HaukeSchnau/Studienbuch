import { useEffect } from "react";
import { useAnimatedStyle, useSharedValue } from "react-native-reanimated";

import { standing } from "./standing.ts";
import { useSpring } from "./useSpring.ts";

const { rest, out: chosen } = standing;

/** The style that springs `StandOut`'s view between resting and chosen. */
export function useStandOut(out: boolean) {
  const share = useSharedValue(out ? 1 : 0);
  const spring = useSpring();

  useEffect(() => {
    share.set(spring("release", out ? 1 : 0));
  }, [share, spring, out]);

  return useAnimatedStyle(() => ({
    transform: [
      { scale: rest.scale + (chosen.scale - rest.scale) * share.get() },
      { rotate: `${String(rest.tilt + (chosen.tilt - rest.tilt) * share.get())}deg` },
    ],
  }));
}
