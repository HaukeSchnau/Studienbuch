import { Press } from "@stu/ui/Press";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { StyleSheet, View } from "react-native";

import type { WeekItem } from "./WeekItem.ts";

export interface DaySwitchProps {
  readonly days: ReadonlyArray<WeekItem.Day>;
  /** Index into `days`. */
  readonly selected: number;
  readonly onSelect: (index: number) => void;
}

/**
 * The week's days as buttons above the day list, which takes the grid's place at large text sizes
 * (design-language rule 7). The chosen day is green, and its date is the screen's title. Five share a
 * phone's width: at the largest sizes their text shrinks to fit on iOS and Android, and on a very
 * narrow web page they wrap.
 */
export function DaySwitch({ days, selected, onSelect }: DaySwitchProps) {
  const { color } = Theme.useTheme();

  return (
    <View accessibilityRole="tablist" style={styles.row}>
      {days.map((day, index) => {
        const chosen = index === selected;

        return (
          <Press
            key={day.id}
            accessibilityRole="tab"
            accessibilityLabel={`${day.long}, ${String(day.date)}.`}
            aria-selected={chosen}
            gives="cell"
            onPress={() => onSelect(index)}
            style={[styles.day, { backgroundColor: chosen ? color.accent : color.track }]}
          >
            <Text
              variant="headline"
              weight="heavy"
              numberOfLines={1}
              adjustsFontSizeToFit
              style={{ color: chosen ? color.onAccent : color.ink }}
            >
              {day.short}
            </Text>
          </Press>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", gap: Tokens.space.xs + Tokens.space.xxs },
  day: {
    flexGrow: 1,
    flexBasis: "15%",
    minWidth: 28,
    minHeight: Tokens.layout.minTarget,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: Tokens.space.xs,
    borderRadius: Tokens.radius.field,
    cursor: "pointer",
  },
});
