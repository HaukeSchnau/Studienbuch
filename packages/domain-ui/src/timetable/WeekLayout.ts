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
  | { readonly kind: "lesson"; readonly cell: WeekItem.Cell }
  /** "+1": lessons at the time of those above it that found no room. */
  | { readonly kind: "more"; readonly count: number }
);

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

/** `cells` joined where they overlap, with two of those shown where three or more run at once. */
const groups = (cells: ReadonlyArray<WeekItem.Cell>): ReadonlyArray<Group> => {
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
      atOnce > 2 ? Arr.sort(Arr.sort(group, takingPlaceFirst).slice(0, 2), downwards) : group;

    return {
      day: group[0]?.day ?? 0,
      start: Math.min(...group.map((cell) => cell.start)),
      end: Math.max(...group.map((cell) => cell.end)),
      shown,
      hidden: group.length - shown.length,
    };
  });
};

const needed = ({ shown, hidden }: Group, scale: number) =>
  shown.length === 1
    ? Math.max(...shown.map((cell) => CellWords.lowest(cell, scale))) + gap
    : shown.length * (need.shared * scale + gap) + (hidden === 0 ? 0 : need.more * scale + gap);

/**
 * The height a week needs for its words at the text size `scale`, and its lessons placed in the
 * `height` it gets, which is that or more.
 */
export const of = (week: Pick<WeekItem.Week, "hours" | "cells">, scale: number) => {
  const all = groups(week.cells);
  const start = week.hours?.start ?? 0;
  const minutes = Math.max((week.hours?.end ?? 0) - start, shortestDay) / minute;

  const perMinute = Math.max(
    0,
    ...all.map((group) => {
      const lasts = (group.end - group.start) / minute;

      return needed(group, scale) / Math.max(lasts, shortestLesson);
    }),
  );

  return {
    height: Math.ceil(minutes * perMinute),
    place: (height: number): Layout => {
      const y = (time: number) => ((time - start) / minute / minutes) * height;

      // How far down each day is taken. After a lesson of a few minutes, whose line needs more, the
      // next one starts below it.
      const taken = new Map<number, number>();

      const placed = (group: Group): ReadonlyArray<Slot> => {
        const { shown, hidden, day } = group;
        const line = need.line * scale;
        const start = Math.max(y(group.start), taken.get(day) ?? 0);
        const whole = y(group.end) - start - gap;
        const strip = hidden === 0 ? 0 : need.more * scale + gap;
        const free = whole - strip - (shown.length - 1) * gap;

        // Several lessons in a few minutes: one button leads to them all.
        if (shown.length > 1 && free < shown.length * line) {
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
