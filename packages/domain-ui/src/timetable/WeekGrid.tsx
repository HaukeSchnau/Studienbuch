import { Pager } from "@stu/ui/Pager";
import { Glide } from "@stu/ui/Glide";
import { Icon } from "@stu/ui/Icon";
import { Press } from "@stu/ui/Press";
import { Springs } from "@stu/ui/Springs";
import { Text } from "@stu/ui/Text";
import { TextWidth } from "@stu/ui/TextWidth";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLayout } from "@stu/ui/useLayout";
import { useSettled } from "@stu/ui/useSettled";
import { useStableCallback } from "@stu/ui/useStableCallback";
import { StyleSheet, useWindowDimensions, View } from "react-native";

import { DateText } from "@stu/core";
import { AgendaItem } from "./AgendaItem.ts";
import { StandFoot } from "./StandFoot.tsx";
import { useGrewOn } from "./useGrewOn.ts";
import { WeekDays } from "./WeekDays.tsx";
import type { WeekItem } from "./WeekItem.ts";
import { WeekLayout } from "./WeekLayout.ts";

export interface WeekGridProps {
  /** The shown week's number. The week before it is one less. */
  readonly page: number;
  /** A week by its number, for the shown one and its neighbours. `undefined` while it is read. */
  readonly week: (page: number) => WeekItem.Week | undefined;
  /** The finger turned to this week. Without it, the grid shows one week and doesn't move. */
  readonly onTurn?: ((page: number) => void) | undefined;
  /** The times of the school's lessons in all weeks, so turning to another week moves none. */
  readonly hours?: WeekLayout.Hours | undefined;
  /** From 768 points on: larger heads and times, and room for more than two lessons at once. */
  readonly wide?: boolean;
  /** The grown weekday, by its index. */
  readonly grown?: number | undefined;
  /** Grows a weekday, or with the grown one makes them all equal again. */
  readonly onGrow?: ((day: number) => void) | undefined;
  /** The grid's size where it is known before anything is drawn, as on the landing page's phone. */
  readonly size?: { readonly width: number; readonly height: number };
  /** The Stand under the grid, once it is old. */
  readonly stand?: AgendaItem.Stand | undefined;
  /**
   * `WeekItem.lastCourses` of a week by its number, under the grid. Given at all, the line keeps its
   * room in the weeks without one, so turning to another week moves nothing.
   */
  readonly lastCourses?: ((page: number) => AgendaItem.CourseLine | undefined) | undefined;
  /** Opens the courses of the Halbjahr that line asks about. */
  readonly onAnswer?: ((termId: string) => void) | undefined;
  /** Opens a lesson. Without it, cells open nothing. */
  readonly onOpen?: ((id: string) => void) | undefined;
  /** The lesson whose sheet is open beside the week. */
  readonly chosen?: string | undefined;
  /**
   * How far the lessons move up under the days' names, for a sheet below that would hide one.
   * `undefined` where no sheet can lie below.
   */
  readonly lift?: number | undefined;
}

// The weekdays' heads and the hours' rail at the left with its times, on a phone and from 768 points on.
const sizes = {
  phone: { head: 52, rail: 38, time: 12.5 },
  wide: { head: 40, rail: 52, time: 14 },
} as const;

type Sizes = (typeof sizes)[keyof typeof sizes];

// The room at the right.
const edge = Tokens.space.sm;

// The pages reach under the rail by this much, for the dot at now in a Monday.
const lap = 6;

/** A weekday has grown after this many milliseconds, to within a point. */
const growing = 400;

/** Two times on the rail closer than this would run into each other. */
const apart = 17;

/** The clock at now reaches higher than a time does, so one closer above it than this would stick out. */
const aboveNow = 28;

/** What a picture of holidays needs, so its title stands over the hills and the sticker. */
const pictureHeight = 320;

/**
 * Meine Woche: a column per day from edge to edge, as tall as the screen has room, with time running
 * down. Weeks follow the finger while the times stand still. It scrolls only where a
 * lesson would get too low for its words. The parent gives it its height, as with `flexGrow: 1`.
 */
