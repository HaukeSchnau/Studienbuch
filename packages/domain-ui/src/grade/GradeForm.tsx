import { CivilTime, Grade, GradeRules } from "@stu/core";
import { Checkable } from "@stu/ui/Checkable";
import { Checkbox } from "@stu/ui/Checkbox";
import { Drawing } from "@stu/ui/Drawing";
import { Link } from "@stu/ui/Link";
import { Press } from "@stu/ui/Press";
import { Shake } from "@stu/ui/Shake";
import { StandOut } from "@stu/ui/StandOut";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useFocusOnMount } from "@stu/ui/useFocusOnMount";
import { useLargeFont } from "@stu/ui/useLargeText";
import { WritingField } from "@stu/ui/WritingField";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { DateChips, useDateCalendar } from "../calendar/DateChips.tsx";
import { MonthPicker } from "../calendar/MonthPicker.tsx";
import { Pickable } from "../calendar/Pickable.ts";
import { NewerText } from "../refusal/NewerText.tsx";
import { GradeArt } from "./GradeArt.ts";
import type { Graded } from "./GradeOverview.tsx";
import { GradeDial } from "./GradeDial.tsx";
import { GradeText } from "./GradeText.ts";
import type { useGradeForm } from "./useGradeForm.ts";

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
  /** "Note in Mathematik" or "Note bearbeiten". */
  readonly heading: string;
  /** The Halbjahr the grade goes into, where it isn't the one running now. */
  readonly about: string | undefined;
  /** The word beside the heading that drops what was entered, once there is something to drop. */
  readonly leave: { readonly label: string; readonly onPress: () => void } | undefined;
  readonly scale: Graded;
  readonly values: Values;
  readonly onChange: (changes: Change) => void;
  /** On the phones, for each number the dial passes, and for a half (`GradeDial`). */
  readonly onTick: () => void;
  /** The dates the calendar offers. */
  readonly days: Pickable.Days;
  readonly today: CivilTime.PlainDate;
  /** The topic, when another device changed it since the student began typing (`NewerText`). */
  readonly newer: string | undefined;
  readonly onTake: () => void;
  readonly onKeep: () => void;
  /** `useGradeForm`'s, whose button stands below the form. */
  readonly form: ReturnType<typeof useGradeForm>["form"];
  /** "Löschen", in an edit. */
  readonly onDelete?: (() => void) | undefined;
  /** Below the day, such as `SameDayChoice` where the sheet's foot has no room for it. */
  readonly children?: ReactNode;
}

/**
 * Entering or correcting a grade (D147): its kind as a sticker, its value as one large number that a
 * dial turns, a topic and the day. A half goes where D84 allows one: for the Mitarbeit and the
 * Zwischenstand, not for the Zeugnisnote.
 */
export function GradeForm({
  heading,
  about,
  leave,
  scale,
  values,
  onChange,
  onTick,
  days,
  today,
  newer,
  onTake,
  onKeep,
  form,
  onDelete,
  children,
}: GradeFormProps) {
  const { color } = Theme.useTheme();
  const title = useFocusOnMount();
  const whole = values.value === null ? null : Math.floor(values.value);
  const endOfTerm = values.kind === "Overall" && values.endOfTerm;

  // A half the new kind or mark doesn't take goes, so the value stays one the sheet can save.
  const keepOnScale = (kind: GradeRules.Kind, mark: boolean): Change =>
    values.value !== null && whole !== null && !GradeRules.accepts(scale, kind, values.value, mark)
      ? { value: whole }
      : {};

  const pickKind = (kind: GradeRules.Kind) =>
    onChange({ ...keepOnScale(kind, kind === "Overall" && values.endOfTerm), kind });

  return (
    <View>
      <View style={styles.head}>
        {/* It takes the first focus, which would otherwise be on the word that drops a kept draft. */}
        <View ref={title} tabIndex={-1} style={styles.heading}>
          <Text variant="dates" accessibilityRole="header">
            {heading}
          </Text>
          {about === undefined ? null : (
            <Text variant="subhead" weight="bold" style={{ color: color.inkSoft }}>
              {about}
            </Text>
          )}
        </View>
        {leave === undefined ? null : (
          <Press accessibilityRole="button" onPress={leave.onPress} style={styles.leave}>
            <Text variant="subhead" weight="heavy" style={{ color: color.inkSoft }}>
              {leave.label}
            </Text>
          </Press>
        )}
      </View>
      <Shake times={form.shakes.kind}>
        <Kinds value={values.kind} onPick={pickKind} />
      </Shake>
      {values.kind === "Overall" ? (
        <Checkbox
          label="Zeugnisnote"
          description={`Die Note am Ende des Halbjahres${scale === "Points" ? ", in ganzen Punkten" : ""}`}
          checked={endOfTerm}
          onChange={(mark) => onChange({ ...keepOnScale("Overall", mark), endOfTerm: mark })}
        />
      ) : null}
      <Shake times={form.shakes.value}>
        <GradeDial
          scale={scale}
          value={values.value}
          halves={values.kind !== null && GradeRules.accepts(scale, values.kind, 0.5, endOfTerm)}
          onChange={(value) => onChange({ value })}
          onTick={onTick}
        />
      </Shake>
      <View style={styles.rest}>
        {newer === undefined ? null : <NewerText text={newer} onTake={onTake} onKeep={onKeep} />}
        <WritingField
          short
          label="Thema, wenn du magst"
          value={values.note}
          // One line of text that wraps. The return key closes the keyboard.
          onChangeText={(note) => onChange({ note: note.replaceAll(/\s*\n\s*/gu, " ") })}
          maxLength={Grade.noteMaxLength}
          submitBehavior="blurAndSubmit"
          returnKeyType="done"
        />
        <GradeDay
          label={values.kind === "Written" ? "Geschrieben am" : "Bekommen am"}
          value={values.date}
          onChange={(date) => onChange({ date })}
          days={days}
          today={today}
        />
        {children}
        {onDelete === undefined ? null : (
          <View style={styles.delete}>
            <Link tone="danger" icon="delete" label="Note löschen" onPress={onDelete} />
          </View>
        )}
      </View>
    </View>
  );
}

