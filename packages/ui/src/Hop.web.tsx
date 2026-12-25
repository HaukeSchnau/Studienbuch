import { StyleSheet, View } from "react-native";

import type { HopProps } from "./Hop.tsx";
import { useReducedMotion } from "./useReducedMotion.ts";

/** Hop.tsx on the web, as a CSS animation through React Native for the web. */
export function Hop({ hops, children }: HopProps) {
  const still = useReducedMotion();

  return <View style={hops && !still ? styles.hop : null}>{children}</View>;
}

const styles = StyleSheet.create({
  hop: {
    animationKeyframes: [
      {
        "0%": { transform: "none" },
        "33%": { transform: "translateY(-14px) rotate(-14deg) scale(1.12)" },
        "66%": { transform: "translateY(0) rotate(8deg)" },
        "100%": { transform: "none" },
      },
    ],
    animationDuration: "560ms",
    animationTimingFunction: "ease-in-out",
  },
});
