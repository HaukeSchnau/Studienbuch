import { StyleSheet, View, type ViewProps } from "react-native";

import { OnPaper, type OnPaperProps } from "./OnPaper.tsx";
import { Theme } from "./Theme.ts";
import { Tokens } from "./Tokens.ts";

/**
 * Yellow paper on the page: something needs the student, such as an entry that was refused. What
 * stands on it takes `color.noteInk`.
 */
export function Note({ style, ...props }: ViewProps) {
  const { color } = Theme.useTheme();

  return (
    <View
      style={[notePaper, { backgroundColor: color.note, paddingVertical: Tokens.space.md }, style]}
      {...props}
    />
  );
}

/** The same paper in white: something to look at, which asks nothing of the student. */
export function PlainNote({ style, children }: OnPaperProps) {
  const { color } = Theme.useTheme();

  return (
    <OnPaper style={[notePaper, styles.plain, { backgroundColor: color.paper }, style]}>
      {children}
    </OnPaper>
  );
}

const styles = StyleSheet.create({
  plain: {
    paddingVertical: Tokens.space.md,
    boxShadow: "0 1px 0 rgba(32, 55, 85, 0.08), 0 8px 18px -8px rgba(32, 55, 85, 0.28)",
  },
});

/**
 * The note's outline, for one that is pressed as a whole. It reaches past the margin on both sides,
 * so what stands on it keeps the page's left edge.
 */
export const { paper: notePaper } = StyleSheet.create({
  paper: {
    marginHorizontal: -Tokens.space.md,
    paddingHorizontal: Tokens.space.md,
    borderRadius: 3,
    borderBottomRightRadius: 16,
  },
});
