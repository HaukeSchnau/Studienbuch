import { CivilTime } from "@stu/core";
import { DateText } from "@stu/domain-ui/calendar/DateText";
import type { AgendaItem } from "@stu/domain-ui/timetable/AgendaItem";
import * as Option from "effect/Option";

import { Links } from "../../ui/Links.ts";

export * as LessonReport from "./LessonReport.ts";

/**
 * "Fehler melden" on the lesson sheet (D12): a mail naming the lesson as the import knows it, by
 * its ids, course, week and day, so a wrong lesson can be traced back to the school's timetable.
 * It names no person, neither the student nor a teacher, and the student adds what is wrong.
 */
export const mail = (
  lesson: Pick<AgendaItem.Source, "id" | "course" | "courseId" | "date" | "start" | "end">,
  weekLabel: Option.Option<string>,
) =>
  Links.supportMail("Fehler im Stundenplan", "Moin, in dieser Stunde stimmt etwas nicht:", [
    `Stunde: ${lesson.id}`,
    `Kurs: ${lesson.course} (${lesson.courseId})`,
    `Woche: ${CivilTime.isoWeek(lesson.date)}${Option.match(weekLabel, {
      onNone: () => "",
      onSome: (label) => ` (${label})`,
    })}`,
    `Tag: ${DateText.weekday(lesson.date)}, ${CivilTime.format(lesson.date)}, ${DateText.time(lesson.start)}–${DateText.time(lesson.end)}`,
  ]);
