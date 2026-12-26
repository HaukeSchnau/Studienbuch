import { Drawing } from "@stu/ui/Drawing";
import { Glide } from "@stu/ui/Glide";
import { memoByValue } from "@stu/ui/memo-by-value";
import { Press } from "@stu/ui/Press";
import { Stretch } from "@stu/ui/Stretch";
import { Text } from "@stu/ui/Text";
import { TextWidth } from "@stu/ui/TextWidth";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useRefocus } from "@stu/ui/useRefocus";
import type { ComponentRef, Ref } from "react";
import { StyleSheet, View } from "react-native";

import { DayArt } from "./DayArt.ts";
import { HolidayPicture } from "./HolidayPicture.tsx";
import { WeekCell, type WeekCellProps } from "./WeekCell.tsx";
import type { WeekItem } from "./WeekItem.ts";
import { WeekLayout } from "./WeekLayout.ts";

export interface WeekDaysProps {
  readonly week: WeekItem.Week;
  /** The times the grid spans, which every week shares. */
  readonly hours: WeekLayout.Hours;
  readonly width: number;
  /** The lessons' height, without the weekdays' heads above them. */
  readonly height: number;
  readonly heads: number;
  readonly scale: number;
  /** From 768 points on, where a column stands under its day's full name. */
  readonly wide: boolean;
  /** The grown weekday, by its index. Columns wide enough to say everything stay as they are. */
  readonly grown?: number | undefined;
  /** A week beside the shown one, whose days take their places without moving. */
  readonly still: boolean;
  /** Grows a weekday, or with the grown one makes them all equal again. */
  readonly onGrow?: ((day: number) => void) | undefined;
  readonly onOpen?: ((id: string) => void) | undefined;
  /** The lesson whose sheet is open beside the week. */
  readonly chosen?: string | undefined;
  /** `WeekGridProps.lift`: the days' names stay where they are. */
  readonly lift?: number | undefined;
  /** The lessons are up under the names, or on their way. */
  readonly covers: boolean;
}

/** From this width on, a column writes a lesson's full name, room and teacher beside the sticker. */
const roomy = 150;

/** Narrower than this, beside a grown day, a column has room for stickers only. */
const wordy = 52;

/** A grown weekday is this many times as wide as each of the others. */
const share = 4.7;

/**
 * The days of one week side by side: each its head, its lessons, and the holidays across them. A turn
 * to another week draws the grid again in the middle of a swipe, and this only when it changed.
 */
export const WeekDays = memoByValue(function WeekDays({
  week,
  hours,
  width,
  height,
  heads,
  scale,
  wide,
  grown,
  still,
  onGrow,
  onOpen,
  chosen,
  lift,
  covers,
}: WeekDaysProps) {
  const gap = wide ? Tokens.space.sm : 5;
  const count = week.days.length;
  const growable = (width - gap * (count - 1)) / count < roomy;
  const grows = growable && grown !== undefined && grown < count;

  // Such a day says everything and hides no lesson: a grown one, and each where the columns are wide.
  const full = (day: number) => !growable || (grows && day === grown);

  const { y, slots } = WeekLayout.of({ hours, cells: week.cells }, scale, wide).place(height, full);

  const now = week.now === undefined ? undefined : y(week.now.time);
  const unit = (width - gap * (count - 1)) / (grows ? count - 1 + share : count);
  const across = (day: number) => (grows && day === grown ? share : 1) * unit;

  const left = (day: number) =>
    day * (unit + gap) + (grows && grown < day ? (share - 1) * unit : 0);

  return (
    <>
      {week.days.map((day, index) => {
        const column = across(index);

        const says = full(index) ? "everything" : grows && column < wordy ? "sticker" : "usual";

        const span = week.spans.find(({ from }) => from === index);

        // The days' names lie over the holidays, which move up under them.
        return [
          span === undefined ? null : (
            <Stretch
              key={`${span.kind}-${day.id}`}
              left={left(index)}
              width={left(span.to) + across(span.to) - left(index)}
              spring="weekday"
              still={still}
              style={{ ...styles.span, top: heads }}
            >
              <Without
                span={span}
                width={left(span.to) + across(span.to) - left(index)}
                height={height - Tokens.space.sm}
                scale={scale}
              />
            </Stretch>
          ),
          <Stretch
            key={day.id}
            left={left(index)}
            width={column}
            spring="weekday"
            still={still}
            style={styles.day}
          >
            <Day
              day={day}
              slots={slots.filter((slot) => slot.day === index)}
              now={week.now?.day === index ? now : undefined}
              says={says}
              grown={grows && index === grown}
              words={wide ? inFull(week.days, day, column, scale) : inShort(day, column, scale)}
              heads={heads}
              width={column}
              scale={scale}
              onGrow={onGrow === undefined || !growable ? undefined : () => onGrow(index)}
              onOpen={onOpen}
              chosen={chosen}
              lift={lift}
              covers={covers}
            />
          </Stretch>,
        ];
      })}
    </>
  );
});

