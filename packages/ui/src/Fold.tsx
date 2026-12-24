import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";

import { useFold } from "./useFold.ts";

export interface FoldProps {
  /** Whether its content has its room. A change springs, to nothing or back. */
  readonly open: boolean;
  /** Grows from nothing as it mounts, as a row that joins a list on screen. */
  readonly arrives?: boolean;
  /** Milliseconds it stays before it closes. It opens at once. */
  readonly closesAfter?: number;
  readonly children: ReactNode;
}

/**
 * A row that gives up its height, such as a homework that is done, so the rows below move up. Take
 * the row out of its list after `foldTime`. With reduced motion it is simply gone, or there.
 */
export function Fold({ open, arrives = false, closesAfter = 0, children }: FoldProps) {
  const { style, onLayout } = useFold(open, arrives, closesAfter);

  return (
    <Animated.View style={[styles.fold, style]}>
      <View onLayout={onLayout}>{children}</View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({ fold: { overflow: "hidden" } });
