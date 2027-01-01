import { DateText } from "@stu/core";
import { Arrive } from "@stu/ui/Arrive";
import { Drawing } from "@stu/ui/Drawing";
import { Icon, type IconName } from "@stu/ui/Icon";
import { Perch } from "@stu/ui/Perch";
import { Press } from "@stu/ui/Press";
import { Text } from "@stu/ui/Text";
import { TextWidth } from "@stu/ui/TextWidth";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { Rider } from "@stu/ui/Trail";
import type { Crowd } from "@stu/ui/wave";
import * as Arr from "effect/Array";
import { type ComponentRef, type ReactNode, useRef } from "react";
import { StyleSheet, View, type ViewStyle } from "react-native";

import { ExamLine } from "../exam/ExamLine.ts";
import { LessonSticker } from "../subject/LessonSticker.tsx";
import { AgendaItem } from "./AgendaItem.ts";
import { CellWords } from "./CellWords.ts";
import { DayArt } from "./DayArt.ts";
import { DayLine } from "./DayLine.ts";
import { DayNames } from "./DayNames.ts";
import { Spoken } from "./Spoken.ts";
import { Struck } from "./Struck.tsx";

/** Around the word on a note or an exam's pill. */
const paper = Tokens.space.xs + Tokens.space.xxs;

/**
 * How a day's labels are written: with room for the room, on a crowded day without, and on a wide page
 * with the subject's whole name and the time and room on one line.
 */
const looks = {
  usual: { name: 14.5, line: 13, note: 12.5, leading: { name: 18, line: 16 } },
  close: { name: 13, line: 12.5, note: 12.5, leading: { name: 18, line: 16 } },
  wide: { name: 17, line: 15, note: 13, leading: { name: 22, line: 20 } },
};

export type Look = keyof typeof looks;

/** A line under a sticker: the time, the room, what changed on the yellow note, an exam's pill. */
interface LabelLine extends TextWidth.Fitted {
  readonly kind: "plain" | "note" | "exam" | "off";
}

export interface Label {
  readonly name: TextWidth.Fitted;
  readonly lines: ReadonlyArray<LabelLine>;
  /** The marks on the sticker of a crowded day, whose labels have no room for them. */
  readonly changed: boolean;
  readonly exam: boolean;
}

const onPaper = (kind: LabelLine["kind"]) => kind === "note" || kind === "exam";

/** What a note or a pill needs beyond its line: the paper's edges, a note's tilt and its shadow. */
const paperMore = 6;

/** How high the tallest of `labels` is, papers included: an old Stand's line covers what is below. */
export const heightOf = (labels: ReadonlyArray<Label>, look: Look, scale: number) => {
  const { name, line } = looks[look].leading;

  return Math.max(
    0,
    ...labels.map(
      ({ lines }) =>
        scale * (name + lines.length * line) +
        paperMore * lines.filter(({ kind }) => onPaper(kind)).length +
        2,
    ),
  );
};

/** What stands under a stop: on a crowded day its name and time, else its room and changes too. */
const labelOf = (
  stop: DayLine.Stop,
  name: TextWidth.Fitted,
  slot: number,
  scale: number,
  look: Look,
  news: DayLine.News | undefined,
): Label => {
  const room = slot - 2;
  const sizes = looks[look];

  const line = (
    kind: LabelLine["kind"],
    ...texts: readonly [string, ...ReadonlyArray<string>]
  ): LabelLine => ({
    kind,
    ...TextWidth.fit({ texts }, kind === "plain" ? "700" : "800", {
      size: (kind === "plain" ? sizes.line : sizes.note) * scale,
      room: onPaper(kind) ? room - 2 * paper : room,
    }),
  });

  // A time is never shortened. On the most crowded days it gets as small as its slot: fitted at twice
  // the size, because `fit` abbreviates what would go below 11.
  const clock = TextWidth.fit({ texts: [DateText.time(DayLine.startOf(stop))] }, "700", {
    size: 2 * sizes.line * scale,
    room: 2 * slot,
  });

  const time: LabelLine = { kind: "plain", text: clock.text, size: clock.size / 2 };

  if (stop.kind === "free" || news === "off") {
    return { name, lines: [time], changed: false, exam: false };
  }

  const { teacher, room: place, off, note, exam } = stop;

  if (look === "close") {
    return {
      name,
      lines: [time],
      changed: note !== undefined,
      exam: exam !== undefined,
    };
  }

  const moved = place?.was !== undefined && place.now !== "";
  const taught = teacher?.was !== undefined && teacher.now !== "";

  // A new teacher or room says the change by itself, but not that nobody takes the lesson over.
  const word: ReadonlyArray<LabelLine> =
    note === undefined || taught || (moved && !CellWords.isUntaught(stop))
      ? []
      : [line("note", note, AgendaItem.shortChange(note))];

  // A wide page has room for the time and the room on one line, unless the day is full.
  const both = `${DateText.time(DayLine.startOf(stop))}, ${place?.now ?? ""}`;

  const fits =
    TextWidth.fitting([both], "700", { size: sizes.line * scale, room })?.size ===
    sizes.line * scale;

  if (look === "wide" && off === undefined && place !== undefined && place.now !== "" && fits) {
    return {
      name,
      changed: false,
      exam: false,
      lines: [
        line("plain", both),
        ...(taught ? [line("note", teacher.now)] : []),
        ...(moved ? [line("note", "neuer Raum")] : []),
        ...word,
        ...(exam === undefined ? [] : [line("exam", ExamLine.short(exam))]),
      ],
    };
  }

  return {
    name,
    changed: false,
    exam: false,
    lines: [
      time,
      ...(off === undefined
        ? [
            ...(place === undefined || place.now === ""
              ? []
              : [line(moved ? "note" : "plain", place.now)]),
            ...(taught ? [line("note", teacher.now)] : []),
            ...word,
          ]
        : [line(news?.missed.includes(stop.id) === true ? "plain" : "off", off), ...word]),
      // A lesson may be off because of its exam.
      ...(exam === undefined ? [] : [line("exam", ExamLine.short(exam))]),
    ],
  };
};

