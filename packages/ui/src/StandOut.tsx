import type { ReactNode } from "react";
import Animated from "react-native-reanimated";

import { useStandOut } from "./useStandOut.ts";

export interface StandOutProps {
  /** The one that is chosen. It springs to its full size and tilts; the others rest smaller. */
  readonly out: boolean;
  readonly children: ReactNode;
}

/** A sticker in a row to choose from, such as homework's subjects. */
export function StandOut({ out, children }: StandOutProps) {
  return <Animated.View style={useStandOut(out)}>{children}</Animated.View>;
}
