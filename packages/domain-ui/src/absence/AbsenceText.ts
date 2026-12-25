import { CivilTime, DateText } from "@stu/core";

import { SignatureText } from "../signature/SignatureText.ts";

// How the Fehlzeiten screens word an absence: its days and its lessons.

export * as AbsenceText from "./AbsenceText.ts";

/** "Mo, 7.12.", or "Mo, 7.12. – Mi, 9.12." for several days. */
export const days = (range: CivilTime.DateRange, today: CivilTime.PlainDate) =>
  CivilTime.order(range.start, range.end) === 0
    ? DateText.short(range.start, today)
    : `${DateText.short(range.start, today)} – ${DateText.short(range.end, today)}`;

/** "Mi, 2. Dezember", whose day and month stay on one line. */
export const date = (day: CivilTime.PlainDate) => DateText.medium(day).replace(". ", ".\u00A0");

/** "Mi, 2. Dezember", "Do, 10. – Fr, 11. Dezember", as a slip is dated. */
export const long = ({ start, end }: CivilTime.DateRange) => {
  if (CivilTime.order(start, end) === 0) return date(start);

  const first =
    start.month === end.month
      ? `${DateText.shortWeekday(start)}, ${String(start.day)}.`
      : date(start);

  return `${first} – ${date(end)}`;
};

/** "Mittwoch, 2. Dezember", or "Donnerstag, 10. Dezember bis Freitag, 11. Dezember", for a screen reader. */
export const spoken = ({ start, end }: CivilTime.DateRange, today: CivilTime.PlainDate) =>
  CivilTime.order(start, end) === 0
    ? DateText.full(start, today)
    : `${DateText.full(start, today)} bis ${DateText.full(end, today)}`;

/** "Klausur verpasst", with the school's word for it. */
export const examMissed = (name: string) => `${name} verpasst`;

/** Whom to ask about a missed Klausur. True in every Jahrgang, as it names no rule. */
export const ask = (teacher: string | undefined) =>
  `Sprich ${teacher ?? "deine Lehrkraft"} bald an, wie es weitergeht.`;

/** Below a list that calls absences "entschuldigt". The legal thread's wording (D139). */
export const schoolDecides = "Ob das als Entschuldigung genügt, entscheidet deine Schule.";

/** Whose signature an absence still lacks, by {@link SignatureText.short} or a teacher's own name. */
export const missing = (
  signers: ReadonlyArray<{
    readonly whose: SignatureText.Whose;
    readonly teacher?: string | undefined;
  }>,
) => {
  const [only, ...more] = signers;

  return only === undefined
    ? "Entschuldigt."
    : more.length > 0
      ? `${String(signers.length)} Unterschriften fehlen.`
      : only.teacher === undefined
        ? `${SignatureText.of(only.whose)} fehlt.`
        : `Unterschrift von ${only.teacher} fehlt.`;
};

/** "1 Stunde", "3 Stunden". */
export const lessons = (count: number) => `${String(count)} ${count === 1 ? "Stunde" : "Stunden"}`;

/** "an 1 Tag", "an 3 Tagen". */
export const onDays = (count: number) => `an ${String(count)} ${count === 1 ? "Tag" : "Tagen"}`;

/** "Lehrkraft" of one course, "Lehrkräfte", or "2 von 4 Lehrkräften" once some have signed. */
export const teachers = (signed: number, all: number) =>
  all === 1
    ? "Lehrkraft"
    : signed === 0 || signed === all
      ? "Lehrkräfte"
      : `${String(signed)} von ${String(all)} Lehrkräften`;