export function WeekGrid({
  page,
  week,
  onTurn,
  hours: usual,
  wide = false,
  grown,
  onGrow,
  size,
  stand,
  lastCourses,
  onAnswer,
  onOpen,
  chosen,
  lift,
}: WeekGridProps) {
  const { color } = Theme.useTheme();
  const measured = useLayout();
  const grewOn = useGrewOn(grown, page);
  // The neighbours' days follow unseen once this week's have come to rest, so a tap moves them at once.
  const [followed, follow] = useSettled(grown, growing);
  const grownBeside = grewOn === page ? followed : grown;
  const grow = useStableCallback((day: number) => onGrow?.(day));
  const open = useStableCallback((id: string) => onOpen?.(id));
  const { width, height } = size ?? measured.layout ?? { width: 0, height: 0 };

  // Text in the grid grows with the setting only so far; from large text on, a day list replaces it.
  const scale = Math.min(
    Math.max(useWindowDimensions().fontScale, 1),
    Tokens.type.caption.maxScale,
  );

  // Until the lessons are back in their place, the names have a ground to hide them. At rest it would cut
  // the red clock and now's dot, which stand higher than their minute.
  const [rested] = useSettled(lift ?? 0, Springs.takes("sheetOpen"));
  const covers = (lift ?? 0) > 0 || rested > 0;
  const shown = week(page);

  // The neighbours count too, so nothing moves as one of them becomes the shown week.
  const drawn = (onTurn === undefined ? [shown] : [week(page - 1), shown, week(page + 1)]).filter(
    (each) => each !== undefined,
  );

  const hours = WeekLayout.span([usual, ...drawn.map((each) => each.hours)]);
  const { head, rail } = wide ? sizes.wide : sizes.phone;
  const heads = head * scale;

  const least = Math.max(
    0,
    ...drawn.map((each) =>
      Math.max(
        WeekLayout.of({ hours, cells: each.cells }, scale, wide).height,
        each.spans.length === 0 ? 0 : pictureHeight * scale,
      ),
    ),
  );

  // At least what the words need, also on the landing page's phone and before a new layout.
  const lessons = Math.max(height - heads, least);

  const days = (each: number) => {
    const drawnWeek = week(each);

    return drawnWeek === undefined ? null : (
      <View style={styles.page}>
        <WeekDays
          week={drawnWeek}
          hours={hours}
          width={width - rail - edge}
          height={lessons}
          heads={heads}
          scale={scale}
          wide={wide}
          grown={each === page ? grown : grownBeside}
          still={each !== grewOn}
          onGrow={onGrow === undefined ? undefined : grow}
          onOpen={onOpen === undefined ? undefined : open}
          chosen={chosen}
          lift={lift}
          covers={covers}
        />
      </View>
    );
  };

  return (
    <View style={styles.screen}>
      <View
        onLayout={size === undefined ? measured.onLayout : undefined}
        style={[
          size === undefined ? [styles.grid, { minHeight: heads + least }] : size,
          lift === undefined ? null : styles.cut,
        ]}
      >
        {width === 0 ? null : (
          <Glide y={-(lift ?? 0)} spring="sheetOpen" style={StyleSheet.absoluteFill}>
            {onTurn === undefined ? (
              <View style={[styles.pages, { left: rail - lap }]}>{days(page)}</View>
            ) : (
              <Pager
                page={page}
                onTurn={onTurn}
                onTouch={() => follow(grown)}
                render={days}
                style={[styles.pages, { left: rail - lap }]}
              />
            )}
            {/* Over the days, which pass under the times' last points. */}
            <Rail
              times={shown?.hours?.labels ?? []}
              now={shown?.now?.time}
              y={WeekLayout.scaled(hours, lessons)}
              top={heads}
              scale={scale}
              sizes={wide ? sizes.wide : sizes.phone}
            />
            {/* The times go under it as the lessons go under the days' names. */}
            <Glide y={lift ?? 0} spring="sheetOpen" style={styles.corner}>
              {covers ? (
                <View style={{ width: rail, height: heads, backgroundColor: color.canvas }} />
              ) : null}
            </Glide>
          </Glide>
        )}
      </View>
      {lastCourses === undefined ? null : (
        <LastCourses line={lastCourses(page)} onAnswer={onAnswer} />
      )}
      {stand === undefined ? null : (
        <View style={styles.stand}>
          <StandFoot stand={stand} />
        </View>
      )}
    </View>
  );
}

