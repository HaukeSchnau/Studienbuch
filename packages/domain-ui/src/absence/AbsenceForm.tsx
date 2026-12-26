import { Absence, type CivilTime } from "@stu/core";
import { Checkbox } from "@stu/ui/Checkbox";
import { Heading } from "@stu/ui/Heading";
import { Press } from "@stu/ui/Press";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useFocusOnMount } from "@stu/ui/useFocusOnMount";
import { WritingField } from "@stu/ui/WritingField";
import { useState } from "react";
import { type LayoutChangeEvent, StyleSheet, View } from "react-native";

import { DateChoice, useCalendarOpen } from "../calendar/DateChoice.tsx";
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
  /** The term the days lie in, unless it is today's: "1. Halbjahr 2026/27". */
  readonly term: string | undefined;
  /** Monday to Friday of the first day's week. */
  readonly week: ReadonlyArray<CivilTime.PlainDate>;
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
  /** Drops what was entered, once there is something to drop. */
  readonly onDrop: (() => void) | undefined;
  readonly onFeel: (haptic: "tick") => void;
}

/**
 * Entering a Fehltag (D147): the week as a strip, what the days held as stickers to put away, and a
 * reason nobody has to give. Other weeks and longer absences are behind "Anderes Datum".
 */
export function AbsenceForm({
  values,
  onChange,
  term,
  week,
  startDays,
  endDays,
  oldest,
  today,
  missable,
  onPick,
  exams,
  onPickExam,
  onDrop,
  onFeel,
}: AbsenceFormProps) {
  const { color } = Theme.useTheme();
  const title = useFocusOnMount();
  const calendar = useCalendarOpen();
  const held = useTallest();

  const feel = (change: () => void) => () => {
    onFeel("tick");
    change();
  };

  return (
    <View style={styles.form}>
      {/* It takes the first focus, which would otherwise be on the first day. */}
      <View ref={title} tabIndex={-1} style={styles.heading}>
        <Heading variant="dates" accessibilityRole="header">
          Wann hast du gefehlt?
        </Heading>
        {term === undefined ? null : (
          <Text variant="subhead" weight="bold" style={{ color: color.inkSoft }}>
            {term}
          </Text>
        )}
      </View>
      <WeekStrip
        week={week}
        days={values}
        open={startDays.range}
        onDays={(days) => feel(() => onChange(days))()}
      />
      <View style={styles.other}>
        <Quiet label="Anderes Datum" expanded={calendar.open} onPress={calendar.toggle} />
        {onDrop === undefined ? null : <Quiet label="Verwerfen" onPress={onDrop} />}
      </View>
      {calendar.open ? (
        <View style={styles.dates}>
          <DateChoice
            label="Gefehlt am"
            value={values.start}
            onChange={(start) => onChange({ start })}
            days={startDays}
            today={today}
          />
          <DateChoice
            label="Bis einschließlich"
            value={values.end}
            onChange={(end) => onChange({ end })}
            days={endDays}
            today={today}
          />
          {oldest === undefined ? null : (
            <Text variant="footnote" style={{ color: color.inkSoft }}>
              {`Tage vor ${oldest} kennt dein Stundenplan nicht mehr.`}
            </Text>
          )}
        </View>
      ) : null}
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

function Quiet({
  label,
  expanded,
  onPress,
}: {
  readonly label: string;
  readonly expanded?: boolean;
  readonly onPress: () => void;
}) {
  const { color } = Theme.useTheme();

  return (
    <Press
      accessibilityRole="button"
      aria-expanded={expanded}
      onPress={onPress}
      style={styles.quiet}
    >
      <Text variant="subhead" weight="heavy" style={{ color: color.inkSoft }}>
        {label}
      </Text>
    </Press>
  );
}

const styles = StyleSheet.create({
  form: { gap: Tokens.space.sm, paddingBottom: Tokens.space.md },
  heading: { borderRadius: Tokens.radius.cell },
  quiet: {
    minHeight: Tokens.layout.minTarget,
    justifyContent: "center",
    paddingHorizontal: Tokens.space.md,
    marginHorizontal: -Tokens.space.md,
    borderRadius: Tokens.radius.pill,
    cursor: "pointer",
  },
  // "Verwerfen" comes with the first change, in a line that is there already, so nothing moves.
  other: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between" },
  held: { gap: Tokens.space.sm },
  // A day with less than the tallest one shares the room left over and under it.
  middle: { flexGrow: 1, justifyContent: "center" },
  dates: { gap: Tokens.space.md, marginBottom: Tokens.space.sm },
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
