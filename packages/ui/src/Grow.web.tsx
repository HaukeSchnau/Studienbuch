import { StyleSheet, View } from "react-native";

import type { GrowProps } from "./Grow.tsx";
import { useReducedMotion } from "./useReducedMotion.ts";

/** Grow.tsx on the web, as a CSS transition through React Native for the web. */
export function Grow({ height, style, children }: GrowProps) {
  const still = useReducedMotion();

  return (
    <View
      style={[style, height === undefined ? null : { height }, still ? null : styles.transition]}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  transition: {
    transitionProperty: "height",
    transitionDuration: "300ms",
    transitionTimingFunction: "ease-in-out",
  },
});
