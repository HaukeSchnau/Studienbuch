import { Arrive } from "@stu/ui/Arrive";
import { Drawing } from "@stu/ui/Drawing";
import { Frame } from "@stu/ui/Frame";
import { Text } from "@stu/ui/Text";
import { TextWidth } from "@stu/ui/TextWidth";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { Rider, Trail } from "@stu/ui/Trail";
import { useLayout } from "@stu/ui/useLayout";
import {
  type Crowd,
  crowd as phoneCrowd,
  dot,
  heightsOf,
  holidayCrowd,
  lineAt,
  phone,
  phoneDownhill,
  pose,
  type Swell,
  wide as widePage,
  wideCrowd,
  wideDownhill,
} from "@stu/ui/wave";
import { type ReactNode, useState } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";

import type { AgendaItem } from "./AgendaItem.ts";
import { DayArt } from "./DayArt.ts";
import { DayLine } from "./DayLine.ts";
import { DayStop, heightOf, labelled, type Look, type Missed } from "./DayStop.tsx";
import { DayWords, endBefore } from "./DayWords.tsx";
import { HolidayArt } from "./HolidayArt.ts";
import { HolidaySign, signHeight } from "./HolidaySign.tsx";
import { CoursesLine, StandLine } from "./StandFoot.tsx";
import { moments, useCelebration } from "./useCelebration.tsx";

