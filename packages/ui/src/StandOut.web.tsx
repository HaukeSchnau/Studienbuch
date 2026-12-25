import { View } from "react-native";

import { moves } from "./moves.web.ts";
import type { StandOutProps } from "./StandOut.tsx";
import { standing } from "./standing.ts";
import { useReducedMotion } from "./useReducedMotion.ts";

/** StandOut.tsx on the web, as a CSS transition, so the web loads no Reanimated. */
export function StandOut({ out, children }: StandOutProps) {
  const still = useReducedMotion();
  const { scale, tilt } = standing[out ? "out" : "rest"];

  return (
    <View
      style={[
        { transform: [{ scale }, { rotate: `${String(tilt)}deg` }] },
        still ? null : moves("release"),
      ]}
    >
      {children}
    </View>
  );
}
