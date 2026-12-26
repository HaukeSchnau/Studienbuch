import { StyleSheet, View } from "react-native";

import { useReducedMotion } from "./useReducedMotion.ts";

/** Shine.tsx on the web, as a CSS animation. */
export function Shine() {
  return useReducedMotion() ? null : <View style={styles.shine} />;
}

const styles = StyleSheet.create({
  shine: {
    position: "absolute",
    top: "-20%",
    bottom: "-20%",
    left: 0,
    width: "30%",
    backgroundColor: "rgba(255, 255, 255, 0.6)",
    pointerEvents: "none",
    animationKeyframes: [
      {
        from: { transform: "translateX(-200%) rotate(12deg)" },
        to: { transform: "translateX(430%) rotate(12deg)" },
      },
    ],
    animationDuration: "1500ms",
    animationIterationCount: "infinite",
    animationTimingFunction: "linear",
  },
});
