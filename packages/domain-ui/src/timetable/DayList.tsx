import { Drawing } from "@stu/ui/Drawing";
import { Icon, type IconName } from "@stu/ui/Icon";
import { Press } from "@stu/ui/Press";
import { SubjectBlob } from "@stu/ui/SubjectBlob";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import type { ReactNode } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";

import { ExamLine } from "../exam/ExamLine.ts";
import { SubjectSticker } from "../subject/SubjectSticker.tsx";
import type { AgendaItem } from "./AgendaItem.ts";
import { CellWords } from "./CellWords.ts";
import { DayArt } from "./DayArt.ts";
import { DayLine } from "./DayLine.ts";
import { Spoken } from "./Spoken.ts";
import { QuietLine, StandLine } from "./StandFoot.tsx";

export interface DayListProps {
  readonly items: ReadonlyArray<AgendaItem.Item>;
  /** In place of the lessons, such as when school resumes after the holidays. */
  readonly notice?: AgendaItem.Notice | undefined;
  /** What the app has to say under the list, before the Stand. */
  readonly note?: ReactNode;
  /** The Stand under the list, once it is old. */
  readonly stand?: AgendaItem.Stand | undefined;
  /** `AgendaItem.lastCourses`, under the list. */
  readonly lastCourses?: string | undefined;
  readonly onOpen: (id: string) => void;
}

/**
 * A day at large text sizes, on the Übersicht and in Meine Woche (D147): its lessons one under the
 * other on the canvas, each by its sticker, and the lesson running now in its subject's full colour.
 */
export function DayList({ items, notice, note, stand, lastCourses, onOpen }: DayListProps) {
  const { color } = Theme.useTheme();
  const stacked = useStacked();

  return (
    <View>
      {items.map((item) =>
        item.kind === "free" ? (
          <View key={item.id} accessible style={[styles.row, stacked ? styles.stacked : null]}>
            <Drawing xml={DayArt.free} size={sticker} />
            <View style={stacked ? null : styles.text}>
              <Text variant="title2" weight="black" style={{ color: color.inkSoft }}>
                Freistunde
              </Text>
              <Line text={timesOf(item.time)} color={color.inkSoft} />
            </View>
          </View>
        ) : (
          <Lesson key={item.id} lesson={item} onOpen={onOpen} />
        ),
      )}
      {notice === undefined ? null : (
        <View accessible style={styles.notice}>
          {notice.title === undefined ? null : (
            <Text variant="title2" weight="black">
              {notice.title}
            </Text>
          )}
          {notice.lines.map((line) => (
            <Line key={line} text={line} color={color.inkSoft} />
          ))}
        </View>
      )}
      {lastCourses === undefined ? null : <QuietLine text={lastCourses} />}
      {note}
      {stand === undefined ? null : <StandLine stand={stand} />}
    </View>
  );
}

const sticker = 56;

/** Whether a word needs the row's whole width, from double size on, so the sticker goes above it. */
const useStacked = () => useWindowDimensions().fontScale >= 2;

/** "8:00 bis 9:30" for "08:00–09:30". */
const timesOf = (time: string) => time.replace("–", " bis ").replaceAll(/\b0(?=\d:)/gu, "");

