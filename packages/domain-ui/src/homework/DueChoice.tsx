import { CivilTime, DateText } from "@stu/core";
import { Tokens } from "@stu/ui/Tokens";
import { useFocusOnMount } from "@stu/ui/useFocusOnMount";
import { StyleSheet, View } from "react-native";

import { type Calendar, DateChips } from "../calendar/DateChips.tsx";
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

  return <DateChips label="Abgabe" choices={choices} picked={picked} calendar={calendar} />;
}

/** "heute", "morgen", "Fr 18." in this month, else "Mi 13.1.": a chip has no room for a comma */
const day = (date: CivilTime.PlainDate, today: CivilTime.PlainDate) =>
  CivilTime.order(date, today) === 0
    ? "heute"
    : CivilTime.order(date, CivilTime.addDays(today, 1)) === 0
      ? "morgen"
      : `${DateText.shortWeekday(date)}\u00A0${
          date.month === today.month && date.year === today.year
            ? `${String(date.day)}.`
            : DateText.dayMonth(date, date)
        }`;

const styles = StyleSheet.create({
  calendar: { marginTop: Tokens.space.xs, borderRadius: Tokens.radius.cell },
});
