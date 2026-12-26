import { CivilTime, Timetable } from "@stu/core";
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
 * a second, so only a `disconnected` device names them. What only an answer brings, a Halbjahr says
 * until it is over by `today`: nobody can answer for it then. `onSlip`: the slip on the same page says
 * what the lines about the last courses would.
 */
export const of = (
  {
    plan,
    carried,
    ungranted,
  }: Pick<TimetableState.Reading, "carried" | "ungranted"> & {
    readonly plan: Pick<TimetableState.Reading["plan"], "unsure">;
  },
  student: AsyncResult.AsyncResult<Onboarding.Reading, unknown>,
  disconnected: boolean,
  today: CivilTime.PlainDate,
  onSlip = false,
): CourseNotes => ({
  notes: [
    // Project days have no subject to name.
    ...(disconnected ? ungranted : []).flatMap(({ dates, subjects }) =>
      subjects.length === 0 ? [] : [{ dates, text: AgendaItem.awaited(subjects), awaits: true }],
    ),
    ...(onSlip ? [] : carried).map(({ termId, dates, hasMore }) =>
      hasMore && CivilTime.order(today, dates.end) <= 0
        ? { dates, text: TermText.more, answers: termId, explains: true }
        : { dates, text: AgendaItem.lastCoursesLine },
    ),
    ...Option.toArray(Onboarding.unchosen(student)).map((dates) => ({
      dates,
      text: AgendaItem.noCoursesLine,
      explains: true,
    })),
  ],
  lacking: Timetable.span([
    plan.unsure,
    Onboarding.lacking(student),
    ...ungranted.map(({ dates }) => dates),
    ...carried.flatMap(({ hasMore, dates }) => (hasMore ? [dates] : [])),
  ]),
});