/** A day's `stops`, each with its label in a slot `slot` points wide. */
export const labelled = (
  stops: ReadonlyArray<DayLine.Stop>,
  slot: number,
  scale: number,
  look: Look,
  /** Good news isn't red, and on a day off the words above say it for every lesson. */
  news?: DayLine.News,
): ReadonlyArray<{ readonly stop: DayLine.Stop; readonly label: Label }> => {
  const names = DayNames.of(stops, {
    size: looks[look].name,
    room: slot - 2,
    scale,
    wide: look === "wide",
  });

  return Arr.zipWith(stops, names, (stop, name) => ({
    stop,
    label: labelOf(stop, name, slot, scale, look, news),
  }));
};

/** What good news puts in the place of a missed lesson's sticker. */
export interface Missed {
  /** The cup for sleeping in, or nothing. */
  readonly cup: boolean;
  /** Every lesson of the day is off. */
  readonly all: boolean;
  /** Milliseconds until its sticker hops off, or the cup lands, on the one time it moves. */
  readonly moves?: number | undefined;
  readonly to: "offLeft" | "offRight";
}

/** A lesson on the wave: its sticker on the line and its label under it, one button to its sheet. */
export function DayStop({
  stop,
  over,
  label,
  x,
  slot,
  height,
  look,
  crowd,
  top,
  scale,
  delay,
  missed,
  onOpen,
}: {
  readonly stop: DayLine.Stop;
  /** The marker has passed it. */
  readonly over: boolean;
  readonly label: Label;
  readonly x: number;
  readonly slot: number;
  readonly height: number;
  readonly look: Look;
  readonly crowd: Crowd;
  /** Where the label starts under the wave's top. */
  readonly top: number;
  readonly scale: number;
  readonly delay: number;
  readonly missed?: Missed | undefined;
  readonly onOpen: (id: string) => void;
}) {
  const { color } = Theme.useTheme();
  const { leading } = looks[look];
  // The sticker is still landing when a page has just loaded, and has no size until then.
  const around = useRef<ComponentRef<typeof View>>(null);
  const place = [styles.slot, { left: x - slot / 2, width: slot, height }];

  const off = stop.kind === "lesson" && stop.off !== undefined;
  const quiet = off || over || stop.kind === "free";

  const sticker =
    stop.kind === "free" ? (
      <Drawing xml={DayArt.free} size={crowd.size} />
    ) : (
      <LessonSticker mark={stop.mark} off={off && missed === undefined} size={crowd.size} />
    );

  const content = (
    <>
      {missed === undefined ? (
        <Rider x={x} crowd={crowd} delay={delay}>
          <Perch id={stop.id} around={around}>
            {sticker}
            {stop.kind === "lesson" && stop.homework === true ? (
              <Badge
                icon="book"
                fill={color.homework}
                glyph={color.onHomework}
                style={styles.book}
              />
            ) : null}
            {label.exam ? (
              <Badge icon="edit" fill={color.exam} glyph={color.onExam} style={styles.pencil} />
            ) : null}
            {label.changed ? (
              <View
                style={[
                  styles.changed,
                  label.exam ? styles.underPencil : null,
                  { backgroundColor: color.note },
                ]}
              />
            ) : null}
          </Perch>
        </Rider>
      ) : (
        <Rider x={x} crowd={crowd} delay={delay}>
          <InPlace missed={missed} size={crowd.size}>
            {sticker}
          </InPlace>
        </Rider>
      )}
      <View style={[styles.label, { top }]}>
        <Struck by={off ? 2 * scale : undefined} color={color.inkSoft}>
          <Text
            allowFontScaling={false}
            numberOfLines={1}
            weight={quiet ? "bold" : "heavy"}
            style={{
              color: quiet ? color.inkSoft : color.ink,
              fontSize: label.name.size,
              lineHeight: leading.name * scale,
            }}
          >
            {label.name.text}
          </Text>
        </Struck>
        {label.lines.map(({ kind, text, size }) => (
          <View
            key={`${kind}-${text}`}
            style={
              kind === "note"
                ? [styles.note, { backgroundColor: color.note }]
                : kind === "exam"
                  ? [styles.exam, { backgroundColor: color.exam }]
                  : null
            }
          >
            <Text
              allowFontScaling={false}
              numberOfLines={1}
              weight={kind === "plain" ? "bold" : "heavy"}
              style={{
                color:
                  kind === "note"
                    ? color.noteInk
                    : kind === "exam"
                      ? color.onExam
                      : kind === "off"
                        ? color.danger
                        : color.inkSoft,
                fontSize: size,
                lineHeight: leading.line * scale,
              }}
            >
              {text}
            </Text>
          </View>
        ))}
      </View>
    </>
  );

  return stop.kind === "free" ? (
    <View
      accessible
      accessibilityLabel={`Freistunde, ${DateText.range(stop.start, stop.end)}`}
      style={place}
    >
      {content}
    </View>
  ) : (
    <Press
      ref={around}
      accessibilityLabel={missed?.all === true ? Spoken.missed(stop) : Spoken.lesson(stop)}
      accessibilityRole="button"
      gives="cell"
      onPress={() => onOpen(stop.id)}
      style={[place, styles.pressable]}
    >
      {content}
    </Press>
  );
}

