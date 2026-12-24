import { Homework, type CivilTime } from "@stu/core";
import { Icon } from "@stu/ui/Icon";
import { Press } from "@stu/ui/Press";
import { Shake } from "@stu/ui/Shake";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useFocusOnMount } from "@stu/ui/useFocusOnMount";
import { WritingField } from "@stu/ui/WritingField";
import { StyleSheet, View } from "react-native";

import type { Pickable } from "../calendar/Pickable.ts";
import { FormProblem } from "../refusal/FormProblem.tsx";
import type { SubjectMark } from "../subject/SubjectMark.ts";
import { DueChoice } from "./DueChoice.tsx";
import { SubjectRail } from "./SubjectRail.tsx";
import { useDescriptionOpen } from "./useDescriptionOpen.ts";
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

export interface HomeworkFormProps {
  /** "Hausaufgabe", or "Bearbeiten". */
  readonly heading: string;
  /** The word beside the heading that drops what was entered, once there is something to drop. */
  readonly leave: { readonly label: string; readonly onPress: () => void } | undefined;
  readonly values: Values;
  /** The fields the student just changed. */
  readonly onChange: (changes: Change) => void;
  readonly choices: ReadonlyArray<CourseChoice>;
  /** The chosen course's next lesson, `undefined` where the school has published none. */
  readonly next: CivilTime.PlainDate | undefined;
  /** "Nächste Stunde" was picked. */
  readonly onNext: () => void;
  /** The due dates the calendar offers. */
  readonly days: Pickable.Days;
  readonly today: CivilTime.PlainDate;
  /** Why the homework can't be saved, or wasn't, as a sentence. */
  readonly problem?: string | undefined;
  /** `useHomeworkForm`'s, whose button stands below the form. */
  readonly form: ReturnType<typeof useHomeworkForm>["form"];
  readonly onFeel: Feel;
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
  next,
  onNext,
  days,
  today,
  problem,
  form,
  onFeel,
}: HomeworkFormProps) {
  const { color } = Theme.useTheme();
  const title = useFocusOnMount();
  const description = useDescriptionOpen(values.description);

  const pick = (change: () => void) => () => {
    onFeel("tick");
    change();
  };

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
      {description.open ? (
        <View style={styles.description}>
          <WritingField
            label="Mehr dazu"
            value={values.description}
            onChangeText={(text) => onChange({ description: text })}
            autoFocus={description.opened}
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
            onPress={description.show}
            style={styles.moreButton}
          >
            <Icon name="lines" color={color.inkSoft} size={20} />
            <Text variant="subhead" weight="heavy" style={{ color: color.inkSoft }}>
              Mehr dazu
            </Text>
          </Press>
        </View>
      )}
      <Shake times={form.shakes.due}>
        <DueChoice
          value={values.dueOn}
          next={values.courseId === null ? "any" : next}
          onNext={pick(onNext)}
          onChange={(dueOn) => pick(() => onChange({ dueOn }))()}
          days={days}
          today={today}
        />
      </Shake>
      {problem === undefined ? null : (
        <View style={styles.problem}>
          <FormProblem problem={problem} />
        </View>
      )}
    </View>
  );
}

/** The sheet for the moment until the student's draft is read, as tall as it will be. */
export function OpeningForm({ heading }: { readonly heading: string }) {
  return (
    <View style={styles.opening}>
      <View style={styles.head}>
        <View tabIndex={-1} style={styles.heading}>
          <Text variant="dates" accessibilityRole="header">
            {heading}
          </Text>
        </View>
      </View>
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
  // The heading, the stickers, the line, "Mehr dazu" and the date.
  opening: { height: 320 },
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
  line: { marginTop: Tokens.space.sm },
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
  description: { marginVertical: Tokens.space.md },
  problem: { marginTop: Tokens.space.md },
});