export interface DayWaveProps {
  readonly day: DayLine.Day;
  /** What the app has to say under the wave, before the Stand. */
  readonly note?: ReactNode;
  /** The Stand under the wave, once it is old. */
  readonly stand?: AgendaItem.Stand | undefined;
  /** `AgendaItem.lastCourses`, under the wave. */
  readonly lastCourses?: AgendaItem.CourseLine | undefined;
  /** Opens the courses of the Halbjahr that line asks about. */
  readonly onAnswer?: ((termId: string) => void) | undefined;
  /** On a tablet and a wide page: larger, across all of it, and the mouse moves the marker. */
  readonly wide?: boolean;
  /** Whether good news moves: once, which `onCelebrated` hears. Later its picture just stands there. */
  readonly celebrates?: boolean;
  readonly onCelebrated?: (() => void) | undefined;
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
export function DayWave({
  day,
  note,
  stand,
  lastCourses,
  onAnswer,
  wide = false,
  celebrates = false,
  onCelebrated,
  onOpen,
  onTake,
  onLesson,
}: DayWaveProps) {
  const { news } = day;
  const isOff = news === "off";
  const { sun, layer, plays } = useCelebration(news, celebrates, onCelebrated);
  const { shown, part, reached, width, onLayout, take, enter } = useShown(day, onLesson);
  const { fontScale } = useWindowDimensions();
  const { color } = Theme.useTheme();
  const margin = wide ? Tokens.layout.wideMargin : Tokens.layout.margin;
  const inner = width - 2 * margin;
  const { holidays } = day;
  const count = holidays?.signs.length ?? day.stops.length;
  const slot = inner / count;
  const across = (share: number) => margin + share * inner;
  const snow = holidays?.winter ?? false;

  const swell =
    holidays === undefined ? (wide ? widePage : phone) : wide ? wideDownhill : phoneDownhill;

  const look: Look = wide ? "wide" : day.stops.length > 5 ? "close" : "usual";
  const usual = wide ? wideCrowd(slot) : phoneCrowd(slot, look === "close");

  /** A sticker at `x` as `usual`, but no higher than the words above it if they reach that far. */
  const crowdAt = (x: number, words: DayLine.Words): Crowd => {
    const clear = lineAt(x / width, heightsOf(swell)) + swell.sink;
    const left = x - margin - (usual.size * usual.grown) / 2;

    return clear >= usual.size * usual.grown || endBefore(words, left, inner, fontScale, wide)
      ? usual
      : { ...usual, grown: Math.max(usual.rest, Math.min(usual.grown, clear / usual.size)) };
  };

  const stops = labelled(day.stops, slot, fontScale, look, news).map(({ stop, label }, index) => {
    const x = across((index + 0.5) / day.stops.length);
    const words = day.parts.find((each) => each.stop === index)?.words ?? day.rest;

    return { stop, x, label, crowd: crowdAt(x, words) };
  });

  const first = news === undefined || isOff ? undefined : news.missed[0];

  /** What stands in the place of a lesson that good news is about, or nothing for any other. */
  const missedAt = (id: string, index: number): Missed | undefined =>
    news === undefined || !(isOff || news.missed.includes(id))
      ? undefined
      : {
          cup: id === first,
          all: isOff,
          moves: plays ? (isOff ? moments.hops(index) : moments.lands) : undefined,
          to: index % 2 === 0 ? "offLeft" : "offRight",
        };

  const shining = <Drawing xml={HolidayArt.drawings.sun} size={(wide ? wideSun : phoneSun).size} />;

  // The longest label sets the wave's height, so nothing below moves with the finger.
  const labels = stops.map(({ label }) => label);

  const height =
    swell.floor +
    (holidays === undefined
      ? heightOf(labels, look, fontScale)
      : signHeight(fontScale) + (snow ? bank : 0));

  return (
    <View onLayout={onLayout}>
      <DayWords words={shown} day={day} room={inner} scale={fontScale} wide={wide} />
      <Trail
        swell={swell}
        hovers={wide}
        snow={snow}
        rides={
          holidays === undefined ? undefined : (
            <Drawing xml={HolidayArt.drawings[snow ? "sled" : "sun"]} size={wide ? 84 : 64} />
          )
        }
        width={width}
        height={height}
        rest={across(day.at)}
        from={margin - 8}
        to={width - margin + 11}
        ends={day.parts.map((part) => across(part.to))}
        stops={holidays === undefined ? stops.map(({ x }) => x) : holidays.days.map(across)}
        onTake={(at) => {
          take(at);
          onTake?.();
        }}
        onPart={enter}
        bare={count === 0 || isOff}
        label={holidays === undefined ? "Der Tag" : "Die Ferien"}
        value={DayLine.spoken(shown)}
        part={part ?? resting(day)}
      >
        {day.other === undefined || part !== undefined ? null : (
          <Flag
            word={day.other}
            scale={fontScale}
            left={margin}
            foot={lineAt(margin / width, heightsOf(swell))}
            over={stops[0] === undefined ? undefined : standing(stops[0], margin, width, swell)}
          />
        )}
        {day.alone === undefined ? null : (
          <View style={[styles.alone, { left: width * 0.74 }]}>
            <Rider x={width * 0.74} crowd={alone} delay={120}>
              <Drawing
                xml={day.alone === "sun" ? HolidayArt.drawings.sun : DayArt.bag}
                size={alone.size}
              />
            </Rider>
          </View>
        )}
        {isOff ? (
          <View style={[styles.alone, { left: width * sunny }]}>
            <Rider x={width * sunny} crowd={wide ? wideSun : phoneSun} delay={120}>
              <View ref={sun} collapsable={false}>
                {plays ? (
                  <Arrive from="rise" delay={moments.rises} duration={2600}>
                    {shining}
                  </Arrive>
                ) : (
                  shining
                )}
              </View>
            </Rider>
          </View>
        ) : null}
        {holidays?.signs.map((sign, index) => (
          <HolidaySign
            key={sign.name}
            sign={sign}
            x={across((index + 0.5) / count)}
            slot={slot}
            top={swell.floor}
            crowd={holidayCrowd(index, count, across((index + 0.5) / count), width, slot, wide)}
            snow={snow}
            scale={fontScale}
            delay={120 + index * 75}
          />
        ))}
        {stops.map(({ stop, label, x, crowd }, index) => (
          <DayStop
            key={stop.id}
            stop={stop}
            over={reached === undefined ? isOver(stop) : index < reached}
            label={label}
            x={x}
            slot={slot}
            height={height}
            look={look}
            crowd={isOff ? { ...crowd, grown: crowd.rest } : crowd}
            top={swell.floor}
            scale={fontScale}
            delay={120 + index * 75}
            missed={missedAt(stop.id, index)}
            onOpen={onOpen}
          />
        ))}
      </Trail>
      <View style={{ paddingHorizontal: margin, backgroundColor: color.canvas }}>
        {lastCourses === undefined ? null : <CoursesLine line={lastCourses} onAnswer={onAnswer} />}
        {note}
        {stand === undefined ? null : <StandLine stand={stand} />}
      </View>
      {layer}
    </View>
  );
}

/** A sticker's left edge and top while the marker waits at `rest`. */
const standing = (
  { x, crowd: each }: { readonly x: number; readonly crowd: Crowd },
  rest: number,
  width: number,
  swell: Swell,
) => {
  const { scale, aside } = pose(rest - x, each);
  const size = each.size * scale;

  return {
    left: x + aside - size / 2,
    top: lineAt(x / width, heightsOf(swell)) + swell.sink - size,
  };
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
  const frame = Frame.useFrame();
  const of = [...day.stops.map((stop) => stop.id), day.holidays?.days.length ?? ""].join(" ");
  const part = held?.of === of ? held.part : undefined;

  return {
    shown: (part === undefined ? undefined : day.parts[part]?.words) ?? day.rest,
    part,
    /** `undefined` while the marker rests: then the lessons themselves know what is over. */
    reached:
      part === undefined
        ? undefined
        : day.parts.slice(0, part).filter((each) => each.stop !== undefined).length,
    width: layout?.width ?? frame.width,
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

const { ink } = Tokens.color.light;

/** The one sticker on a wave without lessons, which no marker passes. */
const alone: Crowd = { size: 84, rest: 0.8, grown: 0.8, near: 1, push: 0, most: 0 };

/** The sun over a day whose lessons are all off, and where it stands on the wave. */
const phoneSun: Crowd = { size: 68, rest: 1, grown: 1, near: 1, push: 0, most: 0 };
const wideSun: Crowd = { ...phoneSun, size: 112 };
const sunny = 0.85;

/** The snow under the labels, down to the canvas. */
const bank = 24;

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
  left,
  foot,
  over,
}: {
  readonly word: string;
  readonly scale: number;
  readonly left: number;
  /** The height of the line it stands on. */
  readonly foot: number;
  readonly over: { readonly left: number; readonly top: number } | undefined;
}) {
  const { color } = Theme.useTheme();

  const size = 14 * scale;
  const line = 18 * scale;
  const beside = (over?.left ?? 0) - left - pole - 2 * Tokens.space.sm;

  const clear =
    over === undefined || TextWidth.fitting([word], "900", { size, room: beside })?.size === size;

  const top = clear ? foot - reach : Math.min(foot - reach, over.top - line - 3 * Tokens.space.xxs);

  return (
    <View
      accessible
      accessibilityLabel={word}
      // From the marker's top up.
      style={[styles.flag, { left: left - pole / 2, top, height: foot - dot.size / 2 - top }]}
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
  flag: { position: "absolute", flexDirection: "row", alignItems: "flex-start" },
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
