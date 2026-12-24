import { Drawing } from "@stu/ui/Drawing";
import { Text } from "@stu/ui/Text";
import { TextWidth } from "@stu/ui/TextWidth";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { Rider, Trail } from "@stu/ui/Trail";
import { useLayout } from "@stu/ui/useLayout";
import { type Crowd, crowd, dot, lineAt, pose, sink, sticker } from "@stu/ui/wave";
import { useState } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";

import type { AgendaItem } from "./AgendaItem.ts";
import { DayArt } from "./DayArt.ts";
import { DayLine } from "./DayLine.ts";
import { bottomOf, DayStop, labelOf } from "./DayStop.tsx";
import { DayWords, endBefore } from "./DayWords.tsx";
import { HolidayArt } from "./HolidayArt.ts";
import { StandLine } from "./StandFoot.tsx";

export interface DayWaveProps {
  readonly day: DayLine.Day;
  /** The Stand under the wave, once it is old. */
  readonly stand?: AgendaItem.Stand | undefined;
  readonly onOpen: (id: string) => void;
  /** The finger took the marker, and it came to another lesson. */
  readonly onTake?: (() => void) | undefined;
  readonly onLesson?: (() => void) | undefined;
}

/**
 * The day on the Übersicht's wave (D147): what is now in words, and under it a sticker per lesson
 * with the marker at now. Dragging along the wave shows any other moment of the day; a tap opens the
 * lesson. It stands in the hero's green and paints its own ground.
 */
export function DayWave({ day, stand, onOpen, onTake, onLesson }: DayWaveProps) {
  const { shown, part, reached, width, onLayout, take, enter } = useShown(day, onLesson);
  const { fontScale } = useWindowDimensions();
  const inner = width - 2 * margin;
  const slot = inner / day.stops.length;
  const close = day.stops.length > 5;
  const across = (share: number) => margin + share * inner;

  const usual = crowd(slot, close);

  /** A sticker at `x` as `usual`, but no higher than the words above it if they reach that far. */
  const crowdAt = (x: number, words: DayLine.Words): Crowd => {
    const clear = lineAt(x / width) + sink;
    const left = x - margin - (sticker * usual.grown) / 2;

    return clear >= sticker * usual.grown || endBefore(words, left, inner, fontScale)
      ? usual
      : { ...usual, grown: Math.max(usual.rest, Math.min(usual.grown, clear / sticker)) };
  };

  const stops = day.stops.map((stop, index) => {
    const x = across((index + 0.5) / day.stops.length);
    const words = day.parts.find((each) => each.stop === index)?.words ?? day.rest;

    return { stop, x, label: labelOf(stop, slot, fontScale, close), crowd: crowdAt(x, words) };
  });

  // The longest label sets the wave's height, so nothing below moves with the finger.
  const height = bottomOf(
    stops.map(({ label }) => label),
    fontScale,
  );

  return (
    <View onLayout={onLayout}>
      <DayWords words={shown} day={day} room={inner} scale={fontScale} />
      <Trail
        width={width}
        height={height}
        rest={across(day.at)}
        from={margin - 8}
        to={width - 9}
        ends={day.parts.map((part) => across(part.to))}
        stops={stops.map(({ x }) => x)}
        onTake={(at) => {
          take(at);
          onTake?.();
        }}
        onPart={enter}
        bare={day.stops.length === 0}
        label="Der Tag"
        value={DayLine.spoken(shown)}
        part={part ?? resting(day)}
      >
        {day.other === undefined || part !== undefined ? null : (
          <Flag
            word={day.other}
            scale={fontScale}
            foot={lineAt(margin / width)}
            over={stops[0] === undefined ? undefined : standing(stops[0], width)}
          />
        )}
        {day.alone === undefined ? null : (
          <View style={[styles.alone, { left: width * 0.74 }]}>
            <Rider x={width * 0.74} crowd={alone} delay={120}>
              <Drawing
                xml={day.alone === "sun" ? HolidayArt.drawings.sun : DayArt.bag}
                size={sticker}
              />
            </Rider>
          </View>
        )}
        {stops.map(({ stop, label, x, crowd: each }, index) => (
          <DayStop
            key={stop.id}
            stop={stop}
            over={reached === undefined ? isOver(stop) : index < reached}
            label={label}
            x={x}
            slot={slot}
            height={height}
            crowd={each}
            scale={fontScale}
            delay={120 + index * 75}
            onOpen={onOpen}
          />
        ))}
      </Trail>
      {stand === undefined ? null : <StandLine stand={stand} />}
    </View>
  );
}