function Lesson({
  lesson,
  onOpen,
}: {
  readonly lesson: AgendaItem.Lesson;
  readonly onOpen: (id: string) => void;
}) {
  const { color, subject } = Theme.useTheme();
  const stacked = useStacked();
  const { mark, off, teacher, room, note, exam, phase, remaining } = lesson;
  const running = phase === "now";
  const ink = running ? "#FFFFFF" : phase === "past" ? color.inkSoft : color.ink;
  const moved = room?.was !== undefined && room.now !== "";
  const taught = teacher?.was !== undefined && teacher.now !== "";

  return (
    <Press
      accessibilityLabel={Spoken.lesson(lesson)}
      accessibilityRole="button"
      gives="cell"
      onPress={() => onOpen(lesson.id)}
      style={[
        styles.row,
        styles.pressable,
        stacked ? styles.stacked : null,
        running ? { backgroundColor: subject[mark.slot].fill } : null,
      ]}
    >
      <View style={phase === "past" ? styles.quiet : null}>
        {mark.art === undefined ? (
          <SubjectBlob
            drawing={undefined}
            label={mark.letters}
            tint={off === undefined ? subject[mark.slot].tint : color.hairline}
            ink={off === undefined ? subject[mark.slot].text : color.inkSoft}
            seed={mark.seed}
            size={sticker}
          />
        ) : (
          <SubjectSticker art={mark.art} size={sticker} grey={off !== undefined} />
        )}
      </View>
      <View style={stacked ? null : styles.text}>
        <Text
          variant="title2"
          weight="black"
          style={[
            { color: off === undefined ? ink : color.inkSoft },
            off === undefined ? null : styles.struck,
          ]}
        >
          {lesson.subject}
        </Text>
        <Line
          text={remaining === undefined ? timesOf(lesson.time) : remaining.replace("Noch", "noch")}
          color={ink}
        />
        {off === undefined ? null : <Line text={off} color={color.danger} />}
        {off !== undefined || room === undefined || room.now === "" ? null : moved ? (
          <Note text={DayLine.roomName(room.now)} />
        ) : (
          <Line text={DayLine.roomName(room.now)} color={ink} />
        )}
        {off === undefined && taught ? <Note text={teacher.now} /> : null}
        {off !== undefined ||
        note === undefined ||
        taught ||
        (moved && !CellWords.isUntaught(lesson)) ? null : (
          <Note text={note} />
        )}
        {exam === undefined ? null : (
          <Mark icon="edit" text={ExamLine.short(exam)} fill={color.exam} ink={color.onExam} />
        )}
        {lesson.homework === true ? (
          <Mark
            icon="book"
            text={Spoken.homeworkOpen}
            fill={color.homework}
            ink={color.onHomework}
          />
        ) : null}
      </View>
    </Press>
  );
}

function Line({ text, color }: { readonly text: string; readonly color: string }) {
  return (
    <Text variant="headline" weight="bold" style={{ color }}>
      {text}
    </Text>
  );
}

/** What a change brought, on the yellow note. */
function Note({ text }: { readonly text: string }) {
  const { color } = Theme.useTheme();

  return (
    <View style={[styles.note, { backgroundColor: color.note }]}>
      <Text variant="headline" weight="heavy" style={{ color: color.noteInk }}>
        {text}
      </Text>
    </View>
  );
}

/** An exam or open homework, straight and round, so it never reads as the note of a change. */
function Mark({
  icon,
  text,
  fill,
  ink,
}: {
  readonly icon: IconName;
  readonly text: string;
  readonly fill: string;
  readonly ink: string;
}) {
  return (
    <View style={[styles.mark, { backgroundColor: fill }]}>
      <Icon name={icon} color={ink} size={18} />
      <Text variant="subhead" weight="heavy" style={[styles.markText, { color: ink }]}>
        {text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  // The running lesson's colour reaches past the margin, so every row's text keeps one left edge.
  row: {
    flexDirection: "row",
    gap: Tokens.space.lg,
    marginHorizontal: -Tokens.space.md,
    paddingHorizontal: Tokens.space.md,
    paddingVertical: Tokens.space.md,
    borderRadius: Tokens.radius.card,
  },
  stacked: { flexDirection: "column", gap: Tokens.space.xs },
  pressable: { cursor: "pointer" },
  quiet: { opacity: 0.6 },
  text: { flex: 1 },
  struck: { textDecorationLine: "line-through" },
  note: {
    alignSelf: "flex-start",
    marginTop: Tokens.space.xxs,
    paddingHorizontal: Tokens.space.sm,
    paddingVertical: Tokens.space.xxs,
    borderTopLeftRadius: 2,
    borderTopRightRadius: 2,
    borderBottomLeftRadius: 2,
    borderBottomRightRadius: 9,
    transform: [{ rotate: "-2deg" }],
    boxShadow: "0 2px 3px rgba(32, 55, 85, 0.18)",
  },
  mark: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: Tokens.space.xs,
    marginTop: Tokens.space.xs,
    paddingHorizontal: Tokens.space.sm,
    paddingVertical: Tokens.space.xxs,
    borderRadius: Tokens.radius.tile,
  },
  markText: { flexShrink: 1 },
  notice: { gap: Tokens.space.xs, paddingVertical: Tokens.space.md },
});
