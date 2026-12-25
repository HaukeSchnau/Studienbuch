import type { ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import Animated from "react-native-reanimated";

import type { Springs } from "./Springs.ts";
import { useGlide } from "./useGlide.ts";

export interface GlideProps {
  /** Where it is, in points from where its layout puts it. */
  readonly x?: number;
  readonly y?: number;
  /** How large it is, 1 as its layout draws it. At 0 it is gone. */
  readonly scale?: number;
  readonly spring: Springs.SpringName;
  /** Milliseconds it waits before it leaves, for one of many that move together. */
  readonly delay?: number;
  readonly style?: StyleProp<ViewStyle>;
  readonly children?: ReactNode;
}

/**
 * A view that springs to its new place or size when `x`, `y` or `scale` changes, such as the tab bar's
 * highlight or the thumb of a switch. It starts where it is first drawn, so draw it once its place is measured.
 */
export function Glide({ x = 0, y = 0, scale = 1, spring, delay = 0, style, children }: GlideProps) {
  return (
    <Animated.View style={[style, useGlide(x, y, scale, spring, delay)]}>{children}</Animated.View>
  );
}
