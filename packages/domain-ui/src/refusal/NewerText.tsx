import { Link } from "@stu/ui/Link";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { StyleSheet, View } from "react-native";

export interface NewerTextProps {
  /** What the entry's field holds by now, which saving would replace. */
  readonly text: string;
  readonly onTake: () => void;
  readonly onKeep: () => void;
}

/** Above a field the student typed in, when another device changed its text meanwhile. */
export function NewerText({ text, onTake, onKeep }: NewerTextProps) {
  const { color } = Theme.useTheme();

  return (
    // An edge alone: with a fill it would look like one more of the new sheets' fields.
    <View accessibilityLiveRegion="polite" style={[styles.box, { borderColor: color.hairline }]}>
      <Text variant="subhead" weight="bold">
        Auf einem anderen Gerät steht hier inzwischen:
      </Text>
      <Text variant="callout" selectable>
        {text}
      </Text>
      <View style={styles.actions}>
        <Link label="Den anderen Text nehmen" onPress={onTake} />
        <Link label="So lassen" onPress={onKeep} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    borderWidth: 1,
    borderRadius: Tokens.radius.cell,
    padding: Tokens.space.md,
    gap: Tokens.space.xs,
  },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: Tokens.space.lg },
});
