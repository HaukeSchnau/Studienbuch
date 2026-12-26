import { type CivilTime, DateText } from "@stu/core";
import { Chip, chipRow, Chips, type ChipsProps } from "@stu/ui/Chips";
import { Press } from "@stu/ui/Press";
import { Tokens } from "@stu/ui/Tokens";
import { useRefocus } from "@stu/ui/useRefocus";
import { useEffect, useEffectEvent, useState } from "react";
import { Keyboard, StyleSheet, View } from "react-native";

import { MonthPicker, type MonthPickerProps } from "./MonthPicker.tsx";

/** A day the calendar picks, and the chip that opens it. */
export interface CalendarDate extends Pick<MonthPickerProps, "value" | "onChange" | "days"> {
  /** What the chip says until it shows a day, `"Until"` for the last of several. */
  readonly kind: "Date" | "Until";
  /** Whether the chip shows the day: it is none of the days that have a chip or a place of their own. */
  readonly picked: boolean;
}

export interface DateChipsProps {
  /** What the date is, for screen readers, such as "Abgabe". */
  readonly label: string;
  /** The days with a word of their own, such as "Morgen". */
  readonly choices: ChipsProps["choices"];
  readonly dates: ReadonlyArray<CalendarDate>;
  readonly today: CivilTime.PlainDate;
  readonly calendar: Calendar;
}

/** Which date's calendar is open, and the chip it belongs to (`useDateCalendar`). */
export type Calendar = ReturnType<typeof useDateCalendar>;

/**
 * The calendar below a row of `DateChips`. The chip that opened or closed it has the focus after that,
 * also where the row then stands in another part of the sheet.
 */
export function useDateCalendar() {
  const { ref, refocus } = useRefocus();

  const [state, setState] = useState<{
    readonly open: CalendarDate["kind"] | undefined;
    /** The chip that was pressed last, by its date's `kind` or by its word. */
    readonly last: string | undefined;
  }>({ open: undefined, last: undefined });

  const { open, last } = state;
  const back = useEffectEvent(refocus);

  useEffect(() => {
    if (state.last !== undefined) back();
  }, [state]);

  return {
    open,
    toggle: (kind: CalendarDate["kind"]) =>
      setState({ open: open === kind ? undefined : kind, last: kind }),
    /** After a day was picked, or by a chip of the row that holds a day of its own, its word in `by`. */
    close: (by?: string) =>
      setState((now) => (now.open === undefined ? now : { open: undefined, last: by ?? now.last })),
    /** For a text field that takes the focus: its keyboard needs the calendar's room. */
    giveWay: () => setState({ open: undefined, last: undefined }),
    chipOf: (chip: string) => (chip === last ? ref : undefined),
  };
}

const names = { Date: "Datum", Until: "Bis einschließlich" };

/**
 * A sheet's date (D147): the likely days by their word, and "Datum", which opens the calendar below the
 * row and then shows the day picked there.
 */
export function DateChips({ label, choices, dates, today, calendar }: DateChipsProps) {
  const shown = dates.find(({ kind }) => kind === calendar.open);

  return (
    <View style={styles.part}>
      <View style={chipRow}>
        {choices.length === 0 ? null : (
          <Chips
            label={label}
            refOf={calendar.chipOf}
            choices={choices.map(({ onPress, ...choice }) => ({
              ...choice,
              onPress: () => {
                calendar.close(choice.label);
                onPress();
              },
            }))}
          />
        )}
        {dates.map((date) => (
          <DateChip key={date.kind} date={date} calendar={calendar} />
        ))}
      </View>
      {shown === undefined ? null : (
        <MonthPicker
          key={shown.kind}
          value={shown.value}
          onChange={(day) => {
            shown.onChange(day);
            calendar.close();
          }}
          days={shown.days}
          today={today}
        />
      )}
    </View>
  );
}

function DateChip({
  date: { kind, picked, value },
  calendar,
}: {
  readonly date: CalendarDate;
  readonly calendar: Calendar;
}) {
  const day = picked && value !== null ? short(value) : undefined;
  const shown = day === undefined ? names[kind] : kind === "Until" ? `bis\u00A0${day}` : day;

  return (
    <Press
      ref={calendar.chipOf(kind)}
      accessibilityRole="button"
      // The name starts with what the button shows, so a voice command that reads it finds it.
      accessibilityLabel={`${day === undefined ? "" : `${shown}, `}${names[kind]} wählen`}
      aria-expanded={calendar.open === kind}
      onPress={() => {
        // The calendar needs the keyboard's room.
        Keyboard.dismiss();
        calendar.toggle(kind);
      }}
      style={styles.date}
    >
      <Chip chosen={day !== undefined}>{shown}</Chip>
    </Press>
  );
}

const short = (day: CivilTime.PlainDate) =>
  `${DateText.shortWeekday(day)}\u00A0${DateText.dayMonth(day, day)}`;

const styles = StyleSheet.create({
  part: { gap: Tokens.space.sm },
  date: { minHeight: Tokens.layout.minTarget, cursor: "pointer" },
});
