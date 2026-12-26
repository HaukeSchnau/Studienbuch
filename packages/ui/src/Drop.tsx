import type { ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import Animated, { cubicBezier } from "react-native-reanimated";

import { falling, useDrop } from "./useDrop.ts";

/**
 * "aside" as a sheet thrown off its page, "off" as a lock off its band, "right" and "below" as a sheet
 * that is done and makes room for the next, "away" fades in its place.
 */
export type Way = "aside" | "off" | "right" | "below" | "away";

export interface DropProps {
  /** It falls once this turns true, and stays away. */
  readonly falls: boolean;
  /** It is out of sight. With reduced motion that is at once. */
  readonly onGone?: () => void;
  readonly way?: Way | undefined;
  /** Milliseconds before it falls, for one of several that go one after the other. */
  readonly delay?: number;
  readonly style?: StyleProp<ViewStyle>;
  readonly children?: ReactNode;
}

const ways = {
  aside: {
    "0%": { opacity: 1, transform: [{ translateX: 0 }, { translateY: 0 }, { rotate: "0deg" }] },
    "25%": { transform: [{ translateX: -40 }, { translateY: -20 }, { rotate: "-8deg" }] },
    "60%": { opacity: 1 },
    "100%": {
      // On a wide page it is still in sight here.
      opacity: 0,
      transform: [{ translateX: 460 }, { translateY: 320 }, { rotate: "38deg" }],
    },
  },
  off: {
    "0%": { opacity: 1, transform: [{ translateX: 0 }, { translateY: 0 }, { rotate: "0deg" }] },
    "30%": { transform: [{ translateX: 0 }, { translateY: -24 }, { rotate: "-14deg" }] },
    "75%": { opacity: 1 },
    "100%": {
      // On a tall screen it is still in sight here.
      opacity: 0,
      transform: [{ translateX: 40 }, { translateY: 460 }, { rotate: "70deg" }],
    },
  },
  right: { "100%": { transform: [{ translateX: 620 }, { translateY: 60 }, { rotate: "16deg" }] } },
  below: { "100%": { transform: [{ translateX: 60 }, { translateY: 620 }, { rotate: "12deg" }] } },
  away: { "0%": { opacity: 1 }, "100%": { opacity: 0 } },
} as const;

/**
 * A thing that comes loose and leaves its place once, such as a deleted homework's sheet or the app
 * lock's lock. Drop.web.tsx is the same in CSS.
 */
export function Drop({ style, children, ...drops }: DropProps) {
  const seen = useDrop(drops);
  const { way = "aside", delay = 0 } = drops;

  return (
    <Animated.View
      pointerEvents={drops.falls ? "none" : "auto"}
      style={[
        style,
        seen
          ? {
              animationName: ways[way],
              animationDuration: falling[way],
              animationDelay: delay,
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
