/**
 * Dates and times as German text, the one place the app, the landing page and the server's letters
 * and mails write them: "Mittwoch", "01.09.2026", "3. Dezember 2025", "8:00". An instant becomes
 * a date and a time of day in a zone through `School.now` first. A short weekday and its date never
 * break apart.
 */
import * as PlainDateFns from "temporal-polyfill/fns/PlainDate";
import { School } from "../school/School.ts";
import { SchoolCalendar } from "../school/SchoolCalendar.ts";
import { CivilDate } from "./CivilDate.ts";
import type { CivilTime } from "./CivilTime.ts";

export * as DateText from "./DateText.ts";

// ISO weekdays, Monday first.
const weekdays = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
const shortWeekdays = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

const months = [
  "Januar",
  "Februar",
  "März",
  "April",
  "Mai",
  "Juni",
  "Juli",
  "August",
  "September",
  "Oktober",
  "November",
  "Dezember",
];

/** "Mittwoch" */
export const weekday = (date: CivilTime.PlainDate) =>
  weekdays[PlainDateFns.dayOfWeek(date) - 1] ?? "";

/** "Mi" */
export const shortWeekday = (date: CivilTime.PlainDate) =>
  shortWeekdays[PlainDateFns.dayOfWeek(date) - 1] ?? "";

/** "November" */
export const month = (date: CivilTime.PlainDate) => months[date.month - 1] ?? "";

/** "9.11.2027" */
export const dayMonthYear = (date: CivilTime.PlainDate) =>
  `${String(date.day)}.${String(date.month)}.${String(date.year)}`;

/** Whether `date` needs no year: it lies in `today`'s year, or in the same school year. */
const isNear = (date: CivilTime.PlainDate, today: CivilTime.PlainDate) =>
  date.year === today.year || SchoolCalendar.startYear(date) === SchoolCalendar.startYear(today);

/** "9.11.", or "9.11.2027" outside `today`'s year and school year. */
export const dayMonth = (date: CivilTime.PlainDate, today: CivilTime.PlainDate) =>
  isNear(date, today) ? `${String(date.day)}.${String(date.month)}.` : dayMonthYear(date);

const twoDigits = (value: number) => String(value).padStart(2, "0");

/** "01.09.2026", as a letter or a form dates a day. */
export const numeric = (date: CivilTime.PlainDate) =>
  `${twoDigits(date.day)}.${twoDigits(date.month)}.${String(date.year)}`;

/** "Mo, 9.11.", on one line. */
export const short = (date: CivilTime.PlainDate, today: CivilTime.PlainDate) =>
  `${shortWeekday(date)},\u00A0${dayMonth(date, today)}`;

/** "9.11." on a page that names its school `year`, or "9.11.2027" for a date outside it. */
export const dayMonthIn = (date: CivilTime.PlainDate, year: CivilTime.DateRange) =>
  CivilDate.contains(year, date) ? dayMonth(date, date) : dayMonthYear(date);

/** "Mo, 9.11.", on one line, with the year as {@link dayMonthIn} has it. */
export const shortIn = (date: CivilTime.PlainDate, year: CivilTime.DateRange) =>
  `${shortWeekday(date)},\u00A0${dayMonthIn(date, year)}`;

/** A time of day as {@link CivilTime.TimeOfDay} counts it, such as "8:00". Seconds drop. */
export const time = (millis: number) => {
  const minutes = Math.floor(millis / 60_000);

  return `${String(Math.floor(minutes / 60))}:${twoDigits(minutes % 60)}`;
};

/**
 * An instant of the account, which belongs to no school, to the minute in Germany's zone:
 * "12.12.2026 um 10:13". "Geräte" and the operator console date a sign-in with it, so the
 * operator can match what the student reads.
 */
export const dayAtTime = (at: number) => {
  const moment = School.now(undefined, at);

  return `${numeric(moment.date)} um ${time(moment.time)}`;
};

/** "8:00 bis 9:30" */
export const range = (start: number, end: number) => `${time(start)} bis ${time(end)}`;

/** "9. Januar", on one line. */
export const longDayMonth = (date: CivilTime.PlainDate) =>
  `${String(date.day)}.\u00A0${month(date)}`;

/** "Sa, 9. Januar", on one line. */
export const medium = (date: CivilTime.PlainDate) =>
  `${shortWeekday(date)},\u00A0${longDayMonth(date)}`;

// Duden's, which leaves the short names whole.
const shortMonth = (date: CivilTime.PlainDate) =>
  month(date).replace(/^(Jan|Feb|Aug|Sept|Okt|Nov|Dez).*$/u, "$1.");

/** "16. bis 20. November", or "30. Nov. bis 4. Dez." across months. */
export const span = (first: CivilTime.PlainDate, last: CivilTime.PlainDate) =>
  first.month === last.month && first.year === last.year
    ? `${String(first.day)}. bis ${longDayMonth(last)}`
    : `${String(first.day)}. ${shortMonth(first)} bis ${String(last.day)}. ${shortMonth(last)}`;

/** `span` for a line shared with others: "16.–20. Nov.", or "30. Nov.–4. Dez." across months. */
export const shortSpan = (first: CivilTime.PlainDate, last: CivilTime.PlainDate) =>
  first.month === last.month && first.year === last.year
    ? `${String(first.day)}.–${String(last.day)}. ${shortMonth(last)}`
    : `${String(first.day)}. ${shortMonth(first)}–${String(last.day)}. ${shortMonth(last)}`;

/** "3. Dezember 2025", as a notice dates a day. Mails and exports are plain text, so its spaces are too. */
export const formal = (date: CivilTime.PlainDate) =>
  `${String(date.day)}. ${month(date)} ${String(date.year)}`;

/**
 * "Mittwoch, 11. November", as the Übersicht's hero names today. A heading at the largest text needs
 * its one break, after the weekday.
 */
export const long = (date: CivilTime.PlainDate) => `${weekday(date)}, ${longDayMonth(date)}`;

/** "9. Januar", or "9. Januar 2028" where {@link dayMonth} has the year. */
export const inWords = (date: CivilTime.PlainDate, today: CivilTime.PlainDate) =>
  isNear(date, today) ? longDayMonth(date) : `${longDayMonth(date)} ${String(date.year)}`;

/** `long`, with the year as {@link inWords} has it: "Mittwoch, 27. Oktober 2027". */
export const full = (date: CivilTime.PlainDate, today: CivilTime.PlainDate) =>
  `${weekday(date)}, ${inWords(date, today)}`;
