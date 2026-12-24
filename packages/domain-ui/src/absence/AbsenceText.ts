import { CivilTime, DateText } from "@stu/core";

// How the Fehlzeiten screens word an absence: its days and its lessons.

export * as AbsenceText from "./AbsenceText.ts";

/** "Mo, 7.12.", or "Mo, 7.12. – Mi, 9.12." for several days. */
export const days = (range: CivilTime.DateRange, today: CivilTime.PlainDate) =>
  CivilTime.order(range.start, range.end) === 0
    ? DateText.short(range.start, today)
    : `${DateText.short(range.start, today)} – ${DateText.short(range.end, today)}`;

/** "1 Stunde", "3 Stunden". */
export const lessons = (count: number) => `${String(count)} ${count === 1 ? "Stunde" : "Stunden"}`;

/** "an 1 Tag", "an 3 Tagen". */
export const onDays = (count: number) => `an ${String(count)} ${count === 1 ? "Tag" : "Tagen"}`;

/** Whether signatures are missing, for the Übersicht's card. */
export const open = (count: number) =>
  count === 0
    ? "Alle Fehlzeiten sind entschuldigt."
    : count === 1
      ? "1 Fehlzeit ist noch nicht entschuldigt."
      : `${String(count)} Fehlzeiten sind noch nicht entschuldigt.`;

/** "Lehrkraft" of one course, "Lehrkräfte", or "2 von 4 Lehrkräften" once some have signed. */
export const teachers = (signed: number, all: number) =>
  all === 1
    ? "Lehrkraft"
    : signed === 0 || signed === all
      ? "Lehrkräfte"
      : `${String(signed)} von ${String(all)} Lehrkräften`;
