import { View } from "react-native";

import { moves } from "./moves.web.ts";
import type { SwellProps } from "./Swell.tsx";
import { useReducedMotion } from "./useReducedMotion.ts";

const land = moves("land");

/** Swell.tsx on the web, as a CSS transition. */
export function Swell({ size, style, children }: SwellProps) {
  const still = useReducedMotion();

  return (
    <View style={[style, { transform: [{ scale: size }] }, still ? null : land]}>{children}</View>
  );
}
