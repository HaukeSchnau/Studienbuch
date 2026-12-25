import { type CivilTime, DateText } from "@stu/core";
import { Checkable } from "@stu/ui/Checkable";
import { Press } from "@stu/ui/Press";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useRefocus } from "@stu/ui/useRefocus";
import { Keyboard, StyleSheet, useWindowDimensions, View } from "react-native";

import { useCalendarOpen } from "./DateChoice.tsx";

export interface DateChipsProps {
  /** What the date is, for screen readers, such as "Abgabe". */
  readonly label: string;
  /** The days with a word of their own, such as "Morgen". */
  readonly choices: ReadonlyArray<{
    readonly label: string;
    readonly chosen: boolean;
    readonly onPress: () => void;
  }>;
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
      : `${DateText.shortWeekday(picked)} ${DateText.dayMonth(picked, picked)}`;

  return (
    <View style={styles.row}>
      {choices.length === 0 ? null : (
        <View accessibilityRole="radiogroup" aria-label={label} style={styles.row}>
          {choices.map(({ label: word, chosen, onPress }) => (
            <Checkable
              key={word}
              kind="radio"
              checked={chosen}
              onPress={() => {
                calendar.close();
                onPress();
              }}
            >
              <Pill chosen={chosen}>{word}</Pill>
            </Checkable>
          ))}
        </View>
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
        <Pill chosen={picked !== undefined}>{shown}</Pill>
      </Press>
    </View>
  );
}

function Pill({ chosen, children }: { readonly chosen: boolean; readonly children: string }) {
  const { color } = Theme.useTheme();
  const narrow = useWindowDimensions().width < Tokens.layout.phoneWidth;

  return (
    <View
      style={[
        styles.pill,
        narrow ? styles.narrow : null,
        { backgroundColor: chosen ? color.chosen : color.sheetField },
      ]}
    >
      <Text
        variant="subhead"
        weight="heavy"
        style={[styles.label, narrow ? styles.smaller : null, chosen ? styles.white : null]}
      >
        {children}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", gap: Tokens.space.xs + Tokens.space.xxs },
  date: { minHeight: Tokens.layout.minTarget, cursor: "pointer" },
  pill: {
    flexGrow: 1,
    minHeight: Tokens.layout.minTarget,
    justifyContent: "center",
    paddingHorizontal: Tokens.space.md,
    borderRadius: Tokens.radius.pill,
  },
  // So all three stand in one row on a phone of 360 points.
  narrow: { paddingHorizontal: Tokens.space.sm },
  label: { fontSize: 14.5 },
  smaller: { fontSize: 13.5 },
  white: { color: "#FFFFFF" },
});
