import { StyleSheet, View } from "react-native";

import type { DropProps } from "./Drop.tsx";
import { falling, useDrop } from "./useDrop.ts";

export type { Way } from "./Drop.tsx";

/** Drop.tsx on the web, as a CSS animation through React Native for the web. */
export function Drop({ children, style, way = "falls", ...drops }: DropProps) {
  const seen = useDrop(drops);

  return (
    <View
      pointerEvents={drops.falls ? "none" : "auto"}
      style={[style, seen ? [styles.goes, styles[way]] : null]}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  goes: {
    animationDuration: `${String(falling)}ms`,
    animationTimingFunction: "ease-in",
    animationFillMode: "forwards",
  },
  right: {
    animationKeyframes: [{ "100%": { transform: "translate(620px, 60px) rotate(16deg)" } }],
  },
  down: {
    animationKeyframes: [{ "100%": { transform: "translate(60px, 620px) rotate(12deg)" } }],
  },
  falls: {
    animationKeyframes: [
      {
        "0%": { opacity: 1, transform: "none" },
        "25%": { transform: "translate(-40px, -20px) rotate(-8deg)" },
        "60%": { opacity: 1 },
        // On a wide page it is still in sight here.
        "100%": { opacity: 0, transform: "translate(460px, 320px) rotate(38deg)" },
      },
    ],
  },
});
