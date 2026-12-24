import type { CivilTime } from "@stu/core";
import type { HomeworkItem } from "@stu/domain-ui/homework/HomeworkItem";
import { HomeworkLine } from "@stu/domain-ui/homework/HomeworkLine";
import { useHomeworkList } from "@stu/domain-ui/homework/useHomeworkList";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

/**
 * The app's homework on its blue, to tick or swipe off as on the Übersicht, with the sync status as
 * a line under the title. The rows are the app's own; they open no page here. The caller owns the
 * state.
 */
export function HomeworkCard({
  homework,
  today,
  status,
  onToggle,
}: {
  readonly homework: ReadonlyArray<HomeworkItem.Source>;
  readonly today: CivilTime.PlainDate;
  /** The sync status line, such as "Kein Netz". */
  readonly status: ReactNode;
  readonly onToggle: (id: string) => void;
}) {
  const { color } = Theme.useTheme();

  const { lines, next, layer, onTick, onPass } = useHomeworkList({
    homework,
    today,
    scope: "open",
    onToggle,
    // A page has no haptics.
    onFeel: () => undefined,
  });

  return (
    <View style={[styles.card, { backgroundColor: color.panel }]}>
      <View style={styles.header}>
        <Text variant="title2" weight="black" style={styles.white}>
          Hausaufgaben
        </Text>
        <View accessibilityLiveRegion="polite" style={styles.status}>
          {status}
        </View>
      </View>
      {lines.map(({ key, line, motion }) => (
        <HomeworkLine
          key={key}
          lineKey={key}
          line={line}
          motion={motion}
          today={today}
          headed={false}
          evening={false}
          next={key === next}
          onTick={onTick}
          onPass={onPass}
        />
      ))}
      {layer}
    </View>
  );
}

const styles = StyleSheet.create({
  // Clipped, so a row that is swiped stays inside the round corners.
  card: {
    borderRadius: Tokens.radius.card,
    overflow: "hidden",
    paddingBottom: Tokens.space.lg,
    minHeight: 290,
  },
  header: {
    paddingTop: Tokens.space.lg,
    paddingBottom: Tokens.space.sm,
    paddingHorizontal: Tokens.layout.margin,
    gap: Tokens.space.xs,
  },
  status: { flexDirection: "row", alignItems: "center", gap: Tokens.space.sm },
  white: { color: "#FFFFFF" },
});
