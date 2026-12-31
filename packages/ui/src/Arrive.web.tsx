import { StyleSheet, View } from "react-native";

import type { ArriveProps } from "./Arrive.tsx";
import { useReducedMotion } from "./useReducedMotion.ts";

/**
 * Arrive.tsx on the web, as a CSS animation through React Native for the web, so the web loads no
 * Reanimated. React Native for the web compiles keyframes only from a style sheet.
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
    <View
      style={[
        style,
        still
          ? null
          : [
              entrances[from],
              { animationDuration: `${String(duration)}ms`, animationDelay: `${String(delay)}ms` },
            ],
      ]}
    >
      {children}
    </View>
  );
}

const entrances = StyleSheet.create({
  small: {
    animationKeyframes: [
      { from: { opacity: 0, transform: "scale(0.7)" }, to: { opacity: 1, transform: "scale(1)" } },
    ],
    animationTimingFunction: "cubic-bezier(0.2, 1.5, 0.4, 1)",
    animationFillMode: "both",
  },
  print: {
    animationKeyframes: [
      {
        from: { opacity: 0, transform: "translateY(-170px) scale(2.2) rotate(-15deg)" },
        "62%": { opacity: 1, transform: "translateY(6px) scale(1.03) rotate(4deg)" },
        to: { opacity: 1, transform: "none" },
      },
    ],
    animationTimingFunction: "cubic-bezier(0.2, 0.8, 0.3, 1)",
    animationFillMode: "both",
  },
  sheet: {
    animationKeyframes: [
      {
        from: { opacity: 0, transform: "translateY(260px) scale(2.4) rotate(-24deg)" },
        "20%": { opacity: 1 },
        "70%": { transform: "translateY(-10px) scale(1.2) rotate(6deg)" },
        to: { opacity: 1, transform: "translateY(0) scale(1) rotate(0deg)" },
      },
    ],
    animationTimingFunction: "cubic-bezier(0.2, 0.8, 0.3, 1)",
    animationFillMode: "both",
  },
  popped: {
    animationKeyframes: [
      {
        from: { opacity: 0, transform: "scale(0) rotate(-10deg)" },
        "20%": { opacity: 1 },
        "75%": { transform: "scale(1.2) rotate(8deg)" },
        to: { opacity: 1, transform: "none" },
      },
    ],
    animationTimingFunction: "cubic-bezier(0.3, 1.1, 0.5, 1)",
    animationFillMode: "both",
  },
  written: {
    animationKeyframes: [{ from: { width: "0%" }, to: { width: "100%" } }],
    animationTimingFunction: "cubic-bezier(0.2, 0.8, 0.3, 1)",
    animationFillMode: "both",
  },
  hop: {
    animationKeyframes: [
      {
        from: { transform: "none" },
        "45%": { transform: "translateY(-18px) rotate(-10deg) scale(1.15)" },
        to: { transform: "none" },
      },
    ],
    animationTimingFunction: "cubic-bezier(0.3, 1.3, 0.5, 1)",
    animationFillMode: "both",
  },
  rise: {
    animationKeyframes: [
      {
        from: { opacity: 0, transform: "translateY(70px) scale(0.5) rotate(0deg)" },
        "30%": { opacity: 1, transform: "translateY(-9px) scale(1.06) rotate(0deg)" },
        "50%": { transform: "translateY(0px) scale(1) rotate(-6deg)" },
        "75%": { transform: "translateY(0px) scale(1) rotate(5deg)" },
        to: { opacity: 1, transform: "translateY(0px) scale(1) rotate(0deg)" },
      },
    ],
    animationTimingFunction: "cubic-bezier(0.3, 0, 0.5, 1)",
    animationFillMode: "both",
  },
  drop: {
    animationKeyframes: [
      {
        from: { opacity: 0, transform: "translateY(-44px) rotate(-14deg)" },
        "70%": { opacity: 1, transform: "translateY(3px) rotate(4deg)" },
        to: { opacity: 1, transform: "translateY(0px) rotate(0deg)" },
      },
    ],
    animationTimingFunction: "cubic-bezier(0.3, 0, 0.5, 1)",
    animationFillMode: "both",
  },
  offLeft: {
    animationKeyframes: [
      {
        from: { opacity: 1, transform: "translate(0px, 0px) rotate(0deg)" },
        "35%": { opacity: 1, transform: "translate(-8px, -62px) rotate(-16deg)" },
        to: { opacity: 0, transform: "translate(-34px, 190px) rotate(-150deg)" },
      },
    ],
    animationTimingFunction: "cubic-bezier(0.4, 0.2, 0.7, 0.8)",
    animationFillMode: "both",
  },
  offRight: {
    animationKeyframes: [
      {
        from: { opacity: 1, transform: "translate(0px, 0px) rotate(0deg)" },
        "35%": { opacity: 1, transform: "translate(8px, -62px) rotate(16deg)" },
        to: { opacity: 0, transform: "translate(34px, 190px) rotate(150deg)" },
      },
    ],
    animationTimingFunction: "cubic-bezier(0.4, 0.2, 0.7, 0.8)",
    animationFillMode: "both",
  },
  opened: {
    transformOrigin: "0% 50%",
    animationKeyframes: [
      {
        from: { opacity: 1, transform: "perspective(900px) rotateY(0deg)" },
        "80%": { opacity: 1 },
        to: { opacity: 0, transform: "perspective(900px) rotateY(-100deg)" },
      },
    ],
    animationTimingFunction: "cubic-bezier(0.5, 0, 0.8, 0.6)",
    animationFillMode: "both",
  },
  packed: {
    animationKeyframes: [
      {
        from: { opacity: 0, transform: "translateY(-300px) scale(1.5) rotate(-14deg)" },
        "20%": { opacity: 1 },
        "85%": { opacity: 1 },
        to: { opacity: 0, transform: "translateY(6px) scale(0.45) rotate(18deg)" },
      },
    ],
    animationTimingFunction: "cubic-bezier(0.45, 0, 0.6, 1)",
    animationFillMode: "both",
  },
  pack: {
    animationKeyframes: [
      {
        from: { opacity: 0, transform: "translateY(330px) scale(0.2) rotate(-30deg)" },
        "15%": { opacity: 1 },
        "72%": { transform: "translateY(-14px) scale(1.03) rotate(3deg)" },
        to: { opacity: 1, transform: "none" },
      },
    ],
    animationTimingFunction: "cubic-bezier(0.3, 0.9, 0.4, 1)",
    animationFillMode: "both",
  },
  leap: {
    animationKeyframes: [
      {
        from: { opacity: 0, transform: "translate(105px, -470px) scale(0.85) rotate(0deg)" },
        "12%": { opacity: 1 },
        "28%": { transform: "translate(84px, -530px) scale(0.95) rotate(-12deg)" },
        "82%": { transform: "translate(0px, 5px) scale(1) rotate(4deg)" },
        to: { opacity: 1, transform: "translate(0px, 0px) scale(1) rotate(0deg)" },
      },
    ],
    animationTimingFunction: "cubic-bezier(0.4, 0, 0.7, 1)",
    animationFillMode: "both",
  },
  side: {
    animationKeyframes: [
      {
        from: { opacity: 0, transform: "translateX(90px)" },
        to: { opacity: 1, transform: "none" },
      },
    ],
    animationTimingFunction: "cubic-bezier(0.2, 0.95, 0.3, 1.1)",
    animationFillMode: "both",
  },
  here: {
    animationKeyframes: [{ from: { opacity: 0 }, to: { opacity: 1 } }],
    animationTimingFunction: "cubic-bezier(0.2, 0.8, 0.3, 1)",
    animationFillMode: "both",
  },
  below: {
    animationKeyframes: [
      {
        from: { opacity: 0, transform: "translateY(56px)" },
        to: { opacity: 1, transform: "translateY(0)" },
      },
    ],
    animationTimingFunction: "cubic-bezier(0.2, 0.8, 0.3, 1)",
    animationFillMode: "both",
  },
  line: {
    animationKeyframes: [
      {
        from: { opacity: 0, transform: "translateY(16px)" },
        to: { opacity: 1, transform: "translateY(0)" },
      },
    ],
    animationTimingFunction: "cubic-bezier(0.2, 0.8, 0.3, 1)",
    animationFillMode: "both",
  },
  laid: {
    animationKeyframes: [
      {
        from: { transform: "translateY(60px) rotate(4.8deg)" },
        "70%": { transform: "translateY(-6px) rotate(-0.8deg)" },
        to: { transform: "none" },
      },
    ],
    animationTimingFunction: "cubic-bezier(0.2, 0.8, 0.3, 1)",
    animationFillMode: "both",
  },
  stamp: {
    animationKeyframes: [
      {
        from: { opacity: 0, transform: "scale(2.4) rotate(-9deg)" },
        "60%": { opacity: 1, transform: "scale(0.93)" },
        to: { opacity: 1, transform: "none" },
      },
    ],
    animationTimingFunction: "cubic-bezier(0.5, 0, 0.8, 0.6)",
    animationFillMode: "both",
  },
  above: {
    animationKeyframes: [
      {
        from: { opacity: 0, transform: "translateY(-6px)" },
        to: { opacity: 1, transform: "translateY(0)" },
      },
    ],
    animationTimingFunction: "cubic-bezier(0.2, 0.8, 0.3, 1)",
    animationFillMode: "both",
  },
});
