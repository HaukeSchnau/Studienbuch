import { StyleSheet, View, type ViewProps } from "react-native";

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
