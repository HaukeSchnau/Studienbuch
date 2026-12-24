import { Press } from "@stu/ui/Press";
import { Card } from "@stu/ui/Card";
import { Icon } from "@stu/ui/Icon";
import { StackingRow } from "@stu/ui/StackingRow";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLargeText } from "@stu/ui/useLargeText";
import { StyleSheet, View } from "react-native";

import { SubjectMarker } from "../subject/SubjectMarker.tsx";
import type { AgendaItem } from "./AgendaItem.ts";
import { ChangeNote } from "./ChangeNote.tsx";
import { NamedText } from "./NamedText.tsx";
import { Spoken } from "./Spoken.ts";
import { StandFoot } from "./StandFoot.tsx";

export interface AgendaCardProps {
  readonly items: ReadonlyArray<AgendaItem.Item>;
  /** In place of the rows, such as when school resumes after the holidays. */
  readonly notice?: AgendaItem.Notice | undefined;
  /** The Stand in the card's foot, once it is old. */
  readonly stand?: AgendaItem.Stand | undefined;
  /** Opens a lesson. Without it, rows open nothing and show no chevron. */
  readonly onOpen?: ((id: string) => void) | undefined;
}

/**
 * Legacy's "Das steht heute an:" card: a row per lesson with its subject's marker, past lessons
 * grey with a tick, the running one green with the minutes left, a yellow note on a change,
 * Entfall struck through in red (D76), an amber pill on a lesson with an exam, and a navy pill on
 * one with homework due.
 */
export function AgendaCard({ items, notice, stand, onOpen }: AgendaCardProps) {
  const { color } = Theme.useTheme();
  const large = useLargeText();

  return (
    <Card>
      {items.map((item, index) => (
        <View
          key={item.id}
          style={index === 0 ? undefined : [styles.divider, { borderTopColor: color.hairline }]}
        >
          {item.kind === "free" ? (
            <View accessible style={[styles.free, large ? null : styles.indent]}>
              <Text variant="footnote" style={{ color: color.inkSoft }}>
                {item.time}
              </Text>
              <Text
                variant="title3"
                weight="medium"
                style={[styles.italic, { color: color.inkSoft }]}
              >
                Freistunde
              </Text>
            </View>
          ) : (
            <Lesson lesson={item} onOpen={onOpen} />
          )}
        </View>
      ))}
      {notice === undefined ? null : (
        <View accessible style={styles.notice}>
          {notice.title === undefined ? null : (
            <Text variant="headline" weight="bold" style={{ color: color.ink }}>
              {notice.title}
            </Text>
          )}
          {notice.lines.map((line) => (
            <Text key={line} variant="callout" style={{ color: color.inkSoft }}>
              {line}
            </Text>
          ))}
        </View>
      )}
      {stand === undefined ? null : <StandFoot stand={stand} />}
    </Card>
  );
}

