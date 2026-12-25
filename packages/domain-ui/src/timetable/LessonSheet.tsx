import { Press } from "@stu/ui/Press";
import { Button } from "@stu/ui/Button";
import { Icon } from "@stu/ui/Icon";
import { Link, type LinkProps } from "@stu/ui/Link";
import { StackingRow } from "@stu/ui/StackingRow";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useHeadingFit } from "@stu/ui/useHeadingFit";
import { useLargeText } from "@stu/ui/useLargeText";
import { useLingeringOrder } from "@stu/ui/useLingeringOrder";
import { StyleSheet, View } from "react-native";

import { HomeworkItem } from "../homework/HomeworkItem.ts";
import { HomeworkRow } from "../homework/HomeworkRow.tsx";
import { SubjectMarker } from "../subject/SubjectMarker.tsx";
import type { AgendaItem } from "./AgendaItem.ts";
import { ChangeNote } from "./ChangeNote.tsx";
import { NamedText } from "./NamedText.tsx";
import { Spoken } from "./Spoken.ts";

export interface LessonSheetProps {
  readonly lesson: AgendaItem.Detail;
  /** The course's homework as the panel shows it. `undefined` while the notebook is locked. */
  readonly homework: ReadonlyArray<HomeworkItem.Item> | undefined;
  readonly onToggle: (id: string, done: boolean) => void;
  readonly onOpenHomework: (id: string) => void;
  /** "Hausaufgabe eintragen", due at the next lesson. Absent while the notebook is locked. */
  readonly onAdd?: (() => void) | undefined;
  /** "Fehler melden", a mail to us about this lesson: an anchor's `href` on the web, else `onPress`. */
  readonly report: Pick<LinkProps, "href" | "onPress">;
  readonly onClose: () => void;
}

/**
 * The lesson sheet, a tap on a lesson away: when it is, what changed with the school's phrase for
 * it, who teaches it where, the course's homework as the list's rows, and "Hausaufgabe eintragen"
 * due at the course's next lesson, and "Fehler melden" for a lesson the import got wrong, where
 * legacy let the student edit it. It stands in for legacy's course page until Noten (M4).
 */
