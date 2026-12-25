import { View } from "react-native";

import { Springs } from "./Springs.ts";
import type { StretchProps } from "./Stretch.tsx";
import { useReducedMotion } from "./useReducedMotion.ts";

/** Stretch.tsx on the web, as a CSS transition, so the web loads no Reanimated. */
export function Stretch({ left, width, spring, still = false, style, children }: StretchProps) {
  const reduced = useReducedMotion();

  return (
    <View
      style={[
        style,
        { left, width },
        still || reduced ? null : { transitionProperty: "left, width", ...Springs.css(spring) },
      ]}
    >
      {children}
    </View>
  );
}
