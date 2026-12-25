import { StyleSheet, View } from "react-native";

import { Press } from "./Press.tsx";
import { Text } from "./Text.tsx";
import { TextWidth } from "./TextWidth.ts";
import { Theme } from "./Theme.ts";
import { Tokens } from "./Tokens.ts";

export interface LinePillProps {
  readonly label: string;
  readonly onPress: () => void;
  /** Whether a keyboard reaches it, which it mustn't while it's hidden. */
  readonly focusable?: boolean;
}

/**
 * A small flat pill behind a line of text, as "Heute" behind the week's name. It stands at the foot of
 * the 44 points a finger gets, so they reach up over the text above and leave what stands below alone.
 */
export function LinePill({ label, onPress, focusable = true }: LinePillProps) {
  const { subject } = Theme.useTheme();

  return (
    <Press accessibilityRole="button" focusable={focusable} onPress={onPress} style={styles.target}>
      <View style={[styles.pill, { backgroundColor: subject.green.cell }]}>
        <Text variant="footnote" weight="bold" style={{ color: subject.green.onCell }}>
          {label}
        </Text>
      </View>
    </Press>
  );
}

const padding = Tokens.space.sm + Tokens.space.xxs;

/** How wide the pill is where the text is `fontScale` times its size. */
export const linePillWidth = (label: string, fontScale: number) =>
  TextWidth.width(label, "700") * Tokens.type.footnote.size * fontScale + 2 * padding;

const styles = StyleSheet.create({
  target: {
    minHeight: 44,
    justifyContent: "flex-end",
    paddingBottom: Tokens.space.xxs,
    cursor: "pointer",
  },
  pill: {
    minHeight: 24,
    justifyContent: "center",
    paddingHorizontal: padding,
    paddingVertical: Tokens.space.xxs,
    borderRadius: Tokens.radius.pill,
  },
});
