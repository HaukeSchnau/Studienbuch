import { Absence, CivilTime } from "@stu/core";
import { Checkbox } from "@stu/ui/Checkbox";
import { Press } from "@stu/ui/Press";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { WritingField } from "@stu/ui/WritingField";
import { useState } from "react";
import { type LayoutChangeEvent, StyleSheet, View } from "react-native";

import { DateChips, useDateCalendar } from "../calendar/DateChips.tsx";
import type { Pickable } from "../calendar/Pickable.ts";
import { AbsenceText } from "./AbsenceText.ts";
import { type Missable, MissedStickers } from "./MissedStickers.tsx";
import { WeekStrip } from "./WeekStrip.tsx";

/** What the student has picked and typed so far. */
export interface Values {
  readonly start: CivilTime.PlainDate;
  /** The same day as `start` for one day. */
  readonly end: CivilTime.PlainDate;
  readonly reason: string;
}

/** What one input changes. */
export type Change = Partial<Values>;

/** A Klausur in one of the missed lessons. */
export interface OfferedExam {
  readonly id: string;
  /** What the school calls it, such as "Klausur". */
  readonly name: string;
  readonly subject: string;
  /** Its day, "Do, 10. Dezember", when the absence has several. */
  readonly day: string | undefined;
  /** The student was to write it. */
  readonly picked: boolean;
}

export interface AbsenceFormProps {
  readonly values: Values;
  readonly onChange: (changes: Change) => void;
  /** Monday to Friday of the first day's week. */
  readonly week: ReadonlyArray<CivilTime.PlainDate>;
  /** The week the sheet opened on. "Datum" shows a first day outside it. */
  readonly home: ReadonlyArray<CivilTime.PlainDate>;
  /** The days the first and the last day may be. */
  readonly startDays: Pickable.Days;
  readonly endDays: Pickable.Days;
  /** The first day the student may pick, such as "Mo, 9.11.", when the term began before it. */
  readonly oldest?: string | undefined;
  readonly today: CivilTime.PlainDate;
  /** What the days held. */
  readonly missable: ReadonlyArray<Missable>;
  readonly onPick: (id: string, picked: boolean) => void;
  readonly exams: ReadonlyArray<OfferedExam>;
  /** Whether the student was to write the exam. */
  readonly onPickExam: (id: string, picked: boolean) => void;
  readonly onFeel: (haptic: "tick") => void;
}

/**
 * Entering a Fehltag (D147): the week as a strip, what the days held as stickers to put away, and a
 * reason nobody has to give. Other weeks and longer absences are in the calendar below the strip.
 */
