/**
 * Where a phone's week grid puts each lesson: at its time, and beside others at the same time by
 * sharing the height, never the width.
 */
import * as Arr from "effect/Array";
import * as Order from "effect/Order";

import { CellWords } from "./CellWords.ts";
import type { WeekItem } from "./WeekItem.ts";

export * as WeekLayout from "./WeekLayout.ts";

const minute = 60_000;

/** Between two cells of a column. */
const gap = 3;

/** What stands in a day's column, in points from the first lesson's start. */
export type Slot = {
  readonly day: number;
  readonly top: number;
  readonly height: number;
} & (
  | {
      readonly kind: "lesson";
      readonly cell: WeekItem.Cell;
      /** Others run at its time, so it stands above or below them and not at its time. */
      readonly shared: boolean;
    }
  /** "+1": lessons at the time of those above it that found no room. */
  | { readonly kind: "more"; readonly count: number }
);

/** The times a grid spans. */
export interface Hours {
  readonly start: number;
  readonly end: number;
}

/** From the earliest to the latest of several weeks' times. */
export const span = (all: ReadonlyArray<Hours | undefined>): Hours => {
  const known = all.filter((hours) => hours !== undefined);

  return known.length === 0
    ? { start: 0, end: 0 }
    : {
        start: Math.min(...known.map(({ start }) => start)),
        end: Math.max(...known.map(({ end }) => end)),
      };
};

export interface Layout {
  readonly y: (time: number) => number;
  /** From the top of each day down, as a screen reader and the Tab key go through them. */
  readonly slots: ReadonlyArray<Slot>;
}

// The least heights at the usual text size: of a lesson that shares its time, which is two lines, of
// "+1", a target for the finger, and of whatever stands in a slot of a few minutes, one line.
const need = { shared: 34, more: 24, line: 16 };

/** A cancelled lesson beside its replacement gets no more than its two lines, with some air. */
const offHeight = 42;

// A few lessons fill a short week, but one lesson doesn't fill the screen.
const shortestDay = 5 * 60 * minute;

// A shorter lesson doesn't stretch the whole week until its words fit. It gets fewer of them.
const shortestLesson = 45;

/** Lessons of a day that overlap, directly or through others. */
interface Group {
  readonly day: number;
  readonly start: number;
  readonly end: number;
  /** Top to bottom. */
  readonly all: ReadonlyArray<WeekItem.Cell>;
  /** Those of them a narrow column has room for. */
  readonly shown: ReadonlyArray<WeekItem.Cell>;
  readonly hidden: number;
}

const isOff = (cell: WeekItem.Cell) => cell.off !== undefined;

// Of two lessons at the same time, the cancelled one stands above its replacement.
const downwards: Order.Order<WeekItem.Cell> = Order.combineAll([
  Order.mapInput(Order.Number, (cell: WeekItem.Cell) => cell.start),
  Order.mapInput(Order.Number, (cell: WeekItem.Cell) => cell.end),
  Order.mapInput(Order.Boolean, (cell: WeekItem.Cell) => !isOff(cell)),
]);

const takingPlaceFirst = Order.mapInput(Order.Boolean, isOff);

/**
 * `cells` joined where they overlap. Where three or more run at once, two of them show, or `every` one
 * in columns wide enough for lower cells.
 */
const groups = (cells: ReadonlyArray<WeekItem.Cell>, every: boolean): ReadonlyArray<Group> => {
  const joined: Array<Array<WeekItem.Cell>> = [];

  for (const cell of Arr.sort(cells, downwards)) {
    const open = joined.find(
      (group) => group[0]?.day === cell.day && group.some((other) => cell.start < other.end),
    );

    if (open === undefined) joined.push([cell]);
    else open.push(cell);
  }

  return joined.map((group) => {
    const atOnce = Math.max(...group.map((cell) => cell.lanes));

    const shown =
      atOnce > 2 && !every
        ? Arr.sort(Arr.sort(group, takingPlaceFirst).slice(0, 2), downwards)
        : group;

    return {
      day: group[0]?.day ?? 0,
      start: Math.min(...group.map((cell) => cell.start)),
      end: Math.max(...group.map((cell) => cell.end)),
      all: group,
      shown,
      hidden: group.length - shown.length,
    };
  });
};

