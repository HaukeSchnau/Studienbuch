import type { ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import Animated from "react-native-reanimated";

import { useReducedMotion } from "./useReducedMotion.ts";

export interface GrowProps {
  /** The height it eases to; its content's own height while `undefined`. */
  readonly height: number | undefined;
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactNode;
}

/**
 * A box that eases to the height it is given in 300 ms, as the Flutter app's AnimatedSize did, and
 * takes it at once with reduced motion. Grow.web.tsx is the same as a CSS transition.
 */
export function Grow({ height, style, children }: GrowProps) {
  const still = useReducedMotion();

  return (
    <Animated.View
      style={[
        style,
        height === undefined ? null : { height },
        still
          ? null
          : {
              transitionProperty: "height",
              transitionDuration: 300,
              transitionTimingFunction: "ease-in-out",
            },
      ]}
    >
      {children}
    </Animated.View>
  );
}
