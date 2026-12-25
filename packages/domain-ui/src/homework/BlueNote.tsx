import { Text } from "@stu/ui/Text";
import { Tokens } from "@stu/ui/Tokens";
import { StyleSheet, View } from "react-native";

/** Two sentences on homework's blue, in place of its rows. */
export function BlueNote({ title, text }: { readonly title: string; readonly text: string }) {
  return (
    <View accessibilityLiveRegion="polite" style={styles.note}>
      <Text variant="headline" weight="heavy" style={styles.white}>
        {title}
      </Text>
      <Text variant="subhead" weight="bold" style={styles.white}>
        {text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  note: {
    gap: Tokens.space.xxs,
    paddingVertical: Tokens.space.lg,
    paddingHorizontal: Tokens.layout.margin,
  },
  white: { color: "#FFFFFF" },
});
