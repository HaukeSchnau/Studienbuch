import type { ReactNode } from "react";
import { type StyleProp, StyleSheet, View, type ViewStyle } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated from "react-native-reanimated";

import { useSwipeRow } from "./useSwipeRow.ts";

export interface SwipeRowProps {
  /** What shows where the row was, such as "Erledigt" on a darker band. */
  readonly under: ReactNode;
  /** The finger passed the point that counts, or went back before it. */
  readonly onPass: (past: boolean) => void;
  /** The finger let go past that point. */
  readonly onSwipe: () => void;
  /** No swipe, as for a row that is done already. */
  readonly disabled?: boolean;
  /** The row's own look. It needs a background, since `under` lies below it. */
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactNode;
}

/**
 * A row that follows a swipe to the right and springs back when the finger lets go. Up and down stay
 * with the list around it. Give the row a button that does the same: a swipe alone leaves out
 * keyboards and screen readers.
 */
export function SwipeRow({
  under,
  onPass,
  onSwipe,
  disabled = false,
  style,
  children,
}: SwipeRowProps) {
  const { pan, row, band } = useSwipeRow({ onPass, onSwipe, disabled });

  return (
    <GestureDetector gesture={pan}>
      <View>
        <Animated.View aria-hidden pointerEvents="none" style={[StyleSheet.absoluteFill, band]}>
          {under}
        </Animated.View>
        <Animated.View style={[style, row]}>{children}</Animated.View>
      </View>
    </GestureDetector>
  );
}
