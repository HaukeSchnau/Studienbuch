import { DateText, type HomeworkDates, type School, Timetable } from "@stu/core";
import { Shower } from "@stu/domain-ui/timetable/Shower";
import { AgendaItem } from "@stu/domain-ui/timetable/AgendaItem";
import { DayLine } from "@stu/domain-ui/timetable/DayLine";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { AbsencesState } from "../absences/AbsencesState.ts";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { NotebookSchool } from "../device-status/NotebookSchool.ts";
import { HomeworkState } from "../homework/HomeworkState.ts";
import { Onboarding } from "../onboarding/Onboarding.ts";
import { OnboardingState } from "../onboarding/OnboardingState.ts";
import { TimetableState } from "../school-timetable/TimetableState.ts";
import { CourseNotes } from "../term-change/CourseNotes.ts";

// What the Übersicht shows, put together from the account's atoms, so its screen only draws.

export * as OverviewState from "./OverviewState.ts";

export interface Overview extends HomeworkState.Screen {
  /** The first name from the encrypted profile, which a locked device can't read. */
  readonly name: Option.Option<string>;
  /** The school's end once it has given notice, for the banner that asks to save the entries. */
  readonly ending: Option.Option<Ending>;
}

export interface Ending extends NotebookSchool.Ending {
  /** Whether this device can save the entries. One that can't deletes them without asking again. */
  readonly canSave: boolean;
}

/** The day on the wave and the same day as a list, with the Stand under it once it is old. */
export interface Agenda extends AgendaItem.Agenda {
  readonly day: DayLine.Day;
  readonly stand: AgendaItem.Stand | undefined;
  /** The line about the day's courses (`AgendaItem.lastCourses`). */
  readonly lastCourses: AgendaItem.CourseLine | undefined;
}

/**
 * The day `Timetable.shown` picks at `now`, in words, with the Stand once it is old and the
 * `homework` the device can read on its lessons.
 */
export const agendaAt = (
  held: TimetableState.Reading,
  now: School.Now,
  disconnected: boolean,
  homework: ReadonlyArray<HomeworkDates.OfCourse>,
  { notes, lacking }: CourseNotes.CourseNotes,
): Agenda => {
  const plan = { ...held.plan, lacking };
  const shown = Timetable.shown(plan, now);
  const list = AgendaItem.agenda(shown, held.names, now, homework);

  return {
    ...list,
    day: DayLine.day(plan, shown, held.names, now, homework),
    stand:
      list.card === undefined
        ? undefined
        : AgendaItem.staleStand(held.observedAt, now, disconnected),
    lastCourses: AgendaItem.lastCoursesOf(shown, notes),
  };
};

const timetable = Atom.family((accountId: string) =>
  Atom.make((get) =>
    Option.map(get(DeviceStatus.today(accountId)), (today) =>
      get(TimetableState.thisWeek(accountId, today)),
    ),
  ),
);

/**
 * The account's day, again as each minute begins. It has an atom of its own, so the minute redraws
 * the day and nothing else on the screen. Without lessons it could read, the day has only its name.
 * `None` until the device has read its clock and the notebook.
 */
export const agenda = Atom.family((accountId: string) =>
  Atom.make((get): Option.Option<Agenda> => {
    const current = get(HomeworkState.screen(accountId));
    const now = get(DeviceStatus.now(accountId));
    const held = Option.flatMap(get(timetable(accountId)), AsyncResult.value);
    const student = get(OnboardingState.reading(accountId));

    if (Option.isNone(current) || Option.isNone(now)) return Option.none();

    const { reading, disconnected } = current.value;

    return Option.some(
      held.pipe(
        Option.flatten,
        Option.match({
          onNone: () => ({
            heading: DateText.long(now.value.date),
            card: undefined,
            day: DayLine.unknown(now.value.date),
            stand: undefined,
            lastCourses: undefined,
          }),
          onSome: (value) =>
            agendaAt(
              value,
              now.value,
              disconnected,
              Option.match(reading, { onNone: () => [], onSome: ({ homework }) => homework }),
              CourseNotes.of(
                value,
                student,
                disconnected,
                now.value.date,
                Onboarding.asksOnSlip(student),
              ),
            ),
        }),
      ),
    );
  }),
);

/**
 * The list's heading when it shows another day than today, "Das steht morgen an:". Today's list needs
 * none. It changes with the day and not with the minute.
 */
export const heading = Atom.family((accountId: string) =>
  Atom.make((get) =>
    Option.match(get(agenda(accountId)), {
      onNone: () => undefined,
      onSome: ({ heading: named, day }) =>
        day.stops.length > 0 && day.other === undefined ? undefined : named,
    }),
  ),
);

/** Whether a refused entry lies on the page, which could be lost: then no other paper is yellow. */
export const refused = Atom.family((accountId: string) =>
  Atom.make((get) => {
    const any = (reading: { readonly refusals: ReadonlyArray<unknown> }) =>
      reading.refusals.length > 0;

    return (
      Option.exists(get(HomeworkState.screen(accountId)), (each) =>
        Option.exists(each.reading, any),
      ) ||
      Option.exists(get(AbsencesState.screen(accountId)), (each) =>
        Option.exists(each.reading, any),
      )
    );
  }),
);

/** The snow of the winter holidays. */
export const shower = Atom.make<Shower.Shower>({ ...Shower.initial });

/**
 * The Übersicht of the account, `None` until the device has read who the student is and its
 * timetable, so neither the greeting nor the day changes as the screen appears. A read that failed
 * shows it without the name, or without the lessons.
 */
export const overview = Atom.family((accountId: string) =>
  Atom.make((get): Option.Option<Overview> => {
    const name = Onboarding.greeting(get(OnboardingState.reading(accountId)));
    // Before the homework, as the device answers one read after the other: the page waits for its day.
    const lessons = get(timetable(accountId));
    const current = get(HomeworkState.screen(accountId));

    if (Option.isNone(name) || Option.isNone(current) || Option.isNone(lessons)) {
      return Option.none();
    }

    if (AsyncResult.isInitial(lessons.value)) return Option.none();

    return Option.some({
      ...current.value,
      name: name.value,
      ending: Option.flatMap(
        NotebookSchool.ending(get(DeviceStatus.endsOn(accountId)), current.value.today),
        (ending) =>
          Option.map(get(DeviceStatus.canSave(accountId)), (canSave) => ({ ...ending, canSave })),
      ),
    });
  }),
);
