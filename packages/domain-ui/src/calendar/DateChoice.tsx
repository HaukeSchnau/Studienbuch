import type { CivilTime } from "@stu/core";
import { Icon } from "@stu/ui/Icon";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useRefocus } from "@stu/ui/useRefocus";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { DateText } from "./DateText.ts";
import { MonthPicker } from "./MonthPicker.tsx";
import type { Pickable } from "./Pickable.ts";

export interface DateChoiceProps {
  /** What the date is, such as "Abgabetermin". */
  readonly label: string;
  readonly value: CivilTime.PlainDate | null;
  readonly onChange: (date: CivilTime.PlainDate) => void;
  readonly days: Pickable.Days;
  readonly today: CivilTime.PlainDate;
}

/**
 * A sheet's date, as legacy's button showed it, with the month's calendar under it while it is
 * open. A picked day closes the calendar.
 */
export function DateChoice({ label, value, onChange, days, today }: DateChoiceProps) {
  const { color } = Theme.useTheme();
  const calendar = useCalendarOpen();
  const { ref: dateButton, refocus: backToDate } = useRefocus();

  return (
    <View style={[styles.part, { borderColor: color.hairline }]}>
      <View style={styles.row}>
        <Text variant="callout">{`${label}:`}</Text>
        <Pressable
          ref={dateButton}
          accessibilityRole="button"
          // The name starts with what the button shows, so a voice command that reads it finds it.
          accessibilityLabel={`${value === null ? "Datum wählen" : short(value)}, ${label}`}
          aria-expanded={calendar.open}
          onPress={calendar.toggle}
          style={({ pressed }) => [
            styles.date,
            { borderColor: color.accent },
            pressed ? styles.pressed : null,
          ]}
        >
          <Icon name="calendar" color={color.accent} size={20} />
          <Text variant="callout" weight="bold" style={{ color: color.accent }}>
            {value === null ? "Datum wählen" : short(value)}
          </Text>
        </Pressable>
      </View>
      {calendar.open ? (
        <MonthPicker
          value={value}
          onChange={(date) => {
            onChange(date);
            // The picked day unmounts with the calendar, and its focus would fall to the page.
            backToDate();
            calendar.close();
          }}
          days={days}
          today={today}
        />
      ) : null}
    </View>
  );
}

/** Whether the calendar shows. It starts closed, as legacy's button did. */
export function useCalendarOpen() {
  const [open, setOpen] = useState(false);

  return { open, toggle: () => setOpen(!open), close: () => setOpen(false) };
}

/** "Fr, 20.11.2026", as legacy's button showed the date. */
const short = (date: CivilTime.PlainDate) =>
  `${DateText.shortWeekday(date)}, ${String(date.day).padStart(2, "0")}.${String(date.month).padStart(2, "0")}.${String(date.year)}`;

const styles = StyleSheet.create({
  part: { gap: Tokens.space.sm, borderTopWidth: 1, paddingTop: Tokens.space.md },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: Tokens.space.md },
  date: {
    flexDirection: "row",
    alignItems: "center",
    gap: Tokens.space.sm,
    minHeight: Tokens.layout.minTarget,
    borderWidth: 1.5,
    borderRadius: Tokens.radius.pill,
    paddingHorizontal: Tokens.space.lg,
    cursor: "pointer",
  },
  pressed: { opacity: 0.7 },
});