/** The week's line on a card of its own, a button where it asks for an answer, or only its room. */
function LastCourses({
  line,
  onAnswer,
}: {
  readonly line: AgendaItem.CourseLine | undefined;
  readonly onAnswer: ((termId: string) => void) | undefined;
}) {
  const { color } = Theme.useTheme();
  const text = line?.text;
  const onPress = line === undefined ? undefined : AgendaItem.opens(line, onAnswer);

  if (onPress !== undefined) {
    return (
      <Press
        accessibilityRole="button"
        accessibilityLabel={text}
        onPress={onPress}
        style={[
          styles.stand,
          styles.lastCourses,
          styles.answers,
          { backgroundColor: color.surface },
        ]}
      >
        <Text variant="footnote" weight="bold" style={[styles.words, { color: color.ink }]}>
          {text}
        </Text>
        <Icon name="chevron" color={color.inkSoft} size={18} />
      </Press>
    );
  }

  return (
    <View
      accessible={text !== undefined}
      aria-hidden={text === undefined}
      inert={text === undefined}
      pointerEvents={text === undefined ? "none" : undefined}
      style={[
        styles.stand,
        styles.lastCourses,
        { backgroundColor: color.surface },
        text === undefined ? styles.unseen : null,
      ]}
    >
      <Text variant="footnote" weight="bold" style={{ color: color.ink }}>
        {text ?? AgendaItem.lastCoursesLine}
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
  sizes: { rail, time: size },
}: {
  readonly times: ReadonlyArray<number>;
  readonly now: number | undefined;
  readonly y: (time: number) => number;
  readonly top: number;
  readonly scale: number;
  readonly sizes: Sizes;
}) {
  const { color } = Theme.useTheme();
  const kept: Array<number> = [];

  for (const time of times) {
    const last = kept.at(-1);
    const free = last === undefined || y(time) - y(last) >= apart * scale;

    const clear =
      now === undefined ||
      y(now) - y(time) >= aboveNow * scale ||
      y(time) - y(now) >= apart * scale;

    if (free && clear) kept.push(time);
  }

  const written = (time: number) => {
    const text = DateText.time(time);

    const fitted = TextWidth.fit({ texts: [text] }, "700", { size: size * scale, room: rail - 6 });

    return { text, style: { fontSize: fitted.size, lineHeight: 16 * scale } };
  };

  return (
    <View aria-hidden pointerEvents="none" style={[styles.rail, { top, width: rail }]}>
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
        <View
          style={[
            styles.clock,
            { top: y(now) - 9 * scale, width: rail - 4, backgroundColor: color.danger },
          ]}
        >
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

const styles = StyleSheet.create({
  screen: { flexGrow: 1 },
  grid: { flexGrow: 1 },
  cut: { overflow: "hidden" },
  corner: { position: "absolute", top: 0, left: 0, pointerEvents: "none" },
  stand: {
    marginHorizontal: Tokens.space.md,
    marginTop: Tokens.space.sm,
    borderRadius: Tokens.radius.field,
    overflow: "hidden",
  },
  lastCourses: { paddingHorizontal: Tokens.space.md, paddingVertical: Tokens.space.md },
  answers: { flexDirection: "row", alignItems: "center", gap: Tokens.space.sm, cursor: "pointer" },
  words: { flex: 1 },
  unseen: { opacity: 0 },
  pages: { position: "absolute", top: 0, right: 0, bottom: 0 },
  page: { position: "absolute", top: 0, right: edge, bottom: 0, left: lap },
  rail: { position: "absolute", left: 0, bottom: 0 },
  time: { position: "absolute", right: 2 },
  clock: {
    position: "absolute",
    left: 2,
    paddingVertical: 1,
    borderRadius: 9,
  },
  centred: { textAlign: "center" },
});
