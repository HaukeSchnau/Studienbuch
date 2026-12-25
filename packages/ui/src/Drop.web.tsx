import { StyleSheet, View } from "react-native";

import type { DropProps } from "./Drop.tsx";
import { falling, useDrop } from "./useDrop.ts";

/** Drop.tsx on the web, as a CSS animation through React Native for the web. */
export function Drop({ style, children, ...drops }: DropProps) {
  const seen = useDrop(drops);
  const { way = "aside", delay = 0 } = drops;

  return (
    <View
      pointerEvents={drops.falls ? "none" : "auto"}
      style={[style, seen ? [ways[way], { animationDelay: `${String(delay)}ms` }] : null]}
    >
      {children}
    </View>
  );
}

const goes = (way: keyof typeof falling) =>
  ({
    animationDuration: `${String(falling[way])}ms`,
    animationTimingFunction: "ease-in",
    animationFillMode: "forwards",
  }) as const;

const ways = StyleSheet.create({
  aside: {
    ...goes("aside"),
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
  down: {
    ...goes("down"),
    animationKeyframes: [
      {
        "0%": { opacity: 1, transform: "none" },
        "30%": { transform: "translate(0px, -24px) rotate(-14deg)" },
        "75%": { opacity: 1 },
        // On a tall screen it is still in sight here.
        "100%": { opacity: 0, transform: "translate(40px, 460px) rotate(70deg)" },
      },
    ],
  },
  away: {
    ...goes("away"),
    animationKeyframes: [{ "0%": { opacity: 1 }, "100%": { opacity: 0 } }],
  },
});
