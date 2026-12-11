/**
 * How long a past lesson stays published (D113). A longer history of substitutions is a list of
 * teacher absences, which under the NPersVG needs the staff council's consent. The publish applies
 * the rule, and so does the daily sweep, which runs whatever the import does.
 */
import { CivilTime, type Lesson, Timetable } from "@stu/core";
import type { Tx } from "@stu/sync";

export * as Retention from "./Retention.ts";

/** Whether a lesson's day is more than `Timetable.keptDays` before `today`, the school's date. */
export const expired = (today: CivilTime.PlainDate) => {
  const oldest = Timetable.oldestKept(today);

  return ({ row }: Tx.Entry<Lesson.Row>) => CivilTime.order(row.date, oldest) < 0;
};
