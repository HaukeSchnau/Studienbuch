import { Absence, type CivilTime } from "@stu/core";
import { Button } from "@stu/ui/Button";
import { Checkbox } from "@stu/ui/Checkbox";
import { Field } from "@stu/ui/Field";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { StyleSheet, View } from "react-native";

import { DateChoice } from "../calendar/DateChoice.tsx";
import type { Pickable } from "../calendar/Pickable.ts";
import { FormProblem } from "../refusal/FormProblem.tsx";
import { AbsenceText } from "./AbsenceText.ts";

/** What the student has picked and typed so far. */
export interface Values {
  readonly start: CivilTime.PlainDate;
  /** The same day as `start` for one day. */
  readonly end: CivilTime.PlainDate;
  readonly reason: string;
}

/** What one input changes. */
export type Change = Partial<Values>;

/** A Klausur in one of a course's lessons on the days. */
export interface OfferedExam {
  readonly id: string;
  /** What the school calls it, such as "Klausur". */
  readonly name: string;
  /** Its day, "Do, 10. Dezember", when the absence has several. */
  readonly day: string | undefined;
  /** The student was to write it. */
  readonly picked: boolean;
}

/** A course with lessons on the days. */
export interface Offered {
  readonly id: string;
  readonly subject: string;
  readonly lessons: number;
  /** Another absence already holds the course on one of the days. */
  readonly recorded: boolean;
  readonly picked: boolean;
  readonly exams: ReadonlyArray<OfferedExam>;
}

export interface AbsenceFormProps {
  readonly values: Values;
  readonly onChange: (changes: Change) => void;
  /** The term the days lie in, such as "1. Halbjahr 2026/27". */
  readonly term: string | undefined;
  /** The days the first and the last day may be. */
  readonly startDays: Pickable.Days;
  /** The first day the student may pick, such as "Mo, 9.11.", when the term began before it. */
  readonly oldest?: string | undefined;
  readonly endDays: Pickable.Days;
  readonly today: CivilTime.PlainDate;
  readonly courses: ReadonlyArray<Offered>;
  readonly onPick: (id: string, picked: boolean) => void;
  /** Whether the student was to write the exam. */
  readonly onPickExam: (id: string, picked: boolean) => void;
  /** "Speichern" stays disabled until the values decode. */
  readonly canSave: boolean;
  /** Why this device refused the last save, as a sentence. */
  readonly problem?: string | undefined;
  readonly onSave: () => void;
  readonly onCancel: () => void;
}

/**
 * The sheet that notes an absence, as legacy's "Fehlzeit eintragen": the days, the courses that
 * had lessons on them, all picked to start with, and the reason in the student's own words.
 */
export function AbsenceForm({
  values,
  onChange,
  term,
  startDays,
  oldest,
  endDays,
  today,
  courses,
  onPick,
  onPickExam,
  canSave,
  problem,
  onSave,
  onCancel,
}: AbsenceFormProps) {
  const { color } = Theme.useTheme();

  return (
    <View style={styles.form}>
      <View style={styles.head}>
        <Text variant="title2" accessibilityRole="header" style={{ color: color.accent }}>
          Fehlzeit eintragen
        </Text>
        {term === undefined ? null : (
          <Text variant="callout" style={{ color: color.inkSoft }}>
            {term}
          </Text>
        )}
      </View>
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
      <View style={[styles.part, { borderColor: color.hairline }]}>
        <Text variant="subhead" weight="bold" accessibilityRole="header" aria-level={3}>
          Fächer, in denen du gefehlt hast
        </Text>
        {courses.length === 0 ? (
          <Text variant="callout" style={{ color: color.inkSoft }}>
            An diesen Tagen hast du laut Stundenplan keinen Unterricht.
          </Text>
        ) : (
          courses.map((course) => (
            <View key={course.id} style={styles.course}>
              <Checkbox
                label={course.subject}
                description={
                  course.recorded ? "Schon eingetragen" : AbsenceText.lessons(course.lessons)
                }
                checked={course.picked}
                disabled={course.recorded}
                onChange={(picked) => onPick(course.id, picked)}
              />
              {course.picked
                ? course.exams.map((exam) => (
                    <View key={exam.id} style={styles.exam}>
                      <Checkbox
                        label={
                          exam.day === undefined
                            ? AbsenceText.examMissed(exam.name)
                            : `${AbsenceText.examMissed(exam.name)}, ${exam.day}`
                        }
                        description="Nimm den Haken weg, wenn du sie nicht schreiben musstest."
                        checked={exam.picked}
                        onChange={(picked) => onPickExam(exam.id, picked)}
                      />
                    </View>
                  ))
                : null}
            </View>
          ))
        )}
      </View>
      <Field
        pill
        label="Begründung"
        hint="Zum Beispiel krank oder Arzttermin"
        value={values.reason}
        onChangeText={(reason) => onChange({ reason })}
        maxLength={Absence.reasonMaxLength}
      />
      {problem === undefined ? null : <FormProblem problem={problem} />}
      <View style={styles.actions}>
        <Button small kind="secondary" label="Abbrechen" onPress={onCancel} />
        <Button small kind="action" label="Speichern" disabled={!canSave} onPress={onSave} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: Tokens.space.lg },
  head: { gap: Tokens.space.xxs },
  part: { gap: Tokens.space.md, borderTopWidth: 1, paddingTop: Tokens.space.md },
  course: { gap: Tokens.space.sm },
  // Under its course's words, past the box.
  exam: { marginLeft: Tokens.space.xxl + Tokens.space.xxs },
  actions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: Tokens.space.sm,
    marginTop: Tokens.space.xs,
  },
});
