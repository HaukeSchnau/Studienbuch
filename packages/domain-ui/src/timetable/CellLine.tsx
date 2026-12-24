import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { StyleSheet, View } from "react-native";

import { CellWords } from "./CellWords.ts";

/** A word under a lesson's name: plain, on the yellow note of a change, or on an exam's amber pill. */
export function CellLine({
  line: { kind, text, size },
  height,
  ink,
}: {
  readonly line: CellWords.Line;
  readonly height: number;
  /** The colour of a plain word. */
  readonly ink: string;
}) {
  const { color } = Theme.useTheme();

  if (kind !== "note" && kind !== "exam") {
    return (
      <Text
        variant={kind === "off" ? "lesson" : "lessonRoom"}
        allowFontScaling={false}
        numberOfLines={1}
        style={{ color: kind === "off" ? color.danger : ink, fontSize: size, lineHeight: height }}
      >
        {text}
      </Text>
    );
  }

  return (
    <View
      style={
        kind === "note"
          ? [styles.note, { backgroundColor: color.note }]
          : [styles.exam, { backgroundColor: color.warning, borderColor: color.surface }]
      }
    >
      <Text
        variant="lessonNote"
        allowFontScaling={false}
        numberOfLines={1}
        style={{
          color: kind === "note" ? color.noteInk : color.surface,
          fontSize: size,
          lineHeight: height - 4,
        }}
      >
        {text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  note: {
    paddingHorizontal: CellWords.padding.paper,
    paddingBottom: 1,
    marginTop: 1,
    borderTopLeftRadius: 2,
    borderTopRightRadius: 2,
    borderBottomLeftRadius: 2,
    borderBottomRightRadius: 7,
    transform: [{ rotate: "-3deg" }],
    boxShadow: "0 2px 3px rgba(32, 55, 85, 0.18)",
  },
  // Straight and round, so it never reads as the note of a change.
  exam: {
    marginTop: 1,
    paddingHorizontal: CellWords.padding.paper,
    borderRadius: Tokens.radius.pill,
    borderWidth: CellWords.pillEdge,
  },
});
