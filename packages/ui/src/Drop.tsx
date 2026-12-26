import type { ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import Animated, { cubicBezier } from "react-native-reanimated";

import { falling, useDrop } from "./useDrop.ts";

export interface DropProps {
  /** It falls once this turns true, and stays away. */
  readonly falls: boolean;
  /** It is out of sight. With reduced motion that is at once. */
  readonly onGone: () => void;
  /** Its frame, where it has to fill one. */
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactNode;
}

const drop = {
  "0%": { opacity: 1, transform: [{ translateX: 0 }, { translateY: 0 }, { rotate: "0deg" }] },
  "25%": { transform: [{ translateX: -40 }, { translateY: -20 }, { rotate: "-8deg" }] },
  "60%": { opacity: 1 },
  "100%": {
    // On a wide page it is still in sight here.
    opacity: 0,
    transform: [{ translateX: 460 }, { translateY: 320 }, { rotate: "38deg" }],
  },
} as const;

/**
 * A thing that comes loose and falls off its place once, such as a deleted homework's sheet.
 * Drop.web.tsx is the same in CSS.
 */
export function Drop({ children, style, ...drops }: DropProps) {
  const seen = useDrop(drops);

  return (
    <Animated.View
      pointerEvents={drops.falls ? "none" : "auto"}
      style={[
        style,
        seen
          ? {
              animationName: drop,
              animationDuration: falling,
              animationTimingFunction: cubicBezier(0.42, 0, 1, 1),
              animationFillMode: "forwards",
            }
          : null,
      ]}
    >
      {children}
    </Animated.View>
  );
}
