import { Button } from "@stu/ui/Button";
import { FocusedTitle } from "@stu/ui/FocusedTitle";
import { Heading } from "@stu/ui/Heading";
import { Icon } from "@stu/ui/Icon";
import { Link, type LinkProps } from "@stu/ui/Link";
import { SheetClose } from "@stu/ui/SheetClose";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLargeText } from "@stu/ui/useLargeText";
import { useLingeringOrder } from "@stu/ui/useLingeringOrder";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { HomeworkItem } from "../homework/HomeworkItem.ts";
import { HomeworkRow, type HomeworkRowProps } from "../homework/HomeworkRow.tsx";
import type { AgendaItem } from "./AgendaItem.ts";
import { ChangeNote } from "./ChangeNote.tsx";
import { Spoken } from "./Spoken.ts";
import { Struck } from "./Struck.tsx";

export interface LessonSheetProps {
  readonly lesson: AgendaItem.Detail;
  /** The course's homework as the panel shows it. `undefined` while the notebook is locked. */
  readonly homework: ReadonlyArray<HomeworkItem.Item> | undefined;
  /** Marks a homework, from the box that was tapped (`useTicks`). */
  readonly onTick: HomeworkRowProps["onTick"];
  /** "Rückgängig", while the last tick can be taken back. */
  readonly undo?: ReactNode;
  readonly onOpenHomework: (id: string) => void;
  /** "Hausaufgabe eintragen", due at the next lesson. Absent while the notebook is locked. */
  readonly onAdd?: (() => void) | undefined;
  /** "Fehler melden", a mail to us about this lesson: an anchor's `href` on the web, else `onPress`. */
  readonly report: Pick<LinkProps, "href" | "onPress">;
  readonly onClose: () => void;
  /** Its name takes the focus as it appears, beside a page that stays in use. */
  readonly focuses?: boolean;
}

/**
 * The lesson sheet, a tap on a lesson away: when it is, what changed with the school's phrase for
 * it, who teaches it where, the course's homework as the list's rows, and "Hausaufgabe eintragen"
 * due at the course's next lesson, and "Fehler melden" for a lesson the import got wrong, where
 * legacy let the student edit it. Its name stands beside the sheet's head, the lesson's sticker.
 */
export function LessonSheet({
  lesson,
  homework,
  onTick,
  undo,
  onOpenHomework,
  onAdd,
  report,
  onClose,
  focuses = false,
}: LessonSheetProps) {
  const { color } = Theme.useTheme();
  const large = useLargeText();
  const shown = useLingeringOrder(homework ?? [], (item) => item.id, HomeworkItem.linger);

  const name = (
    <Heading variant="dates" accessibilityRole="header">
      {lesson.subject}
    </Heading>
  );

  return (
    <View style={styles.sheet}>
      <View style={large ? styles.under : styles.besideHead}>
        <View style={styles.name}>
          {focuses ? <FocusedTitle>{name}</FocusedTitle> : name}
          <View style={styles.when}>
            {[lesson.day, lesson.hours].map((each) => (
              <Text key={each} variant="callout" weight="bold" style={{ color: color.inkSoft }}>
                {each}
              </Text>
            ))}
          </View>
        </View>
        <SheetClose onPress={onClose} style={styles.close} />
      </View>
      {lesson.off === undefined ? null : (
        <Heading variant="dates" style={{ color: color.danger }}>
          {lesson.off}
        </Heading>
      )}
      {lesson.note === undefined ? null : <ChangeNote text={lesson.note} style={styles.note} />}
      {lesson.phrase === undefined ? null : <Text variant="callout">{lesson.phrase}</Text>}
      {lesson.elsewhere === undefined ? null : <Text variant="callout">{lesson.elsewhere}</Text>}
      {lesson.exam === undefined ? null : (
        <View style={[styles.exam, { backgroundColor: color.exam }]}>
          <Icon name="edit" color={color.onExam} size={18} />
          <Text variant="callout" weight="heavy" style={[styles.examText, { color: color.onExam }]}>
            {lesson.exam}
          </Text>
        </View>
      )}
      <View style={large ? null : styles.facts}>
        <Fact label="Raum" named={lesson.room} quiet={lesson.off !== undefined} />
        <Fact label="Lehrkraft" named={lesson.teacher} quiet={lesson.off !== undefined} />
      </View>
      <View>
        <View style={styles.section}>
          <Text variant="headline" weight="bold" accessibilityRole="header" aria-level={2}>
            Hausaufgaben
          </Text>
          {undo}
        </View>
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
              onTick={onTick}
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

/** "Raum" over the room, large, with the one before a change struck through beside it. Absent without one. */
function Fact({
  label,
  named,
  quiet,
}: {
  readonly label: string;
  readonly named: AgendaItem.Named | undefined;
  /** On a lesson that is off, which nobody goes to. */
  readonly quiet: boolean;
}) {
  const { color } = Theme.useTheme();
  const large = useLargeText();

  if (named === undefined) return null;

  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${Spoken.named(named)}`}
      style={[styles.fact, large ? null : styles.beside]}
    >
      <Text variant="subhead" weight="bold" style={{ color: color.inkSoft }}>
        {label}
      </Text>
      <View style={styles.values}>
        {named.now === "" ? null : (
          <Text variant="dates" style={{ color: quiet ? color.inkSoft : color.ink }}>
            {named.now}
          </Text>
        )}
        {named.was === undefined ? null : (
          // In a box of its own: the phones move the line by what the row moves the word.
          <View style={styles.was}>
            <Struck by={2} color={color.danger}>
              <Text variant="headline" weight="bold" style={{ color: color.inkSoft }}>
                {named.was}
              </Text>
            </Struck>
          </View>
        )}
      </View>
    </View>
  );
}

const head = Tokens.layout.sheetHead;

const styles = StyleSheet.create({
  sheet: { gap: Tokens.space.sm },
  besideHead: {
    marginLeft: head.left + head.size + Tokens.space.xs - Tokens.layout.margin,
    minHeight: Tokens.layout.minTarget,
    flexDirection: "row",
    alignItems: "flex-start",
  },
  under: {
    marginTop: head.size - head.over - Tokens.space.lg,
    flexDirection: "row",
    alignItems: "flex-start",
  },
  name: { flex: 1, minWidth: 0 },
  when: { flexDirection: "row", flexWrap: "wrap", columnGap: Tokens.space.sm },
  close: { marginTop: -Tokens.space.sm, marginRight: -Tokens.space.md },
  note: {
    alignSelf: "flex-start",
    marginVertical: Tokens.space.xs,
    transform: [{ rotate: "-1.5deg" }],
  },
  facts: { flexDirection: "row", flexWrap: "wrap", columnGap: Tokens.space.xl },
  fact: { marginVertical: Tokens.space.sm },
  beside: { flexGrow: 1, flexBasis: 130 },
  // Its smaller letters then stand on the same line as the new value's.
  was: { marginBottom: Tokens.space.xxs },
  values: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "flex-end",
    columnGap: Tokens.space.sm,
  },
  // As tall as "Rückgängig", so nothing moves as it comes and goes.
  section: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    alignContent: "center",
    justifyContent: "space-between",
    minHeight: Tokens.layout.minTarget + Tokens.space.xs,
  },
  exam: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: Tokens.space.xs,
    paddingHorizontal: Tokens.space.sm,
    paddingVertical: Tokens.space.xs,
    borderRadius: Tokens.radius.pill,
  },
  examText: { flexShrink: 1 },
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
