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
 * (design-language rule 7). The chosen day is green. Five chips share a phone's width, so their
 * text is a step smaller than the list's. At the largest sizes it shrinks to fit on iOS and Android,
 * and on a very narrow web page the chips wrap, rather than break a date between letters.
 */
export function DaySwitch({ days, selected, onSelect }: DaySwitchProps) {
  const { color, elevation } = Theme.useTheme();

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
            onPress={() => onSelect(index)}
            style={({ pressed }) => [
              styles.day,
              {
                backgroundColor: chosen ? color.accent : color.surface,
                borderColor: color.cardEdge,
                boxShadow: elevation.card,
              },
              pressed ? styles.pressed : null,
            ]}
          >
            <Text
              variant="subhead"
              numberOfLines={1}
              adjustsFontSizeToFit
              style={{ color: chosen ? color.onAccent : color.inkSoft }}
            >
              {day.short}
            </Text>
            <Text
              variant="headline"
              weight="bold"
              numberOfLines={1}
              adjustsFontSizeToFit
              style={{ color: chosen ? color.onAccent : color.ink }}
            >
              {`${String(day.date)}.`}
            </Text>
          </Press>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", gap: Tokens.space.xs },
  // Five to a row while each keeps room for "10." in its type, else fewer rows wrap.
  day: {
    flexGrow: 1,
    flexBasis: "15%",
    minWidth: 28,
    minHeight: Tokens.layout.minTarget,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: Tokens.space.xs,
    borderRadius: 14,
    borderWidth: 1,
    cursor: "pointer",
  },
  pressed: { opacity: 0.8 },
});
