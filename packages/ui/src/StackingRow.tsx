import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { Tokens } from "./Tokens.ts";
import { useLargeText } from "./useLargeText.ts";

export interface StackingRowProps {
  /** The art at the start, such as a subject's marker. */
  readonly lead: ReactNode;
  /** The text between, which wraps. */
  readonly children: ReactNode;
  /** What closes the row, such as a chevron or a grade. */
  readonly trail?: ReactNode;
}

/**
 * A row of art, text and a closing mark. At large text the art and the mark share a first line and
 * the text takes the whole width below them, so a word never breaks across lines for want of room.
 */
export function StackingRow({ lead, children, trail }: StackingRowProps) {
  return useLargeText() ? (
    <View style={styles.stacked}>
      <View style={styles.row}>
        {lead}
        <View style={styles.fill} />
        {trail}
      </View>
      {children}
    </View>
  ) : (
    <View style={styles.row}>
      {lead}
      <View style={styles.fill}>{children}</View>
      {trail}
    </View>
  );
}

const styles = StyleSheet.create({
  stacked: { gap: Tokens.space.sm },
  row: { flexDirection: "row", alignItems: "center", gap: Tokens.space.md },
  fill: { flex: 1, minWidth: 0 },
});
