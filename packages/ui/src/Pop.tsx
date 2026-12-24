import type { ReactNode } from "react";
import Animated, { cubicBezier } from "react-native-reanimated";

import { useReducedMotion } from "./useReducedMotion.ts";

const pop = {
  from: { opacity: 0, transform: [{ scale: 0.7 }] },
  to: { opacity: 1, transform: [{ scale: 1 }] },
} as const;

/** Its children pop up once as they mount, a little past their size. Pop.web.tsx is the same in CSS. */
export function Pop({ children }: { readonly children: ReactNode }) {
  const still = useReducedMotion();

  return (
    <Animated.View
      style={
        still
          ? null
          : {
              animationName: pop,
              animationDuration: 460,
              animationTimingFunction: cubicBezier(0.2, 1.5, 0.4, 1),
              animationFillMode: "both",
            }
      }
    >
      {children}
    </Animated.View>
  );
}