/** One day's head and its lessons. */
function Day({
  day,
  slots,
  now,
  says,
  grown,
  words,
  heads,
  width,
  scale,
  onGrow,
  onOpen,
  chosen,
  lift,
  covers,
}: {
  readonly day: WeekItem.Day;
  readonly slots: ReadonlyArray<WeekLayout.Slot>;
  /** How far down today is by now. */
  readonly now: number | undefined;
  readonly says: WeekCellProps["says"];
  readonly grown: boolean;
  readonly words: HeadWords;
  readonly heads: number;
  readonly width: number;
  readonly scale: number;
  readonly onGrow: (() => void) | undefined;
  readonly onOpen: ((id: string) => void) | undefined;
  readonly chosen: string | undefined;
  readonly lift: number | undefined;
  readonly covers: boolean;
}) {
  const { color } = Theme.useTheme();
  const { ref: head, refocus: toHead } = useRefocus();

  return (
    <>
      <Glide y={lift ?? 0} spring="sheetOpen" style={styles.names}>
        {!covers ? null : <View style={[styles.ground, { backgroundColor: color.canvas }]} />}
        <DayHead ref={head} day={day} grown={grown} words={words} height={heads} onPress={onGrow} />
      </Glide>
      {slots.map((slot) =>
        slot.kind === "lesson" ? (
          <View key={slot.cell.id} style={[styles.slot, { top: heads + slot.top }]}>
            <WeekCell
              cell={slot.cell}
              day={day}
              says={says}
              width={width}
              height={slot.height}
              scale={scale}
              shade={WeekLayout.shade(slot, now)}
              chosen={slot.cell.id === chosen}
              onOpen={onOpen}
            />
          </View>
        ) : (
          <More
            key={`more-${String(slot.top)}`}
            day={day}
            count={slot.count}
            scale={scale}
            style={{ top: heads + slot.top, height: slot.height }}
            onPress={
              onGrow === undefined
                ? undefined
                : () => {
                    onGrow();
                    // "+1" goes away as the day grows, and its focus would fall to the page.
                    toHead();
                  }
            }
          />
        ),
      )}
      {now === undefined ? null : (
        <View
          style={[
            styles.now,
            { top: heads + now - 6, backgroundColor: color.danger, borderColor: color.canvas },
          ]}
        />
      )}
    </>
  );
}

/** The words of a day's head, one under the other or, over a wide column, side by side. */
interface HeadWords {
  readonly name: string;
  readonly date: string;
  readonly nameSize: number;
  readonly dateSize: number;
  readonly nameLine: number;
  readonly dateLine: number;
  readonly row: boolean;
}

/** "Mo" over "21", the date no wider than a narrow `column` beside a grown day. */
const inShort = (day: WeekItem.Day, column: number, scale: number): HeadWords => {
  const { lessonRoom, dayNumber } = Tokens.type;
  const date = String(day.date);

  return {
    name: day.short,
    date,
    nameSize: lessonRoom.size * scale,
    dateSize: Math.min(dayNumber.size * scale, column / TextWidth.width(date, "900")),
    nameLine: lessonRoom.line * scale,
    dateLine: dayNumber.line * scale,
    row: false,
  };
};

/** `spare` keeps a browser from cutting words that fill their column to the last point. */
const wideHead = { size: 16, least: 14, line: 24, gap: Tokens.space.xs, spare: 4 };

/** "Montag 21.", as large as the week's longest needs it, or "Mo 21." where that would get too small. */
const inFull = (
  days: ReadonlyArray<WeekItem.Day>,
  day: WeekItem.Day,
  column: number,
  scale: number,
): HeadWords => {
  const dated = ({ date }: WeekItem.Day) => `${String(date)}.`;

  const fitted = (name: (each: WeekItem.Day) => string) =>
    Math.min(
      wideHead.size * scale,
      ...days.map(
        (each) =>
          (column - wideHead.gap - wideHead.spare) /
          (TextWidth.width(name(each), "700") + TextWidth.width(dated(each), "900")),
      ),
    );

  const whole = fitted(({ long }) => long);
  const fits = whole >= wideHead.least * scale;
  const size = fits ? whole : fitted(({ short }) => short);

  return {
    name: fits ? day.long : day.short,
    date: dated(day),
    nameSize: size,
    dateSize: size,
    nameLine: wideHead.line * scale,
    dateLine: wideHead.line * scale,
    row: true,
  };
};

