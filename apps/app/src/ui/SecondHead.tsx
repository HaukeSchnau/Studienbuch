import { FocusedTitle } from "@stu/ui/FocusedTitle";
import { Heading } from "@stu/ui/Heading";
import { Glyph, type PageAction } from "@stu/ui/PageBar";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

export interface SecondHeadProps {
  /** At the left, such as a subject's sticker. */
  readonly leading?: ReactNode;
  readonly title: string;
  readonly subtitle?: string | undefined;
  readonly action?: PageAction | undefined;
  /** Which press the title takes the focus for (`useSecond`). */
  readonly focuses: number | undefined;
}

/** The head of what stands on a `SecondPage`: smaller than the page's own title beside it. */
export function SecondHead({ leading, title, subtitle, action, focuses }: SecondHeadProps) {
  const { color } = Theme.useTheme();

  const heading = (
    <Heading variant="title1" weight="black" accessibilityRole="header" aria-level={2}>
      {title}
    </Heading>
  );

  return (
    <View style={styles.head}>
      {leading}
      <View style={styles.words}>
        {focuses === undefined ? heading : <FocusedTitle key={focuses}>{heading}</FocusedTitle>}
        {subtitle === undefined ? null : (
          <Text variant="callout" weight="bold" style={{ color: color.inkSoft }}>
            {subtitle}
          </Text>
        )}
      </View>
      {action === undefined ? null : (
        <View style={styles.action}>
          <Glyph {...action} color={color.accent} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", gap: Tokens.space.md },
  words: { flex: 1 },
  // The glyph's drawn edge stands on the margin.
  action: { marginRight: -Tokens.space.md },
});
