import type { ReactNode } from "react";
import Animated from "react-native-reanimated";

import { useChanged } from "./useChanged.ts";
import { useReducedMotion } from "./useReducedMotion.ts";

export interface ShakeProps {
  /** How often it was asked to shake. It shakes once each time this grows. */
  readonly times: number;
  readonly children: ReactNode;
}

const shaking = (end: number) => ({
  "0%": { transform: [{ translateX: 0 }] },
  "25%": { transform: [{ translateX: -7 }] },
  "50%": { transform: [{ translateX: 6 }] },
  "75%": { transform: [{ translateX: -3 }] },
  "100%": { transform: [{ translateX: end }] },
});

// An animation plays again only under another name, so odd and even times take turns.
const odd = shaking(0);
const even = shaking(0.01);

/**
 * A field that shakes its head: it is still empty, and the button needs it. With reduced motion it
 * stays still, so the caller also moves the focus there. Shake.web.tsx is the same in CSS.
 */
export function Shake({ times, children }: ShakeProps) {
  const still = useReducedMotion();
  // What was asked before it was drawn is over, as where the field moved to another part of its sheet.
  const asked = useChanged(times);

  return (
    <Animated.View
      style={
        !asked || still
          ? null
          : {
              animationName: times % 2 === 1 ? odd : even,
              animationDuration: 300,
              animationTimingFunction: "ease-in-out",
            }
      }
    >
      {children}
    </Animated.View>
  );
}
