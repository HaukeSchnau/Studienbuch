import { type CivilTime, Grade, GradeRules } from "@stu/core";
import { Button } from "@stu/ui/Button";
import { Checkable } from "@stu/ui/Checkable";
import { Checkbox } from "@stu/ui/Checkbox";
import { Field } from "@stu/ui/Field";
import { PillChoice } from "@stu/ui/PillChoice";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import { StyleSheet, View } from "react-native";

import { DateChoice } from "../calendar/DateChoice.tsx";
import type { Pickable } from "../calendar/Pickable.ts";
import { FormProblem } from "../refusal/FormProblem.tsx";
import type { Graded } from "./GradeOverview.tsx";
import { GradeText } from "./GradeText.ts";

/** What the student has picked and typed so far. */
export interface Values {
  readonly kind: GradeRules.Kind | null;
  readonly value: number | null;
  readonly date: CivilTime.PlainDate | null;
  readonly note: string;
  /** A Gesamtnote that is the term's Zeugnisnote. */
  readonly endOfTerm: boolean;
}

/** What one input changes. A field once picked is never emptied again. */
export type Change = Partial<{
  readonly kind: GradeRules.Kind;
  readonly value: number;
  readonly date: CivilTime.PlainDate;
  readonly note: string;
  readonly endOfTerm: boolean;
}>;

export interface GradeFormProps {
  /** "Note eintragen" or "Note bearbeiten". */
  readonly heading: string;
  /** The course and the term, such as "Mathematik, 1. Halbjahr 2026/27". */
  readonly about: string;
  readonly scale: Graded;
  readonly values: Values;
  readonly onChange: (changes: Change) => void;
  /** The dates the calendar offers. */
  readonly days: Pickable.Days;
  readonly today: CivilTime.PlainDate;
  /** "Speichern" stays disabled until the values decode. */
  readonly canSave: boolean;
  /** Why this device refused the last save, as a sentence. */
  readonly problem?: string | undefined;
  readonly onSave: () => void;
  readonly onCancel: () => void;
  /** "Löschen", in an edit. */
  readonly onDelete?: (() => void) | undefined;
}

const kinds = GradeRules.Kind.literals.map((kind) => ({
  value: kind,
  label: GradeText.kindShort[kind],
}));

/**
 * The sheet that enters or corrects a grade: its kind, its date, its value on the term's scale and
 * a note. The value is one press on the scale, as profile round 2 drew it (D83), and a half where
 * D84 allows one: for the Mitarbeit and the Zwischenstand, not for the Zeugnisnote.
 */
