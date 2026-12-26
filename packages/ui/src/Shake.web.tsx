import { StyleSheet, View } from "react-native";

import type { ShakeProps } from "./Shake.tsx";
import { useChanged } from "./useChanged.ts";
import { useReducedMotion } from "./useReducedMotion.ts";

/** Shake.tsx on the web, as a CSS animation through React Native for the web. */
export function Shake({ times, children }: ShakeProps) {
  const still = useReducedMotion();
  // What was asked before it was drawn is over, as where the field moved to another part of its sheet.
  const asked = useChanged(times);

  return (
    <View style={!asked || still ? null : times % 2 === 1 ? styles.odd : styles.even}>
      {children}
    </View>
  );
}

const shaking = (end: string) => ({
  animationKeyframes: [
    {
      "0%": { transform: "none" },
      "25%": { transform: "translateX(-7px)" },
      "50%": { transform: "translateX(6px)" },
      "75%": { transform: "translateX(-3px)" },
      "100%": { transform: end },
    },
  ],
  animationDuration: "300ms",
  animationTimingFunction: "ease-in-out",
});

// The browser plays an animation again only under another name, so odd and even times take turns.
const styles = StyleSheet.create({ odd: shaking("none"), even: shaking("translateX(0)") });
