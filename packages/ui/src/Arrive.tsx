import type { ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import Animated, { cubicBezier } from "react-native-reanimated";

import { useReducedMotion } from "./useReducedMotion.ts";

// The old web's entrances (legacy-2026-10 apps/web/src/styles.css): `reveal`, up from 3.5rem below
// while it fades in, and `error-in`, down from just above. Arrive.web.tsx is the same in CSS.
const entrances = {
  here: { from: { opacity: 0 }, to: { opacity: 1 } },
  below: {
    from: { opacity: 0, transform: [{ translateY: 56 }] },
    to: { opacity: 1, transform: [{ translateY: 0 }] },
  },
  line: {
    from: { opacity: 0, transform: [{ translateY: 16 }] },
    to: { opacity: 1, transform: [{ translateY: 0 }] },
  },
  side: {
    from: { opacity: 0, transform: [{ translateX: 90 }] },
    to: { opacity: 1, transform: [{ translateX: 0 }] },
  },
  packed: {
    from: { opacity: 0, transform: [{ translateY: -300 }, { scale: 1.5 }, { rotate: "-14deg" }] },
    "20%": { opacity: 1 },
    "85%": { opacity: 1 },
    to: { opacity: 0, transform: [{ translateY: 6 }, { scale: 0.45 }, { rotate: "18deg" }] },
  },
  above: {
    from: { opacity: 0, transform: [{ translateY: -6 }] },
    to: { opacity: 1, transform: [{ translateY: 0 }] },
  },
  small: {
    from: { opacity: 0, transform: [{ scale: 0.7 }] },
    to: { opacity: 1, transform: [{ scale: 1 }] },
  },
  stamp: {
    from: { opacity: 0, transform: [{ scale: 2.4 }, { rotate: "-9deg" }] },
    "60%": { opacity: 1, transform: [{ scale: 0.93 }, { rotate: "0deg" }] },
    to: { opacity: 1, transform: [{ scale: 1 }, { rotate: "0deg" }] },
  },
  pack: {
    from: { opacity: 0, transform: [{ translateY: 330 }, { scale: 0.2 }, { rotate: "-30deg" }] },
    "15%": { opacity: 1 },
    "72%": { transform: [{ translateY: -14 }, { scale: 1.03 }, { rotate: "3deg" }] },
    to: { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }, { rotate: "0deg" }] },
  },
  laid: {
    from: { transform: [{ translateY: 60 }, { rotate: "4.8deg" }] },
    "70%": { transform: [{ translateY: -6 }, { rotate: "-0.8deg" }] },
    to: { transform: [{ translateY: 0 }, { rotate: "0deg" }] },
  },
  print: {
    from: { opacity: 0, transform: [{ translateY: -170 }, { scale: 2.2 }, { rotate: "-15deg" }] },
    "62%": { opacity: 1, transform: [{ translateY: 6 }, { scale: 1.03 }, { rotate: "4deg" }] },
    to: { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }, { rotate: "0deg" }] },
  },
  sheet: {
    from: { opacity: 0, transform: [{ translateY: 260 }, { scale: 2.4 }, { rotate: "-24deg" }] },
    "20%": { opacity: 1 },
    "70%": { transform: [{ translateY: -10 }, { scale: 1.2 }, { rotate: "6deg" }] },
    to: { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }, { rotate: "0deg" }] },
  },
  // From the middle of the sky, where `Scene`'s drawing stands, in a bow onto the wave.
  leap: {
    from: {
      opacity: 0,
      transform: [{ translateX: 105 }, { translateY: -470 }, { scale: 0.85 }, { rotate: "0deg" }],
    },
    "12%": { opacity: 1 },
    "28%": {
      transform: [{ translateX: 84 }, { translateY: -530 }, { scale: 0.95 }, { rotate: "-12deg" }],
    },
    "82%": {
      transform: [{ translateX: 0 }, { translateY: 5 }, { scale: 1 }, { rotate: "4deg" }],
    },
    to: {
      opacity: 1,
      transform: [{ translateX: 0 }, { translateY: 0 }, { scale: 1 }, { rotate: "0deg" }],
    },
  },
  popped: {
    from: { opacity: 0, transform: [{ scale: 0 }, { rotate: "-10deg" }] },
    "20%": { opacity: 1 },
    "75%": { transform: [{ scale: 1.2 }, { rotate: "8deg" }] },
    to: { opacity: 1, transform: [{ scale: 1 }, { rotate: "0deg" }] },
  },
  hop: {
    from: { transform: [{ translateY: 0 }, { rotate: "0deg" }, { scale: 1 }] },
    "45%": { transform: [{ translateY: -18 }, { rotate: "-10deg" }, { scale: 1.15 }] },
    to: { transform: [{ translateY: 0 }, { rotate: "0deg" }, { scale: 1 }] },
  },
  // Up from behind the wave, a little too high, and it sways until it stands.
  rise: {
    from: { opacity: 0, transform: [{ translateY: 70 }, { scale: 0.5 }, { rotate: "0deg" }] },
    "30%": {
      opacity: 1,
      transform: [{ translateY: -9 }, { scale: 1.06 }, { rotate: "0deg" }],
    },
    "50%": { transform: [{ translateY: 0 }, { scale: 1 }, { rotate: "-6deg" }] },
    "75%": { transform: [{ translateY: 0 }, { scale: 1 }, { rotate: "5deg" }] },
    to: { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }, { rotate: "0deg" }] },
  },
  drop: {
    from: { opacity: 0, transform: [{ translateY: -44 }, { rotate: "-14deg" }] },
    "70%": { opacity: 1, transform: [{ translateY: 3 }, { rotate: "4deg" }] },
    to: { opacity: 1, transform: [{ translateY: 0 }, { rotate: "0deg" }] },
  },
  // Off the wave for good: a hop up, and past the bottom.
  offLeft: {
    from: { opacity: 1, transform: [{ translateX: 0 }, { translateY: 0 }, { rotate: "0deg" }] },
    "35%": {
      opacity: 1,
      transform: [{ translateX: -8 }, { translateY: -62 }, { rotate: "-16deg" }],
    },
    to: {
      opacity: 0,
      transform: [{ translateX: -34 }, { translateY: 190 }, { rotate: "-150deg" }],
    },
  },
  offRight: {
    from: { opacity: 1, transform: [{ translateX: 0 }, { translateY: 0 }, { rotate: "0deg" }] },
    "35%": {
      opacity: 1,
      transform: [{ translateX: 8 }, { translateY: -62 }, { rotate: "16deg" }],
    },
    to: {
      opacity: 0,
      transform: [{ translateX: 34 }, { translateY: 190 }, { rotate: "150deg" }],
    },
  },
  written: { from: { width: "0%" }, to: { width: "100%" } },
  opened: {
    from: { opacity: 1, transform: [{ perspective: 900 }, { rotateY: "0deg" }] },
    "80%": { opacity: 1 },
    to: { opacity: 0, transform: [{ perspective: 900 }, { rotateY: "-100deg" }] },
  },
};

