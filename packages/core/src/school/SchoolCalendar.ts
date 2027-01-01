/** Where school years turn, without `SchoolYear`'s table, which loads the sync engine. */
import type { CivilTime } from "../civil-time/CivilTime.ts";

export * as SchoolCalendar from "./SchoolCalendar.ts";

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

export const onOrAfter = (date: MonthDay, day: MonthDay) =>
  date.month > day.month || (date.month === day.month && date.day >= day.day);

/** The year in which the school year that holds `date` starts, such as 2026 for 2026/27. */
export const startYear = (date: CivilTime.PlainDate, calendar: Calendar = usual): number =>
  onOrAfter(date, calendar.start) ? date.year : date.year - 1;
