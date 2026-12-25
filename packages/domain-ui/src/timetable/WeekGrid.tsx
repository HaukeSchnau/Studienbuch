import { Text } from "@stu/ui/Text";
import { TextWidth } from "@stu/ui/TextWidth";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLayout } from "@stu/ui/useLayout";
import { Pressable, StyleSheet, useWindowDimensions, View } from "react-native";

import { DateText } from "@stu/core";
import type { AgendaItem } from "./AgendaItem.ts";
import { HolidayPicture } from "./HolidayPicture.tsx";
import { StandFoot } from "./StandFoot.tsx";
import { WeekCell } from "./WeekCell.tsx";
import type { WeekItem } from "./WeekItem.ts";
import { WeekLayout } from "./WeekLayout.ts";

export interface WeekGridProps {
  readonly week: WeekItem.Week;
  /** The grid's size where it is known before anything is drawn, as on the landing page's phone. */
  readonly size?: { readonly width: number; readonly height: number };
  /** The Stand under the grid, once it is old. */
  readonly stand?: AgendaItem.Stand | undefined;
  /** Opens a lesson. Without it, cells open nothing. */
  readonly onOpen?: ((id: string) => void) | undefined;
  /** Opens a day whose lessons at one time don't all fit, by its index. */
  readonly onOpenDay?: ((day: number) => void) | undefined;
}

// The weekdays' heads, the hours' rail at the left, and the room at the right.
const head = 52;
const rail = 38;
const edge = Tokens.space.sm;

/** Between two days. */
const gap = 5;

/** Two times on the rail closer than this would run into each other. */
const apart = 17;

/** What a picture across all days needs, so its title stands over the hills and the sticker. */
const pictureHeight = (width: number, scale: number) => Math.max(320, 0.7 * width + 110) * scale;

/**
 * Meine Woche on a phone: a column per day from edge to edge, as tall as the screen has room, with
 * time running down. It scrolls only where a lesson would get too low for its words. The parent
 * gives it its height, as with `flexGrow: 1`.
 */
export function WeekGrid({ week, size, stand, onOpen, onOpenDay }: WeekGridProps) {
  const measured = useLayout();
  const { width, height } = size ?? measured.layout ?? { width: 0, height: 0 };

  // Text in the grid grows with the setting only so far; from large text on, a day list replaces it.
  const scale = Math.min(
    Math.max(useWindowDimensions().fontScale, 1),
    Tokens.type.caption.maxScale,
  );

  const layout = WeekLayout.of(week, scale);
  const heads = head * scale;
  const least = Math.max(layout.height, week.spans.length === 0 ? 0 : pictureHeight(width, scale));

  return (
    <View style={styles.screen}>
      <View
        onLayout={size === undefined ? measured.onLayout : undefined}
        style={size === undefined ? [styles.grid, { minHeight: heads + least }] : size}
      >
        {width === 0 ? null : (
          <Days
            week={week}
            column={(width - rail - edge - gap * (week.days.length - 1)) / week.days.length}
            // At least what the words need, also on the landing page's phone and before a new layout.
            height={Math.max(height - heads, least)}
            heads={heads}
            scale={scale}
            layout={layout}
            onOpen={onOpen}
            onOpenDay={onOpenDay}
          />
        )}
      </View>
      {stand === undefined ? null : (
        <View style={styles.stand}>
          <StandFoot stand={stand} />
        </View>
      )}
    </View>
  );
}

function Days({
  week,
  column,
  height,
  heads,
  scale,
  layout,
  onOpen,
  onOpenDay,
}: Pick<WeekGridProps, "week" | "onOpen" | "onOpenDay"> & {
  /** A day's width. */
  readonly column: number;
  /** The lessons' height, without the weekdays above them. */
  readonly height: number;
  readonly heads: number;
  readonly scale: number;
  readonly layout: ReturnType<typeof WeekLayout.of>;
}) {
  const { color } = Theme.useTheme();
  const { y, slots } = layout.place(height);
  const now = week.now === undefined ? undefined : y(week.now.time);

  return (
    <>
      <Rail times={week.hours?.labels ?? []} now={week.now?.time} y={y} top={heads} scale={scale} />
      {week.days.map((day, index) => {
        const span = week.spans.find(({ from }) => from === index);
        const days = span === undefined ? 0 : span.to - span.from + 1;

        return (
          <View
            key={day.id}
            // A view of its own, so Android's screen reader reads one day after the other.
            collapsable={false}
            style={[styles.day, { left: rail + index * (column + gap), width: column }]}
          >
            <DayHead day={day} height={heads} scale={scale} />
            {slots.map((slot) =>
              slot.day !== index ? null : slot.kind === "lesson" ? (
                <View key={slot.cell.id} style={[styles.slot, { top: heads + slot.top }]}>
                  <WeekCell
                    cell={slot.cell}
                    day={day}
                    width={column}
                    height={slot.height}
                    scale={scale}
                    gone={
                      now === undefined || slot.cell.phase !== "now"
                        ? undefined
                        : Math.min(Math.max(now - slot.top, 0), slot.height)
                    }
                    onOpen={onOpen}
                  />
                </View>
              ) : (
                <Pressable
                  key={`more-${String(slot.top)}`}
                  accessibilityRole="button"
                  accessibilityLabel={`${day.long}, noch ${String(slot.count)} ${slot.count === 1 ? "Stunde" : "Stunden"} zur selben Zeit`}
                  hitSlop={Tokens.space.sm}
                  onPress={() => onOpenDay?.(index)}
                  style={[
                    styles.slot,
                    styles.more,
                    { top: heads + slot.top, height: slot.height, backgroundColor: color.ink },
                  ]}
                >
                  <Text
                    variant="lesson"
                    allowFontScaling={false}
                    style={{ color: color.canvas, fontSize: 13 * scale, lineHeight: 16 * scale }}
                  >
                    {`+${String(slot.count)}`}
                  </Text>
                </Pressable>
              ),
            )}
            {span === undefined ? null : (
              <View style={[styles.slot, { top: heads }]}>
                <Without
                  span={span}
                  width={days * column + (days - 1) * gap}
                  height={height - Tokens.space.sm}
                  scale={scale}
                />
              </View>
            )}
            {week.now?.day === index && now !== undefined ? (
              <View
                style={[
                  styles.now,
                  {
                    top: heads + now - 6,
                    backgroundColor: color.danger,
                    borderColor: color.canvas,
                  },
                ]}
              />
            ) : null}
          </View>
        );
      })}
    </>
  );
}