/** The day a grade was written or received: today, or one from the calendar that "Datum" unfolds. */
function GradeDay({
  label,
  value,
  onChange,
  days,
  today,
}: Pick<GradeFormProps, "days" | "today"> & {
  readonly label: string;
  readonly value: CivilTime.PlainDate | null;
  readonly onChange: (date: CivilTime.PlainDate) => void;
}) {
  const { color } = Theme.useTheme();
  const calendar = useDateCalendar();
  const isToday = value !== null && CivilTime.order(value, today) === 0;

  return (
    <View style={styles.day}>
      <Text variant="subhead" weight="bold" style={{ color: color.inkSoft }}>
        {label}
      </Text>
      <DateChips
        label={label}
        // An ended Halbjahr has no today.
        choices={
          Pickable.contains(days, today)
            ? [{ label: "Heute", chosen: isToday, onPress: () => onChange(today) }]
            : []
        }
        picked={value === null || isToday ? undefined : value}
        calendar={calendar}
      />
      {calendar.open ? (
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
      ) : null}
    </View>
  );
}

function Kinds({
  value,
  onPick,
}: {
  readonly value: GradeRules.Kind | null;
  readonly onPick: (kind: GradeRules.Kind) => void;
}) {
  const { color } = Theme.useTheme();
  // At large text each word needs a line of its own, beside its sticker.
  const large = useLargeFont();

  return (
    <View
      accessibilityRole="radiogroup"
      aria-label="Art der Note"
      style={large ? null : styles.kinds}
    >
      {GradeRules.Kind.literals.map((kind) => {
        const out = kind === value;

        return (
          <Checkable
            key={kind}
            kind="radio"
            checked={out}
            onPress={() => onPick(kind)}
            style={() => (large ? styles.kindRow : styles.kind)}
          >
            <View style={styles.art}>
              <StandOut out={out}>
                <Drawing xml={GradeArt.drawings[kind]} size={58} />
              </StandOut>
            </View>
            <Text
              variant="footnote"
              weight={out ? "black" : "bold"}
              style={[
                large ? styles.word : styles.name,
                { color: out ? color.ink : color.inkSoft },
              ]}
            >
              {GradeText.kindShort[kind]}
            </Text>
          </Checkable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  // As tall with the word beside it as without, so nothing moves with the first pick.
  head: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: Tokens.space.md,
    minHeight: Tokens.layout.minTarget,
  },
  heading: { flexShrink: 1, borderRadius: Tokens.radius.cell },
  // Its text stands on the margin, its target reaches past it.
  leave: {
    minWidth: Tokens.layout.minTarget,
    minHeight: Tokens.layout.minTarget,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: Tokens.space.md,
    marginRight: -Tokens.space.md,
    borderRadius: Tokens.radius.pill,
    cursor: "pointer",
  },
  kinds: { flexDirection: "row", justifyContent: "center", gap: Tokens.space.sm },
  // Three share the narrowest phone.
  kind: { flex: 1, maxWidth: 96, alignItems: "center", borderRadius: Tokens.radius.cell },
  art: { height: 62, alignItems: "center", justifyContent: "center" },
  name: { textAlign: "center" },
  kindRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: Tokens.space.md,
    borderRadius: Tokens.radius.cell,
  },
  word: { flexShrink: 1 },
  rest: { gap: Tokens.space.md, marginTop: Tokens.space.lg, marginBottom: Tokens.space.lg },
  day: { gap: Tokens.space.sm },
  delete: { alignItems: "flex-start" },
});
