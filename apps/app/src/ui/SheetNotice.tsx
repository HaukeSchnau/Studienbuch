import { Heading } from "@stu/ui/Heading";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { StyleSheet, View } from "react-native";

/** What a fitted sheet says in place of its form, such as that its grade is gone. Its way out is in the foot. */
export function SheetNotice({ title, text }: { readonly title: string; readonly text: string }) {
  const { color } = Theme.useTheme();

  return (
    <View accessibilityLiveRegion="polite" style={styles.notice}>
      <Heading variant="dates">{title}</Heading>
      <Text variant="callout" weight="bold" style={{ color: color.inkSoft }}>
        {text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { gap: Tokens.space.md, paddingTop: Tokens.space.sm },
});
