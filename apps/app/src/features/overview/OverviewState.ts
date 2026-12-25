import {
  CivilTime,
  DateText,
  type HomeworkDates,
  type Notebook,
  type School,
  Timetable,
} from "@stu/core";
import { HomeworkItem } from "@stu/domain-ui/homework/HomeworkItem";
import { Shower } from "@stu/domain-ui/timetable/Shower";
import { AgendaItem } from "@stu/domain-ui/timetable/AgendaItem";
import { DayLine } from "@stu/domain-ui/timetable/DayLine";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { NotebookSchool } from "../device-status/NotebookSchool.ts";
import { HomeworkState } from "../homework/HomeworkState.ts";
import { Onboarding } from "../onboarding/Onboarding.ts";
import { OnboardingState } from "../onboarding/OnboardingState.ts";
import { TimetableState } from "../timetable/TimetableState.ts";

// What the Übersicht shows, put together from the account's atoms, so its screen only draws.

export * as OverviewState from "./OverviewState.ts";

export interface Overview extends HomeworkState.Screen {
  /** The first name from the encrypted profile, which a locked device can't read. */
  readonly name: Option.Option<string>;
  /** `None` until the device has read the notebook, or when the account has none. */
  readonly panel: Option.Option<Panel>;
  /** The school's end once it has given notice, for the banner that asks to save the entries. */
  readonly ending: Option.Option<NotebookSchool.Ending>;
}

/** The notebook's homework as the panel shows it. */
export interface Panel {
  readonly notebook: Notebook.Id;
  /**
   * `undefined` until the device holds the notebook's key. Without it the homework rows stay
   * sealed, and an empty list would say there is no homework.
   */
  readonly items: ReadonlyArray<HomeworkItem.Item> | undefined;
}

/** The day on the wave and the same day as a list, with the Stand under it once it is old. */
export interface Agenda extends AgendaItem.Agenda {
  readonly day: DayLine.Day;
  readonly stand: AgendaItem.Stand | undefined;
  /** The line about the day's courses (`AgendaItem.lastCourses`). */
  readonly lastCourses: string | undefined;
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
): Agenda => {
  const shown = Timetable.shown(held.plan, now);
  const list = AgendaItem.agenda(shown, held.names, now, homework);

  return {
    ...list,
    day: DayLine.day(held.plan, shown, held.names, now, homework),
    stand:
      list.card === undefined
        ? undefined
        : AgendaItem.staleStand(held.observedAt, now, disconnected),
    lastCourses: AgendaItem.lastCoursesOf(shown, held.carried),
  };
};

// The week's lessons decide its free periods, so the read starts on its Monday.
const timetable = Atom.family((accountId: string) =>
  Atom.make((get) =>
    Option.map(get(DeviceStatus.today(accountId)), (today) => {
      const monday = CivilTime.addDays(today, 1 - CivilTime.dayOfWeek(today));

      return get(TimetableState.reading({ accountId, from: CivilTime.format(monday) }));
    }),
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
    const current = get(HomeworkState.screen(accountId));
    const lessons = get(timetable(accountId));

    if (Option.isNone(name) || Option.isNone(current) || Option.isNone(lessons)) {
      return Option.none();
    }

    if (AsyncResult.isInitial(lessons.value)) return Option.none();

    const { today, readable, reading } = current.value;

    return Option.some({
      ...current.value,
      name: name.value,
      ending: NotebookSchool.ending(get(DeviceStatus.endsOn(accountId)), today),
      panel: Option.map(reading, (value) => ({
        notebook: value.notebook,
        items: readable ? HomeworkItem.panel(value.homework, today) : undefined,
      })),
    });
  }),
);
