import type { ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import Animated from "react-native-reanimated";

import { useSwell } from "./useSwell.ts";

export interface SwellProps {
  /** Its scale. A change springs a little past it and back. */
  readonly size: number;
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactNode;
}

/** What grows as it is taken, such as a subject's sticker, or its tick from nothing. Swell.web.tsx is the web's. */
export function Swell({ size, style, children }: SwellProps) {
  return <Animated.View style={[style, useSwell(size)]}>{children}</Animated.View>;
}
