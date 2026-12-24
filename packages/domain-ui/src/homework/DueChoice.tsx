import { CivilTime, DateText } from "@stu/core";
import { Checkable } from "@stu/ui/Checkable";
import { Press } from "@stu/ui/Press";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useFocusOnMount } from "@stu/ui/useFocusOnMount";
import { useRefocus } from "@stu/ui/useRefocus";
import { Keyboard, StyleSheet, useWindowDimensions, View } from "react-native";

import { useCalendarOpen } from "../calendar/DateChoice.tsx";
import { MonthPicker } from "../calendar/MonthPicker.tsx";
import type { Pickable } from "../calendar/Pickable.ts";

export interface DueChoiceProps {
  readonly value: CivilTime.PlainDate | null;
  /**
   * The chosen subject's next lesson, `undefined` where the school has published none. `"any"` before a
   * subject is chosen, which then decides it.
   */
  readonly next: CivilTime.PlainDate | "any" | undefined;
  readonly onNext: () => void;
  readonly onChange: (date: CivilTime.PlainDate) => void;
  readonly today: CivilTime.PlainDate;
  readonly calendar: Calendar;
}

/** Whether the calendar is open, which `useHomeworkForm` keeps for the button and the calendar. */
export type Calendar = ReturnType<typeof useDueCalendar>;

/** The calendar's state, and the button that opens it, which takes the focus back. */
export function useDueCalendar() {
  const { ref, refocus } = useRefocus();

  return { ...useCalendarOpen(), button: ref, refocus };
}

/**
 * The month to pick a due date from. In a sheet's content it stands above the choices in the foot, so
 * they stay under the thumb, and takes the focus, as it then comes before the button that opened it.
 */
export function DueCalendar({
  value,
  onChange,
  days,
  today,
  calendar,
}: Pick<DueChoiceProps, "value" | "onChange" | "today" | "calendar"> & {
  /** The due dates the calendar offers. */
  readonly days: Pickable.Days;
}) {
  const focus = useFocusOnMount();

  return (
    <View ref={focus} tabIndex={-1} role="group" aria-label="Datum wählen" style={styles.calendar}>
      <MonthPicker
        value={value}
        onChange={(date) => {
          onChange(date);
          // The picked day unmounts with the calendar, and its focus would fall to the page.
          calendar.refocus();
          calendar.close();
        }}
        days={days}
        today={today}
      />
    </View>
  );
}

/**
 * When a homework is due: in the subject's next lesson, tomorrow, or on a day from the calendar that
 * "Datum" opens (`DueCalendar`). What is chosen follows from the date alone.
 */
export function DueChoice({ value, next, onNext, onChange, today, calendar }: DueChoiceProps) {
  const tomorrow = CivilTime.addDays(today, 1);

  const is = (date: CivilTime.PlainDate) => value !== null && CivilTime.order(value, date) === 0;

  const choices = [
    ...(next === undefined
      ? []
      : next === "any"
        ? [{ label: "Nächste Stunde", chosen: value === null, onPress: onNext }]
        : [{ label: `Nächste Stunde, ${day(next, today)}`, chosen: is(next), onPress: onNext }]),
    // The next lesson says so itself when it is tomorrow.
    ...(next !== undefined && next !== "any" && CivilTime.order(next, tomorrow) === 0
      ? []
      : [{ label: "Morgen", chosen: is(tomorrow), onPress: () => onChange(tomorrow) }]),
  ];

  const picked = value !== null && !choices.some(({ chosen }) => chosen) ? value : undefined;

  const shown =
    picked === undefined
      ? "Datum"
      : `${DateText.shortWeekday(picked)} ${DateText.dayMonth(picked, picked)}`;

  return (
    <View style={styles.row}>
      <View accessibilityRole="radiogroup" aria-label="Abgabe" style={styles.row}>
        {choices.map(({ label, chosen, onPress }) => (
          <Checkable
            key={label}
            kind="radio"
            checked={chosen}
            onPress={() => {
              calendar.close();
              onPress();
            }}
          >
            <Pill chosen={chosen}>{label}</Pill>
          </Checkable>
        ))}
      </View>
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

/** "heute", "morgen", "Fr 18." in this month, else "Mi 13.1." */
const day = (date: CivilTime.PlainDate, today: CivilTime.PlainDate) =>
  CivilTime.order(date, today) === 0
    ? "heute"
    : CivilTime.order(date, CivilTime.addDays(today, 1)) === 0
      ? "morgen"
      : `${DateText.shortWeekday(date)} ${
          date.month === today.month && date.year === today.year
            ? `${String(date.day)}.`
            : DateText.dayMonth(date, date)
        }`;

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
  calendar: { marginTop: Tokens.space.xs, borderRadius: Tokens.radius.cell },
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
