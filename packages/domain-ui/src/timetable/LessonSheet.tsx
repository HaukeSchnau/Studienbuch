import { Press } from "@stu/ui/Press";
import { Button } from "@stu/ui/Button";
import { Heading } from "@stu/ui/Heading";
import { Icon } from "@stu/ui/Icon";
import { Link, type LinkProps } from "@stu/ui/Link";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useFocusOnMount } from "@stu/ui/useFocusOnMount";
import { useLargeText } from "@stu/ui/useLargeText";
import { useLingeringOrder } from "@stu/ui/useLingeringOrder";
import { StyleSheet, View } from "react-native";

import { HomeworkItem } from "../homework/HomeworkItem.ts";
import { HomeworkRow } from "../homework/HomeworkRow.tsx";
import type { AgendaItem } from "./AgendaItem.ts";
import { ChangeNote } from "./ChangeNote.tsx";
import { Spoken } from "./Spoken.ts";
import { Struck } from "./Struck.tsx";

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
  onToggle,
  onOpenHomework,
  onAdd,
  report,
  onClose,
  focuses = false,
}: LessonSheetProps) {
  const { color } = Theme.useTheme();
  const large = useLargeText();
  const shown = useLingeringOrder(homework ?? [], (item) => item.id, HomeworkItem.linger);

  return (
    <View style={styles.sheet}>
      <View style={large ? styles.under : styles.besideHead}>
        <View style={styles.name}>
          {focuses ? <Focused name={lesson.subject} /> : <Name name={lesson.subject} />}
          <View style={styles.when}>
            {[lesson.day, lesson.hours].map((each) => (
              <Text key={each} variant="callout" weight="bold" style={{ color: color.inkSoft }}>
                {each}
              </Text>
            ))}
          </View>
        </View>
        <Press
          accessibilityRole="button"
          accessibilityLabel="Schließen"
          onPress={onClose}
          style={({ pressed }) => [styles.close, pressed ? styles.pressed : null]}
        >
          <Icon name="cross" color={color.inkSoft} />
        </Press>
      </View>
      {lesson.off === undefined ? null : (
        <Heading variant="dates" style={{ color: color.danger }}>
          {lesson.off}
        </Heading>
      )}
      {lesson.note === undefined ? null : <ChangeNote text={lesson.note} style={styles.note} />}
      {lesson.phrase === undefined ? null : <Text variant="callout">{lesson.phrase}</Text>}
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
        <Text
          variant="headline"
          weight="bold"
          accessibilityRole="header"
          aria-level={2}
          style={styles.section}
        >
          Hausaufgaben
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

const Name = ({ name }: { readonly name: string }) => (
  <Heading variant="dates" accessibilityRole="header">
    {name}
  </Heading>
);

/** The name as it takes the focus, so a screen reader and Tab go on from it. */
function Focused({ name }: { readonly name: string }) {
  const focus = useFocusOnMount();

  return (
    // Without `accessible` the phones have no view here to give the focus to.
    <View ref={focus} accessible tabIndex={-1}>
      <Name name={name} />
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

  if (named === undefined) return null;

  return (
    <View accessible accessibilityLabel={`${label}: ${Spoken.named(named)}`} style={styles.fact}>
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
  close: {
    width: 44,
    height: 44,
    marginTop: -Tokens.space.sm,
    marginRight: -Tokens.space.md,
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
  facts: { flexDirection: "row", flexWrap: "wrap", columnGap: Tokens.space.xl },
  fact: { flexGrow: 1, flexBasis: 130, marginVertical: Tokens.space.sm },
  // Its smaller letters then stand on the same line as the new value's.
  was: { marginBottom: Tokens.space.xxs },
  values: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "flex-end",
    columnGap: Tokens.space.sm,
  },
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
