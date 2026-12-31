import { StyleSheet } from "react-native";
import Animated from "react-native-reanimated";

import { useReducedMotion } from "./useReducedMotion.ts";

/** A light that passes over a surface again and again while it waits for its content. */
export function Shine() {
  const still = useReducedMotion();

  return still ? null : (
    <Animated.View
      style={[
        styles.shine,
        {
          animationName: { from: { left: "-60%" }, to: { left: "130%" } },
          animationDuration: 1500,
          animationIterationCount: "infinite",
          animationTimingFunction: "linear",
        },
      ]}
    />
  );
}

const styles = StyleSheet.create({
  shine: {
    position: "absolute",
    top: "-20%",
    bottom: "-20%",
    width: "30%",
    backgroundColor: "rgba(255, 255, 255, 0.6)",
    transform: [{ rotate: "12deg" }],
    pointerEvents: "none",
  },
});
