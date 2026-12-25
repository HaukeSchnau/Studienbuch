import { StyleSheet, View } from "react-native";

import type { DropProps } from "./Drop.tsx";
import { falling, useDrop } from "./useDrop.ts";

/** Drop.tsx on the web, as a CSS animation through React Native for the web. */
export function Drop({ children, style, ...drops }: DropProps) {
  const seen = useDrop(drops);

  return (
    <View pointerEvents={drops.falls ? "none" : "auto"} style={[style, seen ? styles.drop : null]}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  drop: {
    animationKeyframes: [
      {
        "0%": { opacity: 1, transform: "none" },
        "25%": { transform: "translate(-40px, -20px) rotate(-8deg)" },
        "60%": { opacity: 1 },
        // On a wide page it is still in sight here.
        "100%": { opacity: 0, transform: "translate(460px, 320px) rotate(38deg)" },
      },
    ],
    animationDuration: `${String(falling)}ms`,
    animationTimingFunction: "ease-in",
    animationFillMode: "forwards",
  },
});
