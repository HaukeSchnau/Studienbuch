/** A school year, usually August 1 to July 31, as the school's timetable source names it. */
import { Ids, Sync } from "@stu/sync";
import * as Schema from "effect/Schema";
import * as PlainDateFns from "temporal-polyfill/fns/PlainDate";
import { CivilTime } from "../civil-time/CivilTime.ts";

export * as SchoolYear from "./SchoolYear.ts";

export const Id = Ids.Id.pipe(Schema.brand("SchoolYearId"));

export type Id = typeof Id.Type;

/** In the School space. */
export const Row = Sync.table("SchoolYear", {
  class: "readable",
  fields: {
    /** Such as "2026/27". */
    name: Schema.String,
    dates: CivilTime.DateRange,
  },
});

export type Row = Sync.Row<typeof Row>;

/** A day of the year, such as `{ month: 8, day: 1 }` for August 1. */
export interface MonthDay {
  readonly month: number;
  readonly day: number;
}

/** Where a school's years and Halbjahre turn, the same days every year. */
export interface Calendar {
  /**
   * The first day of a school year. It lies after the last school day of one year and on or
   * before the first of the next, so a school whose timetable source starts the year on 27 July
   * may name 20 July.
   */
  readonly start: MonthDay;
  /** The first day of the second Halbjahr. */
  readonly secondHalf: MonthDay;
}

/** August 1 to July 31, with the second Halbjahr from February 1. */
export const usual: Calendar = {
  start: { month: 8, day: 1 },
  secondHalf: { month: 2, day: 1 },
};

/** A Halbjahr of {@link around}'s year. */
export interface Half {
  readonly number: 1 | 2;
  /** Such as "1. Halbjahr 2026/27". */
  readonly name: string;
  readonly dates: CivilTime.DateRange;
}

const onOrAfter = (date: MonthDay, day: MonthDay) =>
  date.month > day.month || (date.month === day.month && date.day >= day.day);

/**
 * The school year of `calendar` that holds `date`, with its starting year as its id, such as
 * `2026` for 2026/27. `current` is the half that holds `date`. A school whose timetable source
 * names its years keeps those.
 */
export const around = (date: CivilTime.PlainDate, calendar: Calendar = usual) => {
  const start = onOrAfter(date, calendar.start) ? date.year : date.year - 1;
  const name = `${start}/${String(start + 1).slice(-2)}`;
  const on = (year: number, day: MonthDay) => PlainDateFns.create(year, day.month, day.day);
  const secondYear = onOrAfter(calendar.secondHalf, calendar.start) ? start : start + 1;
  const secondStart = on(secondYear, calendar.secondHalf);

  const half = (number: Half["number"], dates: CivilTime.DateRange): Half => ({
    number,
    name: `${number}. Halbjahr ${name}`,
    dates,
  });

  const first = half(1, {
    start: on(start, calendar.start),
    end: CivilTime.addDays(secondStart, -1),
  });

  const second = half(2, {
    start: secondStart,
    end: CivilTime.addDays(on(start + 1, calendar.start), -1),
  });

  const row: Row = { name, dates: { start: first.dates.start, end: second.dates.end } };

  return {
    id: Id.make(`${start}`),
    row,
    halves: [first, second] as const,
    current: CivilTime.contains(first.dates, date) ? first : second,
  };
};
