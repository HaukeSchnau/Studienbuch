import { View } from "react-native";

import type { FadeProps } from "./Fade.tsx";
import { useReducedMotion } from "./useReducedMotion.ts";

/** Fade.tsx on the web, as a CSS transition, so the web loads no Reanimated. */
export function Fade({ gone, duration, onLayout, style, children }: FadeProps) {
  const still = useReducedMotion();

  return (
    <View
      aria-hidden={gone}
      onLayout={onLayout}
      style={[
        style,
        { opacity: gone ? 0 : 1, pointerEvents: gone ? "none" : "auto" },
        still
          ? null
          : { transitionProperty: "opacity", transitionDuration: `${String(duration)}ms` },
      ]}
    >
      {children}
    </View>
  );
}
