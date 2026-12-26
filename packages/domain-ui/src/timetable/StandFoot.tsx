import { Icon } from "@stu/ui/Icon";
import { Press } from "@stu/ui/Press";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { StyleSheet, View } from "react-native";

import { AgendaItem } from "./AgendaItem.ts";

/** The old Stand in amber at the foot of the card it qualifies: the day's lessons, or the week. */
export function StandFoot({ stand }: { readonly stand: AgendaItem.Stand }) {
  const { color } = Theme.useTheme();

  return (
    <View
      accessible
      accessibilityLiveRegion="polite"
      style={[styles.stand, { backgroundColor: color.warningTint }]}
    >
      <Icon name="clock" color={color.warning} size={18} />
      <View style={styles.grow}>
        <Text variant="footnote" weight="bold" style={{ color: color.warning }}>
          {stand.title}
        </Text>
        <Text variant="footnote" style={{ color: color.ink }}>
          {stand.hint}
        </Text>
      </View>
    </View>
  );
}

/** The old Stand on the canvas under a day without a card, in one quiet line or two. */
export function StandLine({ stand }: { readonly stand: AgendaItem.Stand }) {
  return <QuietLine text={`${stand.title}. ${stand.hint}`} />;
}

/** `AgendaItem.lastCourses` on the canvas under a day, a button where it asks for an answer. */
export function CoursesLine({
  line,
  onAnswer,
}: {
  readonly line: AgendaItem.CourseLine;
  readonly onAnswer: ((termId: string) => void) | undefined;
}) {
  const { color } = Theme.useTheme();
  const onPress = AgendaItem.opens(line, onAnswer);

  return onPress === undefined ? (
    <QuietLine text={line.text} />
  ) : (
    <Press
      accessibilityRole="button"
      accessibilityLabel={line.text}
      onPress={onPress}
      style={[styles.line, styles.opens]}
    >
      <QuietWords text={line.text} />
      <View style={styles.end}>
        <Icon name="chevron" color={color.warning} size={18} />
      </View>
    </Press>
  );
}

/** What qualifies a day's lessons, on the canvas under them. */
function QuietLine({ text }: { readonly text: string }) {
  return (
    <View accessible accessibilityLiveRegion="polite" style={styles.line}>
      <QuietWords text={text} />
    </View>
  );
}

function QuietWords({ text }: { readonly text: string }) {
  const { color } = Theme.useTheme();

  return (
    <>
      <Icon name="clock" color={color.warning} size={18} />
      <Text variant="footnote" weight="bold" style={[styles.grow, { color: color.warning }]}>
        {text}
      </Text>
    </>
  );
}

const styles = StyleSheet.create({
  line: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: Tokens.space.sm,
    paddingTop: Tokens.space.sm,
  },
  opens: { minHeight: Tokens.layout.minTarget, cursor: "pointer" },
  end: { alignSelf: "center" },
  stand: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: Tokens.space.sm,
    paddingHorizontal: Tokens.layout.cardPadding,
    paddingTop: Tokens.space.sm,
    paddingBottom: Tokens.space.md,
  },
  grow: { flex: 1 },
});