export function LessonSheet({
  lesson,
  homework,
  onToggle,
  onOpenHomework,
  onAdd,
  report,
  onClose,
}: LessonSheetProps) {
  const { color } = Theme.useTheme();
  const { size, line, weight } = Tokens.type.title2;
  const subject = useHeadingFit(lesson.subject, { size, line, weight });
  const shown = useLingeringOrder(homework ?? [], (item) => item.id, HomeworkItem.linger);

  return (
    <View style={styles.sheet}>
      <StackingRow
        lead={<SubjectMarker mark={lesson.mark} size={44} />}
        trail={
          <Press
            accessibilityRole="button"
            accessibilityLabel="Schließen"
            onPress={onClose}
            style={({ pressed }) => [styles.close, pressed ? styles.pressed : null]}
          >
            <Icon name="cross" color={color.inkSoft} />
          </Press>
        }
      >
        <Text
          variant="title2"
          {...subject.props}
          accessibilityRole="header"
          accessibilityLabel={[lesson.subject, lesson.off ?? []].flat().join(", ")}
          style={subject.style}
        >
          <Text
            variant="title2"
            maxFontSizeMultiplier={subject.props.maxFontSizeMultiplier}
            style={[
              subject.style,
              lesson.off === undefined
                ? null
                : [styles.struck, { textDecorationColor: color.danger }],
            ]}
          >
            {subject.text}
          </Text>
          {lesson.off === undefined ? null : (
            <Text variant="headline" weight="bold" style={{ color: color.danger }}>
              {`  ${lesson.off}`}
            </Text>
          )}
        </Text>
      </StackingRow>
      <Text variant="callout" style={{ color: color.inkSoft }}>
        {lesson.when}
      </Text>
      {lesson.note === undefined ? null : <ChangeNote text={lesson.note} style={styles.note} />}
      {lesson.phrase === undefined ? null : <Text variant="callout">{lesson.phrase}</Text>}
      {lesson.exam === undefined ? null : (
        <View style={[styles.exam, { backgroundColor: color.warningTint }]}>
          <Icon name="edit" color={color.warning} size={18} />
          <Text variant="callout" weight="bold" style={{ color: color.warning }}>
            {lesson.exam}
          </Text>
        </View>
      )}
      <View>
        <Fact label="Lehrkraft" named={lesson.teacher} />
        <Fact label="Raum" named={lesson.room} />
      </View>
      <View>
        <Text
          variant="headline"
          weight="bold"
          accessibilityRole="header"
          aria-level={2}
          style={styles.section}
        >
          {`Hausaufgaben in ${lesson.subject}`}
        </Text>
        {homework === undefined ? (
          <Text variant="subhead" style={{ color: color.inkSoft }}>
            {HomeworkItem.locked.text}
          </Text>
        ) : shown.length === 0 ? (
          <Text variant="subhead" style={{ color: color.inkSoft }}>
            Keine Hausaufgaben offen.
          </Text>
        ) : (
          shown.map((item, index) => (
            <HomeworkRow
              key={item.id}
              item={item}
              onToggle={onToggle}
              onOpen={onOpenHomework}
              divided={index > 0}
            />
          ))
        )}
      </View>
      {onAdd === undefined ? null : (
        <View style={styles.add}>
          <Button block icon="plus" label="Hausaufgabe eintragen" onPress={onAdd} />
          <Text variant="footnote" style={[styles.due, { color: color.inkSoft }]}>
            {lesson.due}
          </Text>
        </View>
      )}
      <View style={styles.report}>
        <Text variant="subhead" style={{ color: color.inkSoft }}>
          Stimmt hier etwas nicht?
        </Text>
        <Link label="Fehler melden" variant="subhead" {...report} />
      </View>
    </View>
  );
}

/** "Lehrkraft" with the teacher, the one before a change struck through. Absent without one. */
function Fact({
  label,
  named,
}: {
  readonly label: string;
  readonly named: AgendaItem.Named | undefined;
}) {
  const { color } = Theme.useTheme();
  const large = useLargeText();

  if (named === undefined) return null;

  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${Spoken.named(named)}`}
      style={[styles.fact, large ? null : styles.beside, { borderTopColor: color.hairline }]}
    >
      <Text variant="callout" style={{ color: color.inkSoft }}>
        {label}
      </Text>
      <Text variant="callout" style={large ? null : styles.factValue}>
        <NamedText named={named} variant="callout" />
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: { gap: Tokens.space.sm },
  struck: { textDecorationLine: "line-through", textDecorationStyle: "solid" },
  close: {
    width: 44,
    height: 44,
    marginRight: -Tokens.space.sm,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: Tokens.radius.pill,
    cursor: "pointer",
  },
  pressed: { opacity: 0.6 },
  note: {
    alignSelf: "flex-start",
    marginVertical: Tokens.space.xs,
    transform: [{ rotate: "-1.5deg" }],
  },
  fact: { paddingVertical: Tokens.space.md, borderTopWidth: StyleSheet.hairlineWidth },
  beside: { flexDirection: "row", justifyContent: "space-between", gap: Tokens.space.md },
  factValue: { flexShrink: 1, textAlign: "right" },
  section: { marginTop: Tokens.space.md, marginBottom: Tokens.space.xs },
  exam: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: Tokens.space.xs,
    paddingHorizontal: Tokens.space.sm,
    paddingVertical: Tokens.space.xs,
    borderRadius: Tokens.radius.pill,
  },
  add: { gap: Tokens.space.xs, marginTop: Tokens.space.lg },
  due: { textAlign: "center" },
  report: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "center",
    columnGap: Tokens.space.xs,
    marginTop: Tokens.space.md,
  },
});