export function GradeForm({
  heading,
  about,
  scale,
  values,
  onChange,
  days,
  today,
  canSave,
  problem,
  onSave,
  onCancel,
  onDelete,
}: GradeFormProps) {
  const { color } = Theme.useTheme();
  const whole = values.value === null ? null : Math.floor(values.value);
  const half = values.value !== null && values.value !== whole;
  const endOfTerm = values.kind === "Overall" && values.endOfTerm;

  // A half the new kind or mark doesn't take goes, so the value stays one the sheet can save.
  const keepOnScale = (kind: GradeRules.Kind, mark: boolean): Change =>
    values.value !== null && whole !== null && !GradeRules.accepts(scale, kind, values.value, mark)
      ? { value: whole }
      : {};

  const pickKind = (kind: GradeRules.Kind) =>
    onChange({ ...keepOnScale(kind, kind === "Overall" && values.endOfTerm), kind });

  const halves = values.kind !== null && GradeRules.accepts(scale, values.kind, 0.5, endOfTerm);

  const takesHalf = halves && whole !== null && GradeRules.accepts(scale, "Oral", whole + 0.5);

  return (
    <View style={styles.form}>
      <View style={styles.head}>
        <Text variant="title2" accessibilityRole="header" style={{ color: color.accent }}>
          {heading}
        </Text>
        <Text variant="callout" style={{ color: color.inkSoft }}>
          {about}
        </Text>
      </View>
      <PillChoice
        label="Art der Note"
        options={kinds}
        value={Option.fromNullishOr(values.kind)}
        onChange={pickKind}
      />
      <View style={styles.part} accessibilityRole="radiogroup" aria-labelledby="grade-value">
        <Text variant="subhead" weight="bold" nativeID="grade-value">
          {scale === "Points" ? "Punkte" : "Note"}
        </Text>
        <View style={styles.steps}>
          {GradeText.steps(scale).map((step) => (
            <Checkable
              key={step}
              kind="radio"
              checked={step === whole}
              label={
                scale === "Marks"
                  ? `Note ${String(step)}`
                  : `${String(step)} ${step === 1 ? "Punkt" : "Punkte"}`
              }
              onPress={() => onChange({ value: half && step < 15 ? step + 0.5 : step })}
              style={({ pressed }) => [
                styles.step,
                scale === "Points" ? styles.point : styles.mark,
                { backgroundColor: step === whole ? color.accent : color.fieldFill },
                pressed ? styles.pressed : null,
              ]}
            >
              <Text
                variant="callout"
                weight="bold"
                style={{ color: step === whole ? color.onAccent : color.ink }}
              >
                {String(step)}
              </Text>
            </Checkable>
          ))}
        </View>
        {halves || half ? (
          <Checkable
            kind="checkbox"
            checked={half}
            disabled={!half && !takesHalf}
            label="Ein halber Punkt mehr"
            onPress={() => {
              if (whole !== null) onChange({ value: half ? whole : whole + 0.5 });
            }}
            style={({ pressed }) => [
              styles.half,
              { backgroundColor: half ? color.accent : color.fieldFill },
              !half && !takesHalf ? styles.off : null,
              pressed ? styles.pressed : null,
            ]}
          >
            <Text
              variant="callout"
              weight="bold"
              style={{ color: half ? color.onAccent : color.ink }}
            >
              {whole === null ? "+ ½" : `${String(whole)} + ½ = ${GradeText.value(whole + 0.5)}`}
            </Text>
          </Checkable>
        ) : null}
      </View>
      {values.kind === "Overall" ? (
        <Checkbox
          label="Zeugnisnote"
          description="Die Note am Ende des Halbjahres, in ganzen Punkten"
          checked={endOfTerm}
          onChange={(mark) => onChange({ ...keepOnScale("Overall", mark), endOfTerm: mark })}
        />
      ) : null}
      <DateChoice
        label={values.kind === "Written" ? "Geschrieben am" : "Bekommen am"}
        value={values.date}
        onChange={(date) => onChange({ date })}
        days={days}
        today={today}
      />
      <Field
        pill
        label="Notiz"
        hint="Zum Beispiel das Thema der Klausur"
        value={values.note}
        onChangeText={(note) => onChange({ note })}
        maxLength={Grade.noteMaxLength}
      />
      {problem === undefined ? null : <FormProblem problem={problem} />}
      <View style={styles.actions}>
        {onDelete === undefined ? null : (
          <View style={styles.delete}>
            <Button small kind="danger" label="Löschen" onPress={onDelete} />
          </View>
        )}
        <Button small kind="secondary" label="Abbrechen" onPress={onCancel} />
        <Button small kind="action" label="Speichern" disabled={!canSave} onPress={onSave} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: Tokens.space.lg },
  head: { gap: Tokens.space.xxs },
  part: { gap: Tokens.space.sm },
  steps: { flexDirection: "row", flexWrap: "wrap", gap: Tokens.space.xs },
  step: {
    height: 44,
    borderRadius: Tokens.radius.cell,
    alignItems: "center",
    justifyContent: "center",
    cursor: "pointer",
  },
  // Four to a row, since each keeps a 48-point target: 0 to 15 in four rows, the marks in one.
  point: { flexBasis: "22%", flexGrow: 1 },
  mark: { flexBasis: "14%", flexGrow: 1 },
  half: {
    alignSelf: "flex-start",
    minHeight: 40,
    borderRadius: Tokens.radius.pill,
    paddingHorizontal: Tokens.space.lg,
    alignItems: "center",
    justifyContent: "center",
    cursor: "pointer",
  },
  off: { opacity: 0.5 },
  pressed: { opacity: 0.7 },
  actions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: Tokens.space.sm,
    marginTop: Tokens.space.xs,
  },
  delete: { flex: 1, alignItems: "flex-start" },
});
