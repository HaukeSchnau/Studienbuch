import { type CivilTime, DateText } from "@stu/core";
import { Chip, chipRow, Chips, type ChipsProps } from "@stu/ui/Chips";
import { Press } from "@stu/ui/Press";
import { Tokens } from "@stu/ui/Tokens";
import { useRefocus } from "@stu/ui/useRefocus";
import { Keyboard, StyleSheet, View } from "react-native";

import { useCalendarOpen } from "./DateChoice.tsx";

export interface DateChipsProps {
  /** What the date is, for screen readers, such as "Abgabe". */
  readonly label: string;
  /** The days with a word of their own, such as "Morgen". */
  readonly choices: ChipsProps["choices"];
  /** The day from the calendar, once it is none of `choices`. */
  readonly picked: CivilTime.PlainDate | undefined;
  readonly calendar: Calendar;
}

/** Whether the calendar is open, and the button that opens it (`useDateCalendar`). */
export type Calendar = ReturnType<typeof useDateCalendar>;

/** The state of the calendar that "Datum" opens, and its button, which takes the focus back. */
export function useDateCalendar() {
  const { ref, refocus } = useRefocus();

  return { ...useCalendarOpen(), button: ref, refocus };
}

/**
 * A sheet's day as a row of chips: the likely ones by their word, and "Datum", which opens the calendar
 * and then shows the day picked there. The sheet places the calendar.
 */
export function DateChips({ label, choices, picked, calendar }: DateChipsProps) {
  const shown =
    picked === undefined
      ? "Datum"
      : `${DateText.shortWeekday(picked)}\u00A0${DateText.dayMonth(picked, picked)}`;

  return (
    <View style={chipRow}>
      {choices.length === 0 ? null : (
        <Chips
          label={label}
          choices={choices.map(({ onPress, ...choice }) => ({
            ...choice,
            onPress: () => {
              calendar.close();
              onPress();
            },
          }))}
        />
      )}
      <Press
        ref={calendar.button}
        accessibilityRole="button"
        // The name starts with what the button shows, so a voice command that reads it finds it.
        accessibilityLabel={picked === undefined ? "Datum wählen" : `${shown}, Datum wählen`}
        aria-expanded={calendar.open}
        onPress={() => {
          // The calendar needs the keyboard's room.
          Keyboard.dismiss();
          calendar.toggle();
        }}
        style={styles.date}
      >
        <Chip chosen={picked !== undefined}>{shown}</Chip>
      </Press>
    </View>
  );
}

const styles = StyleSheet.create({
  date: { minHeight: Tokens.layout.minTarget, cursor: "pointer" },
});
