/** A course's exams as the school published them, and how the screens name and count down to one. */
import type { CivilTime, Exam } from "@stu/core";
import * as Arr from "effect/Array";
import * as PlainDateFns from "temporal-polyfill/fns/PlainDate";

export * as ExamLine from "./ExamLine.ts";

/** One exam of a course. */
export interface ExamLine extends Pick<Exam.Row, "date" | "start" | "end" | "kind"> {
  readonly id: string;
}

/** An exam by the school's name for its kind, "Klausur" where the school gave none. */
export const name = (exam: Pick<Exam.Row, "kind">) => exam.kind ?? "Klausur";

/** An exam's name without the school's own numbers: "Klausur" for "Klausur Sek2". */
export const short = (kind: string) => kind.replace(/\s+\S*\d.*$/u, "");

/** The first of `exams`, in order of time, that is today or later. */
export const next = <E extends Pick<Exam.Row, "date">>(
  exams: ReadonlyArray<E>,
  today: CivilTime.PlainDate,
) => Arr.findFirst(exams, (exam) => PlainDateFns.compare(exam.date, today) >= 0);

/** Those today or later, and those over. */
export const split = <E extends Pick<Exam.Row, "date">>(
  exams: ReadonlyArray<E>,
  today: CivilTime.PlainDate,
) => ({
  ahead: exams.filter((exam) => PlainDateFns.compare(exam.date, today) >= 0),
  past: exams.filter((exam) => PlainDateFns.compare(exam.date, today) < 0),
});

/** "heute", "morgen", "in 9 Tagen" */
export const until = (date: CivilTime.PlainDate, today: CivilTime.PlainDate) => {
  const days = PlainDateFns.diffDays(today, date);

  return days === 0 ? "heute" : days === 1 ? "morgen" : `in ${String(days)} Tagen`;
};
