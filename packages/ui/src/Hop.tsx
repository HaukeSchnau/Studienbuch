import type { ReactNode } from "react";
import Animated from "react-native-reanimated";

import { useReducedMotion } from "./useReducedMotion.ts";

export interface HopProps {
  /** It hops once when this turns true, or as it mounts with it. */
  readonly hops: boolean;
  readonly children: ReactNode;
}

const hop = {
  "0%": { transform: [{ translateY: 0 }, { rotate: "0deg" }, { scale: 1 }] },
  "33%": { transform: [{ translateY: -14 }, { rotate: "-14deg" }, { scale: 1.12 }] },
  "66%": { transform: [{ translateY: 0 }, { rotate: "8deg" }, { scale: 1 }] },
  "100%": { transform: [{ translateY: 0 }, { rotate: "0deg" }, { scale: 1 }] },
} as const;

/** A sticker that hops for joy, such as a homework's when it is done. Hop.web.tsx is the same in CSS. */
export function Hop({ hops, children }: HopProps) {
  const still = useReducedMotion();

  return (
    <Animated.View
      style={
        hops && !still
          ? { animationName: hop, animationDuration: 560, animationTimingFunction: "ease-in-out" }
          : null
      }
    >
      {children}
    </Animated.View>
  );
}
