import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { useReducedMotion } from "./useReducedMotion.ts";

/** Pop.tsx on the web, as a CSS animation through React Native for the web. */
export function Pop({ children }: { readonly children: ReactNode }) {
  const still = useReducedMotion();

  return <View style={still ? null : styles.pop}>{children}</View>;
}

const styles = StyleSheet.create({
  pop: {
    animationKeyframes: [
      { from: { opacity: 0, transform: "scale(0.7)" }, to: { opacity: 1, transform: "scale(1)" } },
    ],
    animationDuration: "460ms",
    animationTimingFunction: "cubic-bezier(0.2, 1.5, 0.4, 1)",
    animationFillMode: "both",
  },
});
