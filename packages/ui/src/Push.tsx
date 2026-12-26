import type { ReactNode } from "react";
import { GestureDetector } from "react-native-gesture-handler";
import Animated from "react-native-reanimated";

import { type Swipe, useSwipeRow } from "./useSwipeRow.ts";

export interface PushProps extends Swipe {
  readonly children: ReactNode;
}

/**
 * Something lying on the screen, such as a homework's sheet, that a finger pushes to the right: it
 * follows, turning a little, and springs back when the finger lets go. Up and down stay with the page.
 * Give it a button that does the same, as `SwipeRow` has.
 */
export function Push({ children, ...swipe }: PushProps) {
  const { pan, row } = useSwipeRow(swipe);

  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={row}>{children}</Animated.View>
    </GestureDetector>
  );
}
