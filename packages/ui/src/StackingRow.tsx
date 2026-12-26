import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { Tokens } from "./Tokens.ts";
import { useLargeFont, useLargeText } from "./useLargeText.ts";

export interface StackingRowProps {
  /** The art at the start, such as a subject's marker. */
  readonly lead: ReactNode;
  /** The text between, which wraps. */
  readonly children: ReactNode;
  /** What closes the row, such as a chevron or a grade. */
  readonly trail?: ReactNode;
  /** Its words fit beside the art in the narrowest window too, so only large text stacks it. */
  readonly fitsNarrow?: boolean;
}

/**
 * A row of art, text and a closing mark. At large text the art and the mark share a first line and
 * the text takes the whole width below them, so a word never breaks across lines for want of room.
 * The art and the mark stay mounted when the text size changes, so a focused button keeps focus.
 */
export function StackingRow({ lead, children, trail, fitsNarrow = false }: StackingRowProps) {
  const largeText = useLargeText();
  const largeFont = useLargeFont();
  const large = fitsNarrow ? largeFont : largeText;

  return (
    <View style={large ? styles.stacked : null}>
      <View style={styles.row}>
        {lead}
        <View style={styles.fill}>{large ? null : children}</View>
        {trail}
      </View>
      {large ? children : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stacked: { gap: Tokens.space.sm },
  row: { flexDirection: "row", alignItems: "center", gap: Tokens.space.md },
  fill: { flex: 1, minWidth: 0 },
});