const needed = ({ shown, hidden }: Group, scale: number) =>
  shown.length === 1
    ? Math.max(...shown.map((cell) => CellWords.lowest(cell, scale))) + gap
    : shown.length * (need.shared * scale + gap) + (hidden === 0 ? 0 : need.more * scale + gap);

const minutesOf = ({ start, end }: Hours) => Math.max(end - start, shortestDay) / minute;

/** Where a time stands in a grid `height` points tall. */
export const scaled = (hours: Hours, height: number) => (time: number) =>
  ((time - hours.start) / minute / minutesOf(hours)) * height;

/** How far down a running lesson is darker, and whether that ends at now, level with the clock. */
export interface Shade {
  readonly height: number;
  readonly toNow: boolean;
}

/**
 * The shade of a lesson with `now` as far down its day, `undefined` unless it runs. One that shares its
 * time doesn't stand at it, so a shade up to now would leave the lower one as if still to come. It is
 * darker as a whole.
 */
export const shade = (
  { cell, shared, top, height }: Extract<Slot, { readonly kind: "lesson" }>,
  now: number | undefined,
): Shade | undefined => {
  if (now === undefined || cell.phase !== "now") return undefined;

  return shared
    ? { height, toNow: false }
    : { height: Math.min(Math.max(now - top, 0), height), toNow: true };
};

/**
 * The height a week needs for its words at the text size `scale`, and its lessons placed in the
 * `height` it gets, which is that or more. A `full` day shows all of its lessons: it is wide enough to
 * say them in lower cells, so growing one never changes the week's height.
 */
export const of = (
  { hours, cells }: { readonly hours: Hours; readonly cells: ReadonlyArray<WeekItem.Cell> },
  scale: number,
  every = false,
) => {
  const all = groups(cells, every);

  // Wide columns say three lessons at once in the height that two of them need.
  const perMinute = Math.max(
    0,
    ...groups(cells, false).map((group) => {
      const lasts = (group.end - group.start) / minute;

      return needed(group, scale) / Math.max(lasts, shortestLesson);
    }),
  );

  return {
    height: Math.ceil(minutesOf(hours) * perMinute),
    place: (height: number, full: (day: number) => boolean = () => false): Layout => {
      const y = scaled(hours, height);

      // How far down each day is taken. After a lesson of a few minutes, whose line needs more, the
      // next one starts below it.
      const taken = new Map<number, number>();

      const placed = (group: Group): ReadonlyArray<Slot> => {
        const { day } = group;
        const wide = full(day);
        const shown = wide ? group.all : group.shown;
        const hidden = wide ? 0 : group.hidden;
        const line = need.line * scale;
        const start = Math.max(y(group.start), taken.get(day) ?? 0);
        const whole = y(group.end) - start - gap;
        const strip = hidden === 0 ? 0 : need.more * scale + gap;
        const free = whole - strip - (shown.length - 1) * gap;

        // Several lessons in a few minutes: one button leads to them all.
        if (!wide && shown.length > 1 && free < shown.length * line) {
          const count = shown.length + hidden;

          return [{ kind: "more", day, count, top: start, height: Math.max(whole, line) }];
        }

        const offs = shown.filter(isOff).length;
        const on = shown.length - offs;
        const share = Math.max(free / shown.length, line);
        const offShare = on === 0 ? share : Math.min(share, offHeight * scale);
        const onShare = on === 0 ? share : Math.max((free - offs * offShare) / on, line);
        let top = start;

        const lessons = shown.map((cell): Slot => {
          const slot = {
            kind: "lesson",
            day,
            cell,
            shared: group.all.length > 1,
            top,
            height: isOff(cell) ? offShare : onShare,
          } as const;

          top += slot.height + gap;

          return slot;
        });

        return hidden === 0
          ? lessons
          : [...lessons, { kind: "more", day, count: hidden, top, height: need.more * scale }];
      };

      const slots = all.flatMap((group) => {
        const own = placed(group);
        const last = own.at(-1);

        if (last !== undefined) taken.set(group.day, last.top + last.height + gap);

        return own;
      });

      return { y, slots };
    },
  };
};
