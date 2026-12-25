import { Homework, type CivilTime } from "@stu/core";
import { Icon } from "@stu/ui/Icon";
import { Press } from "@stu/ui/Press";
import { Shake } from "@stu/ui/Shake";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useFocusOnMount } from "@stu/ui/useFocusOnMount";
import { WritingField } from "@stu/ui/WritingField";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import type { Pickable } from "../calendar/Pickable.ts";
import { FormProblem } from "../refusal/FormProblem.tsx";
import { NewerText } from "../refusal/NewerText.tsx";
import type { SubjectMark } from "../subject/SubjectMark.ts";
import { DueCalendar, DueChoice, type DueChoiceProps } from "./DueChoice.tsx";
import { SubjectRail } from "./SubjectRail.tsx";
import type { useHomeworkForm } from "./useHomeworkForm.ts";
import type { Feel } from "./useHomeworkList.tsx";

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

/** A course to pick, named and marked by its subject. */
export interface CourseChoice {
  readonly id: string;
  readonly subject: string;
  /** The subject as a week's cell names it, such as "Mathe". */
  readonly short: string;
  readonly mark: SubjectMark.Mark;
}

type TextField = "title" | "description";

export interface HomeworkFormProps {
  /** "Hausaufgabe", or "Bearbeiten". */
  readonly heading: string;
  /** The word beside the heading that drops what was entered, once there is something to drop. */
  readonly leave: { readonly label: string; readonly onPress: () => void } | undefined;
  readonly values: Values;
  /** The fields the student just changed. */
  readonly onChange: (changes: Change) => void;
  readonly choices: ReadonlyArray<CourseChoice>;
  /** The due dates the calendar offers. */
  readonly days: Pickable.Days;
  readonly today: CivilTime.PlainDate;
  /** Texts another device changed since the student began typing, by field (`NewerText`). */
  readonly newer?: { readonly [field in TextField]?: string } | undefined;
  readonly onTake?: ((field: TextField) => void) | undefined;
  readonly onKeep?: ((field: TextField) => void) | undefined;
  /** `useHomeworkForm`'s, whose button stands below the form. */
  readonly form: ReturnType<typeof useHomeworkForm>["form"];
  readonly onFeel: Feel;
  readonly children?: ReactNode;
}

/**
 * Entering a homework (D147): a sticker for the subject, one line for what to do, and when it is
 * due, which the subject's next lesson already answers. A description folds out under "Mehr dazu".
 */
export function HomeworkForm({
  heading,
  leave,
  values,
  onChange,
  choices,
  days,
  today,
  newer = {},
  onTake,
  onKeep,
  form,
  onFeel,
  children,
}: HomeworkFormProps) {
  const { color } = Theme.useTheme();
  const title = useFocusOnMount();

  const pick = (change: () => void) => () => {
    onFeel("tick");
    change();
  };

  const newerText = (field: TextField) =>
    newer[field] === undefined ? null : (
      <NewerText
        text={newer[field]}
        onTake={() => onTake?.(field)}
        onKeep={() => onKeep?.(field)}
      />
    );

  return (
    <View>
      <View style={styles.head}>
        {/* It takes the first focus, which would otherwise be on the word that drops a kept draft. */}
        <View ref={title} tabIndex={-1} style={styles.heading}>
          <Text variant="dates" accessibilityRole="header">
            {heading}
          </Text>
        </View>
        {leave === undefined ? null : (
          <Press accessibilityRole="button" onPress={leave.onPress} style={styles.leave}>
            <Text variant="subhead" weight="heavy" style={{ color: color.inkSoft }}>
              {leave.label}
            </Text>
          </Press>
        )}
      </View>
      <Shake times={form.shakes.course}>
        <SubjectRail
          choices={choices}
          chosen={values.courseId}
          onChoose={(courseId) => pick(() => onChange({ courseId }))()}
        />
      </Shake>
      <View style={styles.line}>
        {newerText("title")}
        <Shake times={form.shakes.title}>
          <WritingField
            ref={form.title}
            large
            label="Was ist zu tun?"
            value={values.title}
            // One line of text that wraps. The return key closes the keyboard.
            onChangeText={(title) => onChange({ title: title.replaceAll(/\s*\n\s*/gu, " ") })}
            maxLength={Homework.titleMaxLength}
            submitBehavior="blurAndSubmit"
            returnKeyType="done"
          />
        </Shake>
      </View>
      {form.description !== "folded" || newer.description !== undefined ? (
        <View style={styles.description}>
          {newerText("description")}
          <WritingField
            label="Mehr dazu"
            value={values.description}
            onChangeText={(text) => onChange({ description: text })}
            autoFocus={form.description === "wanted"}
            // A longer text from another device still opens whole; the form counts to legacy's 500.
            maxLength={Math.max(descriptionLimit, values.description.length)}
            counter={{ count: values.description.length, limit: descriptionLimit }}
          />
        </View>
      ) : (
        // A row, so another button fits beside it.
        <View style={styles.more}>
          <Press
            accessibilityRole="button"
            aria-expanded={false}
            onPress={form.onDescribe}
            style={styles.moreButton}
          >
            <Icon name="lines" color={color.inkSoft} size={20} />
            <Text variant="subhead" weight="heavy" style={{ color: color.inkSoft }}>
              Mehr dazu
            </Text>
          </Press>
        </View>
      )}
      {children}
      {form.calendar.open ? (
        <DueCalendar
          value={values.dueOn}
          onChange={(dueOn) => pick(() => onChange({ dueOn }))()}
          days={days}
          today={today}
          calendar={form.calendar}
        />
      ) : null}
    </View>
  );
}

