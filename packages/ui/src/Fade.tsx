import type { ReactNode } from "react";
import type { LayoutChangeEvent, StyleProp, ViewStyle } from "react-native";
import Animated from "react-native-reanimated";

import { useReducedMotion } from "./useReducedMotion.ts";

export interface FadeProps {
  /** It fades out once this turns true. Whoever draws it takes it away after `duration`. */
  readonly gone: boolean;
  readonly duration: number;
  readonly onLayout?: (event: LayoutChangeEvent) => void;
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactNode;
}

/** Something that makes room for what comes in its place. With reduced motion it goes at once. */
export function Fade({ gone, duration, onLayout, style, children }: FadeProps) {
  const still = useReducedMotion();

  return (
    <Animated.View
      aria-hidden={gone}
      onLayout={onLayout}
      pointerEvents={gone ? "none" : "auto"}
      style={[
        style,
        { opacity: gone ? 0 : 1 },
        still ? null : { transitionProperty: "opacity", transitionDuration: duration },
      ]}
    >
      {children}
    </Animated.View>
  );
}