const settling = cubicBezier(0.2, 0.8, 0.3, 1);

/** The entrances that move on a curve of their own, as in Arrive.web.tsx. */
const curves: Partial<Record<keyof typeof entrances, typeof settling>> = {
  // A little past its size and back, for joy.
  small: cubicBezier(0.2, 1.5, 0.4, 1),
  side: cubicBezier(0.2, 0.95, 0.3, 1.1),
  packed: cubicBezier(0.45, 0, 0.6, 1),
  stamp: cubicBezier(0.5, 0, 0.8, 0.6),
  pack: cubicBezier(0.3, 0.9, 0.4, 1),
  opened: cubicBezier(0.5, 0, 0.8, 0.6),
  leap: cubicBezier(0.4, 0, 0.7, 1),
  popped: cubicBezier(0.3, 1.1, 0.5, 1),
  hop: cubicBezier(0.3, 1.3, 0.5, 1),
  rise: cubicBezier(0.3, 0, 0.5, 1),
  drop: cubicBezier(0.3, 0, 0.5, 1),
  offLeft: cubicBezier(0.4, 0.2, 0.7, 0.8),
  offRight: cubicBezier(0.4, 0.2, 0.7, 0.8),
};

/** A cover turns on its left edge. */
const spine = { transformOrigin: "0% 50%" };

export interface ArriveProps {
  /**
   * "below" for a screen's parts, "above" for an error over its button, "line" for words in another's
   * place, "small" for joy, "side" for a step of the way in, "packed" into the backpack, "pack" out of it,
   * "leap" from a scene onto the wave, "hop" if just chosen, "rise" and "drop" onto the wave, "offLeft" and
   * "offRight" off it, "written" for a line uncovered from the left, in a parent as wide as it will be.
   */
  readonly from?:
    | "below"
    | "above"
    | "here"
    | "line"
    | "small"
    | "stamp"
    | "laid"
    | "print"
    | "sheet"
    | "side"
    | "packed"
    | "pack"
    | "opened"
    | "popped"
    | "hop"
    | "written"
    | "leap"
    | "rise"
    | "drop"
    | "offLeft"
    | "offRight";
  /** Milliseconds before it starts: 0 for the logo, 110 for the card, 220 for what follows. */
  readonly delay?: number;
  /** 620 milliseconds for a screen's parts, 480 for a confirmation, 320 for an error. */
  readonly duration?: number;
  readonly style?: StyleProp<ViewStyle>;
  readonly children?: ReactNode;
}

/**
 * Its children arrive once, when it mounts, on the old web's settling curve. A new `key` plays it
 * again. With reduced motion they are simply there.
 */
export function Arrive({
  from = "below",
  delay = 0,
  duration = 620,
  style,
  children,
}: ArriveProps) {
  const still = useReducedMotion();

  return (
    <Animated.View
      style={[
        style,
        from === "opened" ? spine : null,
        still
          ? null
          : {
              animationName: entrances[from],
              animationDuration: duration,
              animationDelay: delay,
              animationTimingFunction: curves[from] ?? settling,
              animationFillMode: "both",
            },
      ]}
    >
      {children}
    </Animated.View>
  );
}