/**
 * When the homework is due and why it can't be saved, for the sheet's foot: right above the button, so
 * both stay in view while the student types. At large text they'd fill the screen there, and are the
 * form's `children` instead, with the calendar below them.
 */
export function HomeworkDue({
  values,
  onChange,
  next,
  onNext,
  today,
  problem,
  form,
  onFeel,
}: Pick<HomeworkFormProps, "values" | "onChange" | "today" | "form" | "onFeel"> & {
  /** The chosen course's next lesson, `"any"` before one is chosen (`DueChoice`). */
  readonly next: DueChoiceProps["next"];
  /** "Nächste Stunde" was picked. */
  readonly onNext: () => void;
  /** Why the homework can't be saved, or wasn't, as a sentence. */
  readonly problem?: string | undefined;
}) {
  return (
    <View style={styles.due}>
      <Shake times={form.shakes.due}>
        <DueChoice
          value={values.dueOn}
          next={next}
          onNext={() => {
            onFeel("tick");
            onNext();
          }}
          onChange={(dueOn) => {
            onFeel("tick");
            onChange({ dueOn });
          }}
          today={today}
          calendar={form.calendar}
        />
      </Shake>
      {problem === undefined ? null : <FormProblem problem={problem} />}
    </View>
  );
}

/** The sheet while no course is chosen for the term. The button below leads to the choice. */
export function NoCourses() {
  const { color } = Theme.useTheme();

  return (
    <View style={styles.none}>
      <Text variant="dates" accessibilityRole="header">
        Hausaufgabe
      </Text>
      <Text variant="callout" weight="bold" style={{ color: color.inkSoft }}>
        Du hast in diesem Halbjahr noch keine Kurse gewählt.
      </Text>
    </View>
  );
}

// Legacy's count. Core takes up to 4,000, so a longer text from elsewhere still saves (m1-screens.md).
const descriptionLimit = 500;

const styles = StyleSheet.create({
  // As tall with the word beside it as without, so nothing moves with the first letter.
  head: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: Tokens.space.md,
    minHeight: Tokens.layout.minTarget,
  },
  heading: { flexShrink: 1, borderRadius: Tokens.radius.cell },
  none: { gap: Tokens.space.md, paddingTop: Tokens.space.sm },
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
  line: { marginTop: Tokens.space.xs, gap: Tokens.space.md },
  more: { flexDirection: "row", gap: Tokens.space.lg, marginVertical: Tokens.space.xxs },
  moreButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: Tokens.space.sm,
    minHeight: Tokens.layout.minTarget,
    paddingHorizontal: Tokens.space.xs,
    borderRadius: Tokens.radius.cell,
    cursor: "pointer",
  },
  description: { marginVertical: Tokens.space.md, gap: Tokens.space.md },
  due: { gap: Tokens.space.md, marginBottom: Tokens.space.lg },
});