function DayHead({
  day,
  height,
  scale,
}: {
  readonly day: WeekItem.Day;
  readonly height: number;
  readonly scale: number;
}) {
  const { color } = Theme.useTheme();
  const { lessonRoom, dayNumber } = Tokens.type;

  return (
    <View
      accessible
      accessibilityLabel={`${day.long}, ${String(day.date)}.${day.today ? ", heute" : ""}`}
      style={{ height }}
    >
      <Text
        variant="lessonRoom"
        allowFontScaling={false}
        style={[
          styles.centred,
          {
            color: day.today ? color.accent : color.inkSoft,
            fontSize: lessonRoom.size * scale,
            lineHeight: lessonRoom.line * scale,
          },
        ]}
      >
        {day.short}
      </Text>
      <Text
        variant="dayNumber"
        allowFontScaling={false}
        style={[
          styles.centred,
          {
            color: day.today ? color.accent : color.ink,
            fontSize: dayNumber.size * scale,
            lineHeight: dayNumber.line * scale,
          },
        ]}
      >
        {String(day.date)}
      </Text>
    </View>
  );
}

/** "8:00" at each start, and now in red. A cell's label says its times, so a screen reader skips it. */
function Rail({
  times,
  now,
  y,
  top,
  scale,
}: {
  readonly times: ReadonlyArray<number>;
  readonly now: number | undefined;
  readonly y: (time: number) => number;
  readonly top: number;
  readonly scale: number;
}) {
  const { color } = Theme.useTheme();
  const kept: Array<number> = [];

  for (const time of times) {
    const last = kept.at(-1);

    const free = (other: number | undefined) =>
      other === undefined || Math.abs(y(time) - y(other)) >= apart * scale;

    if (free(last) && free(now)) kept.push(time);
  }

  const written = (time: number) => {
    const text = DateText.time(time).replace(/^0/u, "");

    const { size } = TextWidth.fit({ texts: [text] }, "700", {
      size: 12.5 * scale,
      room: rail - 6,
    });

    return { text, style: { fontSize: size, lineHeight: 16 * scale } };
  };

  return (
    <View aria-hidden style={[styles.rail, { top }]}>
      {kept.map((time) => {
        const { text, style } = written(time);

        return (
          <Text
            key={time}
            variant="lessonRoom"
            allowFontScaling={false}
            style={[styles.time, style, { top: y(time) + 3, color: color.inkSoft }]}
          >
            {text}
          </Text>
        );
      })}
      {now === undefined ? null : (
        <View style={[styles.clock, { top: y(now) - 9 * scale, backgroundColor: color.danger }]}>
          <Text
            variant="lessonNote"
            allowFontScaling={false}
            style={[styles.centred, written(now).style, { color: color.surface }]}
          >
            {written(now).text}
          </Text>
        </View>
      )}
    </View>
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

  const upright = span.from === span.to;

  return (
    <View accessible style={[styles.without, { width, height, borderColor: color.fieldEdge }]}>
      <Text
        variant="footnote"
        style={[
          styles.centred,
          { color: color.inkSoft },
          upright ? [styles.upright, { width: height - 2 * Tokens.space.md }] : null,
        ]}
      >
        {span.kind === "unpublished"
          ? "Noch nicht veröffentlicht"
          : "Ältere Stunden hebt Studienbuch nicht auf."}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flexGrow: 1 },
  grid: { flexGrow: 1 },
  stand: {
    marginHorizontal: Tokens.space.md,
    marginTop: Tokens.space.sm,
    borderRadius: Tokens.radius.field,
    overflow: "hidden",
  },
  day: { position: "absolute", top: 0, bottom: 0 },
  slot: { position: "absolute", left: 0 },
  more: {
    right: 0,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: Tokens.radius.pill,
    cursor: "pointer",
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
  rail: { position: "absolute", left: 0, width: rail, bottom: 0 },
  time: { position: "absolute", right: 2 },
  clock: {
    position: "absolute",
    left: 2,
    width: rail - 4,
    paddingVertical: 1,
    borderRadius: 9,
  },
  without: {
    borderWidth: 1.5,
    borderStyle: "dashed",
    borderRadius: Tokens.radius.tile,
    alignItems: "center",
    justifyContent: "center",
    padding: Tokens.space.sm,
    overflow: "hidden",
  },
  upright: { transform: [{ rotate: "-90deg" }] },
  centred: { textAlign: "center" },
});
