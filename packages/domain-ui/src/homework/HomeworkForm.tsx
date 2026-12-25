import { Homework, type CivilTime } from "@stu/core";
import { Button } from "@stu/ui/Button";
import { Checkable } from "@stu/ui/Checkable";
import { Field } from "@stu/ui/Field";
import { Icon } from "@stu/ui/Icon";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { StyleSheet, View } from "react-native";

import { DateChoice } from "../calendar/DateChoice.tsx";
import type { Pickable } from "../calendar/Pickable.ts";
import { FormProblem } from "../refusal/FormProblem.tsx";
import { NewerText } from "../refusal/NewerText.tsx";
import { SubjectMarker } from "../subject/SubjectMarker.tsx";
import type { SubjectMark } from "../subject/SubjectMark.ts";

/** What the student has typed and picked so far. */
export interface Values {
  readonly courseId: string | null;
  readonly title: string;
  readonly description: string;
  readonly dueOn: CivilTime.PlainDate | null;
}

/** What one input changes. A field once picked is never emptied again, so no value is `null`. */
export type Change = Partial<{
  readonly courseId: string;
  readonly title: string;
  readonly description: string;
  readonly dueOn: CivilTime.PlainDate;
}>;

/** A course to pick as Fach, named and marked by its subject. */
export interface CourseChoice {
  readonly id: string;
  readonly subject: string;
  readonly mark: SubjectMark.Mark;
}

type TextField = "title" | "description";

export interface HomeworkFormProps {
  /** "Hausaufgabe hinzufügen" or "Hausaufgabe bearbeiten". */
  readonly heading: string;
  readonly values: Values;
  /** The fields the student just changed. */
  readonly onChange: (changes: Change) => void;
  readonly choices: ReadonlyArray<CourseChoice>;
  /** The due dates the calendar offers. */
  readonly days: Pickable.Days;
  readonly today: CivilTime.PlainDate;
  /** "Speichern" stays disabled until the values decode. */
  readonly canSave: boolean;
  /** Texts another device changed since the student began typing, by field (`NewerText`). */
  readonly newer?: { readonly [field in TextField]?: string } | undefined;
  readonly onTake?: ((field: TextField) => void) | undefined;
  readonly onKeep?: ((field: TextField) => void) | undefined;
  /** Why this device refused the last save, as a sentence. */
  readonly problem?: string | undefined;
  readonly onSave: () => void;
  readonly onCancel: () => void;
}

/**
 * The Flutter app's add sheet: Fach, Titel, Beschreibung, Abgabetermin and "Speichern". Fach is a
 * chip per course in its subject's colours rather than legacy's dropdown (D73).
 */
export function HomeworkForm({
  heading,
  values,
  onChange,
  choices,
  days,
  today,
  canSave,
  newer = {},
  onTake,
  onKeep,
  problem,
  onSave,
  onCancel,
}: HomeworkFormProps) {
  const { color } = Theme.useTheme();
  const set = onChange;

  const newerText = (field: TextField) =>
    newer[field] === undefined ? null : (
      <NewerText
        text={newer[field]}
        onTake={() => onTake?.(field)}
        onKeep={() => onKeep?.(field)}
      />
    );

  return (
    <View style={styles.form}>
      <Text variant="title2" accessibilityRole="header" style={{ color: color.accent }}>
        {heading}
      </Text>
      <View style={styles.part}>
        <Text variant="subhead" weight="bold" nativeID="homework-course">
          Fach:
        </Text>
        {choices.length === 0 ? (
          <Text variant="callout" style={{ color: color.inkSoft }}>
            Du hast in diesem Halbjahr noch keine Kurse gewählt.
          </Text>
        ) : (
          <View
            style={styles.chips}
            accessibilityRole="radiogroup"
            aria-labelledby="homework-course"
          >
            {choices.map((choice) => (
              <Chip
                key={choice.id}
                choice={choice}
                selected={choice.id === values.courseId}
                onPress={() => set({ courseId: choice.id })}
              />
            ))}
          </View>
        )}
      </View>
      {newerText("title")}
      <Field
        pill
        label="Titel"
        value={values.title}
        onChangeText={(title) => set({ title })}
        maxLength={Homework.titleMaxLength}
        returnKeyType="next"
      />
      {newerText("description")}
      <Field
        pill
        multiline
        label="Beschreibung"
        value={values.description}
        onChangeText={(description) => set({ description })}
        // A longer text from another device still opens whole; the form counts to legacy's 500.
        maxLength={Math.max(descriptionLimit, values.description.length)}
        counter={{ count: values.description.length, limit: descriptionLimit }}
        inputStyle={styles.description}
      />
      <DateChoice
        label="Abgabetermin"
        value={values.dueOn}
        onChange={(dueOn) => set({ dueOn })}
        days={days}
        today={today}
      />
      {problem === undefined ? null : <FormProblem problem={problem} />}
      <View style={styles.actions}>
        <Button small kind="secondary" label="Abbrechen" onPress={onCancel} />
        <Button small kind="action" label="Speichern" disabled={!canSave} onPress={onSave} />
      </View>
    </View>
  );
}

// Legacy's count. Core takes up to 4,000, so a longer text from elsewhere still saves (m1-screens.md).
const descriptionLimit = 500;

function Chip({
  choice,
  selected,
  onPress,
}: {
  readonly choice: CourseChoice;
  readonly selected: boolean;
  readonly onPress: () => void;
}) {
  const { subject } = Theme.useTheme();
  const colors = subject[choice.mark.slot];

  return (
    <Checkable
      kind="radio"
      checked={selected}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        {
          backgroundColor: selected ? colors.fill : colors.tint,
          borderColor: selected ? colors.fill : "transparent",
        },
        pressed ? styles.pressed : null,
      ]}
    >
      <SubjectMarker mark={choice.mark} size={26} />
      <Text variant="callout" weight="bold" style={{ color: selected ? "#FFFFFF" : colors.text }}>
        {choice.subject}
      </Text>
      {selected ? <Icon name="check" color="#FFFFFF" size={18} /> : null}
    </Checkable>
  );
}

const styles = StyleSheet.create({
  form: { gap: Tokens.space.lg },
  part: { gap: Tokens.space.sm },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: Tokens.space.sm },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: Tokens.space.xs,
    borderRadius: Tokens.radius.pill,
    borderWidth: 2,
    paddingLeft: Tokens.space.xs,
    paddingRight: Tokens.space.md,
    cursor: "pointer",
  },
  pressed: { opacity: 0.7 },
  description: { borderRadius: Tokens.radius.card },
  actions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: Tokens.space.sm,
    marginTop: Tokens.space.xs,
  },
});
