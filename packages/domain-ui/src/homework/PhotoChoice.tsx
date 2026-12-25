import { Icon } from "@stu/ui/Icon";
import { Press } from "@stu/ui/Press";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { StyleSheet, View } from "react-native";

import { HomeworkPhoto } from "./HomeworkPhoto.ts";

export interface PhotoChoiceProps {
  /** The browser's own dialog, which on a phone offers its camera too. */
  readonly onChoose: () => void;
  /** The phone's camera app may keep a copy of its own, which the student should know. */
  readonly ownCopy: boolean;
}

/** Where a new photo comes from, folded out in the sheet itself, below legal's sentence. */
export function PhotoChoice({ onChoose, ownCopy }: PhotoChoiceProps) {
  const { color } = Theme.useTheme();

  return (
    <View style={styles.choice}>
      <View style={styles.words}>
        <Text variant="callout" weight="bold">
          {HomeworkPhoto.sentences.onlyTasks}
        </Text>
        {ownCopy ? <Text variant="callout">{HomeworkPhoto.sentences.ownCopy}</Text> : null}
      </View>
      <Press
        accessibilityRole="button"
        onPress={onChoose}
        style={[styles.source, { backgroundColor: color.actionTint }]}
      >
        <Icon name="photo" color={color.accent} size={30} />
        <Text variant="headline" weight="heavy" style={styles.word}>
          Foto auswählen
        </Text>
      </Press>
    </View>
  );
}

const styles = StyleSheet.create({
  choice: { gap: Tokens.space.md },
  words: { gap: Tokens.space.xs },
  source: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: Tokens.space.md,
    minHeight: 72,
    paddingVertical: Tokens.space.sm,
    paddingHorizontal: Tokens.space.lg,
    borderRadius: Tokens.radius.card,
    cursor: "pointer",
  },
  word: { flexShrink: 1 },
});