/** The first sticker's left edge and top beside the marker that waits at the start of the wave. */
const standing = (
  { x, crowd: each }: { readonly x: number; readonly crowd: Crowd },
  width: number,
) => {
  const { scale, aside } = pose(margin - x, each);
  const size = sticker * scale;

  return { left: x + aside - size / 2, top: lineAt(x / width) + sink - size };
};

/** The part of the wave the marker rests in. */
const resting = (day: DayLine.Day) =>
  Math.max(
    0,
    day.parts.findIndex((part) => day.at < part.to),
  );

/**
 * Where the finger is and the words it brought up, or those of now, how many stops it has passed, and
 * the wave's width. A day that changes under the finger starts at its own now.
 */
export function useShown(day: DayLine.Day, onLesson: (() => void) | undefined) {
  const [held, setHeld] = useState<{ readonly part: number; readonly of: string }>();
  const { layout, onLayout } = useLayout();
  const window = useWindowDimensions();
  const of = day.stops.map((stop) => stop.id).join(" ");
  const part = held?.of === of ? held.part : undefined;

  return {
    shown: (part === undefined ? undefined : day.parts[part]?.words) ?? day.rest,
    part,
    /** `undefined` while the marker rests: then the lessons themselves know what is over. */
    reached:
      part === undefined
        ? undefined
        : day.parts.slice(0, part).filter((each) => each.stop !== undefined).length,
    width: layout?.width ?? window.width,
    onLayout,
    // The part it stands in, whose own words may differ from those of now: in a short break, or with
    // two lessons at once.
    take: (at: number) => setHeld({ part: at, of }),
    enter: (next: number | undefined) => {
      setHeld(next === undefined ? undefined : { part: next, of });

      if (next !== undefined && day.parts[next]?.stop !== undefined) onLesson?.();
    },
  };
}

const isOver = (stop: DayLine.Stop) => (stop.kind === "free" ? stop.over : stop.phase === "past");

const margin = Tokens.layout.margin;

const { ink } = Tokens.color.light;

/** The one sticker on a wave without lessons, which no marker passes. */
const alone = { rest: 0.8, grown: 0.8, push: 0, most: 0 };

/** The flagpole's thickness. */
const pole = 3;

/** How far the flag reaches above the line it stands on, if nothing is in its way. */
const reach = 78;

/**
 * Whose lessons stand on the wave when they aren't today's: "Morgen" on a paper flag, planted where
 * the marker waits at the start. White in both schemes, as yellow paper only ever means a change. It
 * stands taller where its paper would meet the first lesson's sticker.
 */
function Flag({
  word,
  scale,
  foot,
  over,
}: {
  readonly word: string;
  readonly scale: number;
  /** The height of the line it stands on. */
  readonly foot: number;
  readonly over: { readonly left: number; readonly top: number } | undefined;
}) {
  const { color } = Theme.useTheme();

  const size = 14 * scale;
  const line = 18 * scale;
  const beside = (over?.left ?? 0) - margin - pole - 2 * Tokens.space.sm;

  const clear =
    over === undefined || TextWidth.fitting([word], "900", { size, room: beside })?.size === size;

  const top = clear ? foot - reach : Math.min(foot - reach, over.top - line - 3 * Tokens.space.xxs);

  return (
    <View
      accessible
      accessibilityLabel={word}
      // From the marker's top up.
      style={[styles.flag, { top, height: foot - dot.size / 2 - top }]}
    >
      <View style={[styles.pole, { backgroundColor: color.heroEdge }]} />
      <View style={styles.paper}>
        <Text
          allowFontScaling={false}
          weight="black"
          style={{ color: ink, fontSize: size, lineHeight: line }}
        >
          {word}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  alone: { position: "absolute", top: 0, width: 0 },
  // A row, because a phone gives a box placed absolutely no more width than the box around it has.
  flag: {
    position: "absolute",
    left: margin - pole / 2,
    flexDirection: "row",
    alignItems: "flex-start",
  },
  pole: { width: pole, height: "100%", borderRadius: pole / 2 },
  paper: {
    backgroundColor: "#FFFFFF",
    paddingHorizontal: Tokens.space.sm,
    paddingVertical: Tokens.space.xxs,
    borderTopRightRadius: 3,
    borderBottomRightRadius: 9,
    boxShadow: "0 2px 3px rgba(32, 55, 85, 0.25)",
  },
});
