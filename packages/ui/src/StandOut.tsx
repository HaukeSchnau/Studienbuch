import { type ReactNode, useEffect } from "react";
import Animated, { useAnimatedStyle, useSharedValue } from "react-native-reanimated";

import { standing } from "./standing.ts";
import { useSpring } from "./useSpring.ts";

export interface StandOutProps {
  /** The one that is chosen. It springs to its full size and tilts; the others rest smaller. */
  readonly out: boolean;
  readonly children: ReactNode;
}

/** A sticker in a row to choose from, such as homework's subjects. */
export function StandOut({ out, children }: StandOutProps) {
  return <Animated.View style={useStandOut(out)}>{children}</Animated.View>;
}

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