function Lesson({
  lesson,
  onOpen,
}: {
  readonly lesson: AgendaItem.Lesson;
  readonly onOpen: ((id: string) => void) | undefined;
}) {
  const { color } = Theme.useTheme();
  const large = useLargeText();
  const past = lesson.phase === "past";
  const running = lesson.phase === "now";

  const details = [lesson.teacher, lesson.room].flatMap((named) =>
    named === undefined ? [] : [named],
  );

  const content = (
    <>
      <StackingRow
        lead={
          <View style={past ? styles.dim : undefined}>
            <SubjectMarker mark={lesson.mark} size={marker} />
          </View>
        }
        trail={
          past ? (
            <Icon color={color.accent} name="check" />
          ) : onOpen === undefined ? null : (
            <Icon color={color.inkSoft} name="chevron" />
          )
        }
      >
        <View style={styles.text}>
          {running && lesson.remaining !== undefined ? (
            <View style={styles.running}>
              <View style={[styles.dot, { backgroundColor: color.accent }]} />
              <Text variant="footnote" style={{ color: color.ink }}>
                {lesson.remaining}
              </Text>
            </View>
          ) : (
            <Text variant="footnote" style={{ color: color.inkSoft }}>
              {lesson.time}
            </Text>
          )}
          <Text variant="title3">
            <Text
              variant="title3"
              style={[
                past ? { color: color.inkSoft } : null,
                lesson.off === undefined
                  ? null
                  : [styles.struck, { textDecorationColor: color.danger }],
              ]}
            >
              {lesson.subject}
            </Text>
            {lesson.off === undefined ? null : (
              <Text variant="subhead" weight="bold" style={{ color: color.danger }}>
                {`  ${lesson.off}`}
              </Text>
            )}
          </Text>
          {details.length === 0 ? null : (
            <Text variant="subhead" style={{ color: color.inkSoft }}>
              {details.map((named, index) => (
                <Text key={index === 0 ? "teacher" : "room"} variant="subhead">
                  {index === 0 ? null : " · "}
                  <NamedText named={named} />
                </Text>
              ))}
            </Text>
          )}
          {lesson.exam === undefined && lesson.homework !== true ? null : (
            <View style={styles.pills}>
              {lesson.exam === undefined ? null : (
                <View style={[styles.pill, { backgroundColor: color.warningTint }]}>
                  <Icon name="edit" color={color.warning} size={14} />
                  <Text variant="caption" weight="bold" style={{ color: color.warning }}>
                    {lesson.exam}
                  </Text>
                </View>
              )}
              {lesson.homework === true ? (
                <View style={[styles.pill, { backgroundColor: color.homework }]}>
                  <Icon name="book" color={color.onHomework} size={14} />
                  <Text variant="caption" weight="bold" style={{ color: color.onHomework }}>
                    {Spoken.homeworkOpen}
                  </Text>
                </View>
              ) : null}
            </View>
          )}
        </View>
      </StackingRow>
      {lesson.note === undefined ? null : (
        <ChangeNote text={lesson.note} style={large ? styles.noteBelow : styles.note} />
      )}
    </>
  );

  const tint = running ? { backgroundColor: color.accentTint } : null;

  return onOpen === undefined ? (
    <View accessible accessibilityLabel={Spoken.lesson(lesson)} style={[styles.row, tint]}>
      {content}
    </View>
  ) : (
    <Press
      accessibilityLabel={Spoken.lesson(lesson)}
      accessibilityRole="button"
      onPress={() => onOpen(lesson.id)}
      style={({ pressed }) => [
        styles.row,
        styles.pressable,
        tint,
        pressed ? { backgroundColor: color.accentTint } : null,
      ]}
    >
      {content}
    </Press>
  );
}

const marker = 40;

const styles = StyleSheet.create({
  divider: { borderTopWidth: StyleSheet.hairlineWidth },
  row: {
    justifyContent: "center",
    minHeight: 76,
    paddingVertical: Tokens.space.md,
    paddingHorizontal: Tokens.layout.cardPadding,
  },
  // Lined up with the lessons' text, past their markers.
  free: {
    justifyContent: "center",
    minHeight: 64,
    paddingVertical: Tokens.space.md,
    paddingHorizontal: Tokens.layout.cardPadding,
  },
  indent: { paddingLeft: Tokens.layout.cardPadding + marker + Tokens.space.md },
  italic: { fontStyle: "italic" },
  pressable: { cursor: "pointer" },
  text: { gap: 1 },
  // Only the art: opacity would take the text below 4.5:1, so a past subject greys by colour.
  dim: { opacity: 0.5 },
  running: { flexDirection: "row", alignItems: "center", gap: Tokens.space.xs },
  dot: { width: 8, height: 8, borderRadius: 4 },
  struck: { textDecorationLine: "line-through", textDecorationStyle: "solid" },
  // A stacked row has no free corner, so the note follows the text.
  noteBelow: {
    alignSelf: "flex-start",
    marginTop: Tokens.space.sm,
    transform: [{ rotate: "-1.5deg" }],
  },
  note: {
    position: "absolute",
    top: Tokens.space.sm,
    right: 46,
    transform: [{ rotate: "-3deg" }],
  },
  pills: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: Tokens.space.xs,
    marginTop: Tokens.space.xs,
  },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: Tokens.space.xs,
    paddingHorizontal: Tokens.space.sm,
    paddingVertical: Tokens.space.xxs,
    borderRadius: Tokens.radius.pill,
  },
  notice: {
    gap: Tokens.space.xs,
    paddingHorizontal: Tokens.layout.cardPadding,
    paddingVertical: Tokens.space.lg,
  },
});
