import { View } from "react-native";

import type { GlideProps } from "./Glide.tsx";
import { moves } from "./moves.web.ts";
import { useReducedMotion } from "./useReducedMotion.ts";

/** Glide.tsx on the web, as a CSS transition, so the web loads no Reanimated. */
export function Glide({ x = 0, y = 0, spring, delay = 0, style, children }: GlideProps) {
  const still = useReducedMotion();

  return (
    <View
      style={[
        style,
        { transform: [{ translateX: x }, { translateY: y }] },
        still ? null : [moves(spring), { transitionDelay: `${String(delay)}ms` }],
      ]}
    >
      {children}
    </View>
  );
}
