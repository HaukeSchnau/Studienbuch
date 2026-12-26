import type { ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import Animated, { cubicBezier } from "react-native-reanimated";

import { falling, useDrop } from "./useDrop.ts";

export type Way = "falls" | "right" | "down";

export interface DropProps {
  /** It falls once this turns true, and stays away. */
  readonly falls: boolean;
  /** It is out of sight. With reduced motion that is at once. */
  readonly onGone: () => void;
  /** Where it goes: it comes loose and falls, or flies off to a side of the page. */
  readonly way?: Way | undefined;
  /** Its frame, where it has to fill one. */
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactNode;
}

const falls = {
  "0%": { opacity: 1, transform: [{ translateX: 0 }, { translateY: 0 }, { rotate: "0deg" }] },
  "25%": { transform: [{ translateX: -40 }, { translateY: -20 }, { rotate: "-8deg" }] },
  "60%": { opacity: 1 },
  "100%": {
    // On a wide page it is still in sight here.
    opacity: 0,
    transform: [{ translateX: 460 }, { translateY: 320 }, { rotate: "38deg" }],
  },
} as const;

const ways = {
  falls,
  right: { "100%": { transform: [{ translateX: 620 }, { translateY: 60 }, { rotate: "16deg" }] } },
  down: { "100%": { transform: [{ translateX: 60 }, { translateY: 620 }, { rotate: "12deg" }] } },
} as const;

/**
 * A thing that comes loose and falls off its place once, such as a deleted homework's sheet, or one that is
 * done and makes room for the next.
 * Drop.web.tsx is the same in CSS.
 */
export function Drop({ children, style, way = "falls", ...drops }: DropProps) {
  const seen = useDrop(drops);

  return (
    <Animated.View
      pointerEvents={drops.falls ? "none" : "auto"}
      style={[
        style,
        seen
          ? {
              animationName: ways[way],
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
