import type { ReactNode } from "react";
import { StyleSheet, View, type ViewStyle } from "react-native";

/**
 * A word with a line `by` points thick through it, or as it is without. React Native paints
 * Android's own line-through at under a point, which is lost in bold text on the green.
 */
export function Struck({
  by,
  color,
  hidden = false,
  style,
  children,
}: {
  readonly by: number | undefined;
  readonly color: string;
  /** From a screen reader. */
  readonly hidden?: boolean;
  readonly style?: ViewStyle;
  readonly children: ReactNode;
}) {
  return (
    <View aria-hidden={hidden} style={[styles.word, style]}>
      {children}
      {by === undefined ? null : (
        <View style={[styles.strike, { height: by, marginTop: -by / 2, backgroundColor: color }]} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  word: { maxWidth: "100%" },
  // Over the middle of Nunito's small letters.
  strike: { position: "absolute", left: 0, right: 0, top: "56%" },
});