/** The cup in the place of a missed lesson's `children`, or its sticker as it hops off, or nothing. */
function InPlace({
  missed: { cup, moves, to },
  size,
  children,
}: {
  readonly missed: Missed;
  readonly size: number;
  readonly children: ReactNode;
}) {
  const stands = cup ? <Drawing xml={DayArt.free} size={size} /> : null;

  return moves === undefined ? (
    stands
  ) : (
    <Arrive from={cup ? "drop" : to} delay={moves} duration={cup ? 620 : 1000}>
      {stands ?? children}
    </Arrive>
  );
}

/** What waits for the student in a lesson, stuck to its sticker: open homework, or an exam. */
function Badge({
  icon,
  fill,
  glyph,
  style,
}: {
  readonly icon: IconName;
  readonly fill: string;
  readonly glyph: string;
  readonly style: ViewStyle;
}) {
  return (
    <View style={[styles.badge, style, { backgroundColor: fill }]}>
      <Icon name={icon} color={glyph} size={22} />
    </View>
  );
}

const styles = StyleSheet.create({
  slot: { position: "absolute", top: 0 },
  pressable: { cursor: "pointer" },
  label: { position: "absolute", left: 0, right: 0, alignItems: "center" },
  note: {
    marginTop: 1,
    paddingHorizontal: paper,
    paddingBottom: 1,
    borderTopLeftRadius: 2,
    borderTopRightRadius: 2,
    borderBottomLeftRadius: 2,
    borderBottomRightRadius: 7,
    transform: [{ rotate: "-3deg" }],
    boxShadow: "0 2px 3px rgba(32, 55, 85, 0.18)",
  },
  // Straight and round, so it never reads as the note of a change.
  exam: { marginTop: 1, paddingHorizontal: paper, borderRadius: Tokens.radius.pill },
  badge: {
    position: "absolute",
    top: 0,
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 3,
    borderColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  book: { right: -4 },
  pencil: { left: -4 },
  // On a crowded day at the upper left, where each subject's drawing lies under it.
  changed: {
    position: "absolute",
    left: 18,
    top: 16,
    width: 26,
    height: 26,
    borderWidth: 3,
    borderColor: "#FFFFFF",
    borderTopLeftRadius: 4,
    borderTopRightRadius: 4,
    borderBottomLeftRadius: 4,
    borderBottomRightRadius: 12,
    transform: [{ rotate: "-8deg" }],
  },
  underPencil: { left: 14, top: 49 },
});