/** A day's head over its column. A tap grows the day, and another makes it as wide as the others again. */
function DayHead({
  ref,
  day,
  grown,
  words: { name, date, nameSize, dateSize, nameLine, dateLine, row },
  height,
  onPress,
}: {
  readonly ref: Ref<ComponentRef<typeof View>>;
  readonly day: WeekItem.Day;
  readonly grown: boolean;
  readonly words: HeadWords;
  readonly height: number;
  readonly onPress: (() => void) | undefined;
}) {
  const { color } = Theme.useTheme();
  const label = `${day.long}, ${String(day.date)}.${day.today ? ", heute" : ""}`;
  const placed = [styles.head, row ? styles.row : null, { height }];

  const words = (
    <>
      <Text
        variant="lessonRoom"
        allowFontScaling={false}
        numberOfLines={1}
        style={[
          styles.centred,
          {
            color: day.today ? color.accent : color.inkSoft,
            fontSize: nameSize,
            lineHeight: nameLine,
          },
        ]}
      >
        {name}
      </Text>
      <Text
        variant="dayNumber"
        allowFontScaling={false}
        numberOfLines={1}
        style={[
          styles.centred,
          {
            color: day.today ? color.accent : color.ink,
            fontSize: dateSize,
            lineHeight: dateLine,
          },
        ]}
      >
        {date}
      </Text>
    </>
  );

  return onPress === undefined ? (
    <View accessible accessibilityLabel={label} style={placed}>
      {words}
    </View>
  ) : (
    <Press
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={label}
      aria-expanded={grown}
      onPress={onPress}
      style={[placed, styles.pressable]}
    >
      {words}
    </Press>
  );
}

/** "+1" for lessons a narrow column has no room for. It grows the day, which shows them all. */
function More({
  day,
  count,
  scale,
  style,
  onPress,
}: {
  readonly day: WeekItem.Day;
  readonly count: number;
  readonly scale: number;
  readonly style: { readonly top: number; readonly height: number };
  readonly onPress: (() => void) | undefined;
}) {
  const { color } = Theme.useTheme();
  const label = `${day.long}, noch ${String(count)} ${count === 1 ? "Stunde" : "Stunden"} zur selben Zeit`;
  const placed = [styles.slot, styles.more, style, { backgroundColor: color.ink }];

  const words = (
    <Text
      variant="lesson"
      allowFontScaling={false}
      style={{ color: color.canvas, fontSize: 13 * scale, lineHeight: 16 * scale }}
    >
      {`+${String(count)}`}
    </Text>
  );

  return onPress === undefined ? (
    <View accessible accessibilityLabel={label} style={placed}>
      {words}
    </View>
  ) : (
    <Press
      accessibilityRole="button"
      accessibilityLabel={label}
      gives="cell"
      hitSlop={Tokens.space.sm}
      onPress={onPress}
      style={[placed, styles.pressable]}
    >
      {words}
    </Press>
  );
}

/** What stands in the columns of days without lessons to draw. */
function Without({
  span,
  width,
  height,
  scale,
}: {
  readonly span: WeekItem.Span;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
}) {
  const { color } = Theme.useTheme();

  if (span.kind === "closure") {
    return <HolidayPicture closure={span} width={width} height={height} scale={scale} />;
  }

  const { size, line } = Tokens.type.footnote;
  const upright = width < legible * scale;

  return (
    <View accessible style={[styles.without, { height, borderColor: color.fieldEdge }]}>
      {upright ? null : <Drawing xml={DayArt.calendar} size={40} />}
      <Text
        variant="footnote"
        allowFontScaling={false}
        style={[
          styles.centred,
          { color: color.inkSoft, fontSize: size * scale, lineHeight: line * scale },
          upright ? [styles.upright, { width: height - 2 * Tokens.space.md }] : null,
        ]}
      >
        {span.kind === "unpublished"
          ? "So weit reicht dein Plan hier noch nicht."
          : "Ältere Stunden hebt Studienbuch nicht auf."}
      </Text>
    </View>
  );
}

/** Narrower than this, "Studienbuch" doesn't fit beside the edges, and the words run upwards. */
const legible = 104;

const styles = StyleSheet.create({
  day: { position: "absolute", top: 0, bottom: 0 },
  names: { zIndex: 1 },
  // As far as the gaps beside the column, through which now's dot would show.
  ground: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: -Tokens.space.sm,
    right: -Tokens.space.sm,
  },
  span: { position: "absolute" },
  head: { borderRadius: 14 },
  row: { flexDirection: "row", alignItems: "flex-start", gap: wideHead.gap },
  pressable: { cursor: "pointer" },
  slot: { position: "absolute", left: 0, right: 0 },
  more: {
    alignItems: "center",
    justifyContent: "center",
    borderRadius: Tokens.radius.pill,
  },
  // At the column's edge over its cells, so taps beside it reach the lesson.
  now: {
    position: "absolute",
    left: -6,
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2.5,
    pointerEvents: "none",
  },
  // As wide as its columns, also while they grow.
  without: {
    width: "100%",
    borderWidth: 1.5,
    borderStyle: "dashed",
    borderRadius: Tokens.radius.tile,
    alignItems: "center",
    justifyContent: "center",
    gap: Tokens.space.md,
    padding: Tokens.space.sm,
    overflow: "hidden",
  },
  upright: { transform: [{ rotate: "-90deg" }] },
  centred: { textAlign: "center" },
});
