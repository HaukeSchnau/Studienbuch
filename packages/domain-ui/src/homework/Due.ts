/**
 * When homework is due, in words, relative to today: "Bis morgen", "Bis Freitag", "Überfällig seit
 * Montag", "Erledigt am Dienstag" (m1-screens.md). Overdue follows core's `HomeworkDates.isOverdue`.
 */
import { type CivilTime, DateText, HomeworkDates } from "@stu/core";
import * as PlainDateFns from "temporal-polyfill/fns/PlainDate";

export * as Due from "./Due.ts";

/** When a homework is due: its day, and today the start of its lesson (`CivilTime.TimeOfDay`). */
interface Dated {
  readonly dueOn: CivilTime.PlainDate;
  readonly dueAt?: number | undefined;
}

const done = (doneOn: CivilTime.PlainDate, today: CivilTime.PlainDate) => {
  const ago = PlainDateFns.diffDays(doneOn, today);

  return ago <= 0
    ? "Heute erledigt"
    : ago === 1
      ? "Gestern erledigt"
      : `Erledigt am ${ago < 7 ? DateText.weekday(doneOn) : DateText.dayMonth(doneOn, today)}`;
};

/**
 * When an open homework is due, in its row: "heute, 11:40", "Freitag", "11. Januar", "seit Montag
 * überfällig". Under a heading that says "Heute" or "Überfällig" the row doesn't say it again.
 */
export const brief = (
  { dueOn, dueAt }: Dated,
  today: CivilTime.PlainDate,
  headed: boolean,
): string | undefined => {
  const words = near(dueOn, today) ?? dayWithin(dueOn, today);
  const days = PlainDateFns.diffDays(today, dueOn);

  if (days > 0) return words;

  if (days < 0) return `seit ${words}${headed ? "" : " überfällig"}`;

  const parts = [
    ...(headed ? [] : [words]),
    ...(dueAt === undefined ? [] : [DateText.time(dueAt)]),
  ];

  return parts.length === 0 ? undefined : parts.join(", ");
};

/** The day a homework was done, in its row under "Erledigt": "heute", "am Dienstag". */
export const doneBrief = (doneOn: CivilTime.PlainDate, today: CivilTime.PlainDate): string =>
  near(doneOn, today) ?? `am ${dayWithin(doneOn, today)}`;

/** Due today or late, so its row carries a mark. */
export const isPressing = (dueOn: CivilTime.PlainDate, today: CivilTime.PlainDate) =>
  PlainDateFns.diffDays(today, dueOn) <= 0;

/** "heute", "morgen" and "gestern". */
const near = (date: CivilTime.PlainDate, today: CivilTime.PlainDate) =>
  ({ "-1": "gestern", "0": "heute", "1": "morgen" })[String(PlainDateFns.diffDays(today, date))];

/** The day on a homework's page: "Heute, Mittwoch", "Morgen, Donnerstag", "Freitag, 20. November". */
export const day = (date: CivilTime.PlainDate, today: CivilTime.PlainDate): string => {
  const days = PlainDateFns.diffDays(today, date);

  return days === 0
    ? `Heute, ${DateText.weekday(date)}`
    : days === 1
      ? `Morgen, ${DateText.weekday(date)}`
      : DateText.full(date, today);
};

/** "Freitag" within a week, else "11. Januar", with the year only where it could be another one. */
const dayWithin = (date: CivilTime.PlainDate, today: CivilTime.PlainDate) => {
  const days = Math.abs(PlainDateFns.diffDays(today, date));

  return days < 7
    ? DateText.weekday(date)
    : days < 180
      ? `${String(date.day)}. ${DateText.month(date)}`
      : DateText.formal(date);
};

/** The due date as a lesson's sheet and a screen reader say it. */
export const label = (
  homework: HomeworkDates.Listed & Dated,
  today: CivilTime.PlainDate,
): string => {
  if (homework.doneOn !== undefined) return done(homework.doneOn, today);

  const days = PlainDateFns.diffDays(today, homework.dueOn);

  if (HomeworkDates.isOverdue(homework, today)) {
    if (days === -1) return "Überfällig seit gestern";

    return `Überfällig seit ${days > -7 ? DateText.weekday(homework.dueOn) : DateText.dayMonth(homework.dueOn, today)}`;
  }

  return days === 0
    ? `Heute fällig${homework.dueAt === undefined ? "" : `, ${DateText.time(homework.dueAt)}`}`
    : days === 1
      ? "Bis morgen"
      : `Bis ${days < 7 ? DateText.weekday(homework.dueOn) : DateText.short(homework.dueOn, today)}`;
};
