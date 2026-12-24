import { Arrive } from "@stu/ui/Arrive";
import { Text } from "@stu/ui/Text";
import { TextWidth } from "@stu/ui/TextWidth";
import { Tokens } from "@stu/ui/Tokens";
import { StyleSheet, View } from "react-native";

import { DayLine } from "./DayLine.ts";
import { Struck } from "./Struck.tsx";

/** "Jetzt, noch 56 Minuten", the lesson, and who and where, in the hero's white. */
export function DayWords({
  words,
  day,
  room,
  scale,
}: {
  readonly words: DayLine.Words;
  /** The day they belong to, whose longest words set the height. */
  readonly day: DayLine.Day;
  readonly room: number;
  readonly scale: number;
}) {
  const title = largeSet(words.title, room, scale);
  const kicker = small(words.kicker ?? "", room, scale);
  const line = small(DayLine.written(words.line), room, scale);

  // Room for now, every lesson and every break, so nothing below moves with the finger. The evening's
  // line may be a sentence; a day keeps no empty row for it, and it runs over the hill at the left,
  // where nothing stands while the finger is at the day's end.
  const said = [day.rest, ...day.parts.slice(0, -1).map((part) => part.words)];

  const height =
    Math.max(0, ...said.map((each) => small(each.kicker ?? "", room, scale).height)) +
    Math.max(...said.map((each) => largeSet(each.title, room, scale).height)) +
    Math.max(0, ...said.map((each) => small(DayLine.written(each.line), room, scale).height));

  return (
    <View style={[styles.words, { height }]}>
      {words.kicker === undefined ? null : (
        // The minutes count down in place; other words roll in.
        <Arrive key={`kicker ${words.kicker.replace(/\d+ Minuten?/u, "")}`} {...roll(0)}>
          <Text allowFontScaling={false} weight="heavy" style={[styles.quiet, kicker.style]}>
            {words.kicker}
          </Text>
        </Arrive>
      )}
      <Arrive key={`title ${words.title}`} {...roll(1)}>
        <Struck
          by={words.off === true ? 4 * scale : undefined}
          color="#FFFFFF"
          style={styles.start}
        >
          <Text allowFontScaling={false} weight="black" style={[styles.title, title.style]}>
            {words.title}
          </Text>
        </Struck>
      </Arrive>
      <Arrive key={`line ${DayLine.written(words.line)}`} {...roll(2)}>
        <View style={[styles.pieces, { columnGap: 5 * scale }]}>
          {words.line.map(({ text, struck = false }) => (
            <Struck
              key={text}
              by={struck ? 2 * scale : undefined}
              color="#FFFFFF"
              // A screen reader hears who teaches, not also who doesn't.
              hidden={struck}
              style={styles.piece}
            >
              <Text allowFontScaling={false} weight="heavy" style={[styles.quiet, line.style]}>
                {text}
              </Text>
            </Struck>
          ))}
        </View>
      </Arrive>
    </View>
  );
}

/** White on the green reads from 19 points in bold on. */
const smallest = 19;

/** How the title is set: as large as fits one line, and from 19 points down in lines of that size. */
const largeSet = (text: string, room: number, scale: number) => {
  const { size } = TextWidth.fit({ texts: [text] }, "900", { size: 42 * scale, room });

  if (size >= smallest) {
    const height = titleLine.taken * scale;
    const own = titleLine.own * scale;

    return {
      height,
      style: { fontSize: size, lineHeight: own, marginVertical: (height - own) / 2 },
    };
  }

  const { lines } = TextWidth.wrap(text, "900", { size: smallest, room, most: 9 });

  return {
    height: lines.length * smallest * 1.3,
    style: { fontSize: smallest, lineHeight: smallest * 1.3 },
  };
};

/** Whether the words end left of `x`, measured from their own left edge, so a sticker there is clear. */
export const endBefore = (words: DayLine.Words, x: number, room: number, scale: number) => {
  const line = DayLine.written(words.line);

  const within = (text: string, weight: "800" | "900", size: number) =>
    text === "" || TextWidth.fitting([text], weight, { size, room: x })?.size === size;

  return (
    within(words.title, "900", largeSet(words.title, room, scale).style.fontSize) &&
    within(line, "800", small(line, room, scale).style?.fontSize ?? 0)
  );
};

/** How a line above or under the title is set: at its size, down to 19 points to fit, then wrapped. */
const small = (text: string, room: number, scale: number) => {
  if (text === "") return { height: 0, style: null };

  const size = Math.max(
    smallest,
    TextWidth.fitting([text], "800", { size: smallest * scale, room })?.size ?? 0,
  );

  const rows = TextWidth.wrap(text, "800", { size, room, most: 9 }).lines.length;

  return { height: rows * 24 * scale, style: { fontSize: size, lineHeight: 24 * scale } };
};

/**
 * The title's line: the font's own height at 42 points, and what it takes between its neighbours. A
 * line lower than the font's own pushes the letters up on iOS and nowhere else.
 */
const titleLine = { own: 58, taken: 47 };

/** How a line of words comes in, the lower ones a little later. */
const roll = (row: number) => ({ from: "line", duration: 260, delay: row * 22 }) as const;

const styles = StyleSheet.create({
  words: {
    marginTop: Tokens.space.xs,
    marginBottom: Tokens.space.xs,
    paddingHorizontal: Tokens.layout.margin,
  },
  quiet: { color: "#FFFFFF" },
  title: { color: "#FFFFFF", letterSpacing: -0.6 },
  start: { alignSelf: "flex-start" },
  pieces: { flexDirection: "row", flexWrap: "wrap" },
  piece: { flexShrink: 1 },
});
