/**
 * Arithmetic on CivilTime's dates without its schemas, for bundles that must not load Effect Schema,
 * such as the landing page. What that page shows calculates with this module and takes only types
 * from `CivilTime`, which offers the same functions to everybody else.
 */
import * as Order from "effect/Order";
import * as PlainDateFns from "temporal-polyfill/fns/PlainDate";
import type { CivilTime } from "./CivilTime.ts";

export * as CivilDate from "./CivilDate.ts";

/** The date of a year, a month from 1 and a day of it. */
export const on = (year: number, month: number, day: number): CivilTime.PlainDate =>
  PlainDateFns.create(year, month, day);

/** Earlier dates first. */
export const order: Order.Order<CivilTime.PlainDate> = Order.make((self, that) => {
  const sign = PlainDateFns.compare(self, that);

  return sign < 0 ? -1 : sign > 0 ? 1 : 0;
});

/** Whether `date` lies in `range`, whose both ends belong to it. */
export const contains = (range: CivilTime.DateRange, date: CivilTime.PlainDate): boolean =>
  order(range.start, date) <= 0 && order(date, range.end) <= 0;

/** The date as rows write it, such as `2026-10-29`. Such text sorts as the dates do. */
export const format = (date: CivilTime.PlainDate): string => PlainDateFns.toString(date);

export const addDays = (date: CivilTime.PlainDate, days: number): CivilTime.PlainDate =>
  PlainDateFns.addDays(date, days);

/** Months later, or that month's last day if shorter: 31 January and a month is 28 February. */
export const addMonths = (date: CivilTime.PlainDate, months: number): CivilTime.PlainDate =>
  PlainDateFns.addMonths(date, months);

/** Days from `from` to `to`, negative when `to` is earlier. */
export const daysUntil = (from: CivilTime.PlainDate, to: CivilTime.PlainDate): number =>
  PlainDateFns.diffDays(from, to);

/** 1 for Monday to 7 for Sunday. */
export const dayOfWeek = (date: CivilTime.PlainDate): number => PlainDateFns.dayOfWeek(date);

/**
 * The ISO 8601 week, such as `2026-W53` for 31 December 2026. Its year is the week's, which
 * differs from the date's around New Year, where legacy counted 1 January 2027 as week 0.
 */
export const isoWeek = (date: CivilTime.PlainDate): string =>
  `${PlainDateFns.yearOfWeek(date)}-W${String(PlainDateFns.weekOfYear(date)).padStart(2, "0")}`;