export function AbsenceForm({
  values,
  onChange,
  week,
  home,
  startDays,
  endDays,
  oldest,
  today,
  missable,
  onPick,
  exams,
  onPickExam,
  onFeel,
}: AbsenceFormProps) {
  const { color } = Theme.useTheme();
  const calendar = useDateCalendar();
  const held = useTallest();

  const feel = (change: () => void) => () => {
    onFeel("tick");
    change();
  };

  return (
    <View style={styles.form}>
      <WeekStrip
        week={week}
        days={values}
        open={startDays.range}
        onDays={(days) => feel(() => onChange(days))()}
      />
      <DateChips
        label="Tage"
        choices={[]}
        dates={[
          {
            kind: "Date",
            picked: !holds(home, values.start),
            value: values.start,
            onChange: (start) => feel(() => onChange({ start }))(),
            days: startDays,
          },
          {
            kind: "Until",
            picked: !holds(week, values.end) && CivilTime.order(values.start, values.end) !== 0,
            value: values.end,
            onChange: (end) => feel(() => onChange({ end }))(),
            days: endDays,
          },
        ]}
        today={today}
        calendar={calendar}
      />
      {calendar.open === undefined || oldest === undefined ? null : (
        <Text variant="footnote" style={{ color: color.inkSoft }}>
          {`Tage vor ${oldest} kennt dein Stundenplan nicht mehr.`}
        </Text>
      )}
      <View onLayout={held.onLayout} style={[styles.held, { minHeight: held.height }]}>
        {missable.length === 0 ? (
          <View style={styles.middle}>
            <Text variant="callout" weight="bold" style={[styles.none, { color: color.inkSoft }]}>
              An diesen Tagen hast du laut Stundenplan keinen Unterricht.
            </Text>
          </View>
        ) : (
          <View style={styles.middle}>
            <MissedStickers
              missable={missable}
              onPick={(id, picked) => feel(() => onPick(id, picked))()}
            />
            <Text
              variant="headline"
              weight="heavy"
              accessibilityLiveRegion="polite"
              style={styles.sum}
            >
              {missable.every(({ recorded }) => recorded)
                ? "Schon eingetragen"
                : AbsenceText.sum(values, missable, today)}
            </Text>
          </View>
        )}
        {exams.map((exam) => (
          <Checkbox
            key={exam.id}
            label={[
              AbsenceText.examMissed(exam.name),
              exam.subject,
              ...(exam.day === undefined ? [] : [exam.day]),
            ].join(", ")}
            description="Nimm den Haken weg, wenn du sie nicht schreiben musstest."
            checked={exam.picked}
            onChange={(picked) => feel(() => onPickExam(exam.id, picked))()}
          />
        ))}
      </View>
      <View style={styles.reason}>
        <WritingField
          named
          onFocus={calendar.giveWay}
          label={`${AbsenceText.reason} (freiwillig)`}
          value={values.reason}
          onChangeText={(text) => onChange({ reason: text.replaceAll(/\s*\n\s*/gu, " ") })}
          maxLength={Absence.reasonMaxLength}
          submitBehavior="blurAndSubmit"
          returnKeyType="done"
        />
        <View style={styles.reasons}>
          {["Krank", "Arzttermin"].map((reason) => {
            const on = values.reason === reason;

            return (
              <Press
                key={reason}
                accessibilityRole="button"
                aria-pressed={on}
                accessibilityState={{ selected: on }}
                onPress={feel(() => onChange({ reason: on ? "" : reason }))}
                style={[styles.pill, { backgroundColor: on ? color.chosen : color.sheetField }]}
              >
                <Text
                  variant="subhead"
                  weight="heavy"
                  style={{ color: on ? "#FFFFFF" : color.ink }}
                >
                  {reason}
                </Text>
              </Press>
            );
          })}
        </View>
      </View>
    </View>
  );
}

/**
 * The height a part had at its tallest, for a sheet that stands on its bottom edge: were it to shrink
 * for a day that held less, the days above would move away from the finger.
 */
export function useTallest() {
  const [height, setHeight] = useState(0);

  return {
    height,
    onLayout: ({ nativeEvent }: LayoutChangeEvent) =>
      setHeight((tallest) => Math.max(tallest, Math.floor(nativeEvent.layout.height))),
  };
}

const holds = (days: ReadonlyArray<CivilTime.PlainDate>, day: CivilTime.PlainDate) =>
  days.some((each) => CivilTime.order(each, day) === 0);

const styles = StyleSheet.create({
  form: { gap: Tokens.space.sm, paddingBottom: Tokens.space.md },
  held: { gap: Tokens.space.sm },
  // A day with less than the tallest one shares the room left over and under it.
  middle: { flexGrow: 1, justifyContent: "center" },
  none: { textAlign: "center", paddingVertical: Tokens.space.lg },
  sum: { textAlign: "center", marginTop: Tokens.space.xs, marginBottom: Tokens.space.sm },
  reason: { gap: Tokens.space.md },
  reasons: { flexDirection: "row", flexWrap: "wrap", gap: Tokens.space.sm },
  pill: {
    minHeight: Tokens.layout.minTarget,
    justifyContent: "center",
    paddingHorizontal: Tokens.space.lg,
    borderRadius: Tokens.radius.pill,
    cursor: "pointer",
  },
});
