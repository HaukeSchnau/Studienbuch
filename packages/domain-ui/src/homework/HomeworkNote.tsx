import { Press } from "@stu/ui/Press";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { StyleSheet, View } from "react-native";
import { Text } from "@stu/ui/Text";

import { HomeworkSheet, LaidDown, SheetText, SheetTitle } from "./HomeworkSheet.tsx";

export interface HomeworkNoteProps {
  readonly title: string;
  readonly text: string;
  /** Where to go from here. */
  readonly way?: { readonly label: string; readonly onPress: () => void };
}

/** The sheet of a homework that can't be shown, with the reason on it. */
export function HomeworkNote({ title, text, way }: HomeworkNoteProps) {
  return (
    <LaidDown>
      <HomeworkSheet height={300}>
        <View accessibilityLiveRegion="polite">
          <SheetTitle>{title}</SheetTitle>
          <Reason text={text} />
        </View>
        {way === undefined ? null : <Way {...way} />}
      </HomeworkSheet>
    </LaidDown>
  );
}

function Reason({ text }: { readonly text: string }) {
  const { color } = Theme.useTheme();

  return <SheetText color={color.paperInk}>{text}</SheetText>;
}

function Way({ label, onPress }: NonNullable<HomeworkNoteProps["way"]>) {
  const { color } = Theme.useTheme();

  return (
    <Press accessibilityRole="button" onPress={onPress} style={styles.way}>
      <Text variant="body" weight="heavy" style={[styles.word, { color: color.paperInk }]}>
        {label}
      </Text>
    </Press>
  );
}

const styles = StyleSheet.create({
  way: {
    alignSelf: "flex-start",
    justifyContent: "center",
    minHeight: Tokens.layout.minTarget,
    marginTop: Tokens.space.md,
    borderRadius: Tokens.radius.cell,
    cursor: "pointer",
  },
  word: { textDecorationLine: "underline" },
});
