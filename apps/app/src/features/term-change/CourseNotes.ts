import type { CivilTime } from "@stu/core";
import { TermText } from "@stu/domain-ui/term/TermText";
import { AgendaItem } from "@stu/domain-ui/timetable/AgendaItem";
import * as Option from "effect/Option";
import type * as AsyncResult from "effect/reactivity/AsyncResult";

import { Onboarding } from "../onboarding/Onboarding.ts";
import type { TimetableState } from "../school-timetable/TimetableState.ts";

// What the timetable says under a Halbjahr's days about the courses it shows them with, for the
// Übersicht and Meine Woche.

export * as CourseNotes from "./CourseNotes.ts";

export interface CourseNotes {
  readonly notes: ReadonlyArray<AgendaItem.CourseNote>;
  /** `Timetable.Plan`'s `lacking`. */
  readonly lacking: CivilTime.DateRange | undefined;
}

/**
 * The notes for what the device holds of the timetable. Online, a new course's lessons arrive within
 * a second, so only a `disconnected` device names them.
 */
export const of = (
  { carried, ungranted }: Pick<TimetableState.Reading, "carried" | "ungranted">,
  student: AsyncResult.AsyncResult<Onboarding.Reading, unknown>,
  disconnected: boolean,
): CourseNotes => ({
  notes: [
    ...(disconnected ? ungranted : []).map(({ dates, subjects }) => ({
      dates,
      text: AgendaItem.awaited(subjects),
    })),
    ...carried.map(({ dates, hasMore }) => ({
      dates,
      text: hasMore ? TermText.more : AgendaItem.lastCoursesLine,
    })),
    ...Option.toArray(Onboarding.unchosen(student)).map((dates) => ({
      dates,
      text: AgendaItem.noCoursesLine,
      explains: true,
    })),
  ],
  lacking: Onboarding.lacking(student) ?? ungranted[0]?.dates,
});
