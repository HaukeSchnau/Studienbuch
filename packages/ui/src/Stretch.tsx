import type { ReactNode } from "react";
import type { ViewStyle } from "react-native";
import Animated from "react-native-reanimated";

import type { Springs } from "./Springs.ts";
import { useStretch } from "./useStretch.ts";

export interface StretchProps {
  /** Where it stands in its parent and how wide it is, in points. */
  readonly left: number;
  readonly width: number;
  readonly spring: Springs.SpringName;
  /** Jumps instead, as on a page nobody sees. */
  readonly still?: boolean;
  readonly style?: ViewStyle;
  readonly children?: ReactNode;
}

/**
 * A view that springs to a new place and width when they change, such as a day of the week that
 * grows. What it holds is laid out again on the way, so keep that light, and move by `Glide` what
 * only changes its place.
 */
export function Stretch({ left, width, spring, still = false, style, children }: StretchProps) {
  return (
    <Animated.View
      // A view of its own, so Android's screen reader reads what it holds together.
      collapsable={false}
      style={[style, useStretch(left, width, spring, still)]}
    >
      {children}
    </Animated.View>
  );
}
