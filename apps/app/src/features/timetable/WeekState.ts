import { CivilTime, Timetable } from "@stu/core";
import { AgendaItem } from "@stu/domain-ui/timetable/AgendaItem";
import { WeekItem } from "@stu/domain-ui/timetable/WeekItem";
import * as Data from "effect/Data";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { HomeworkState } from "../homework/HomeworkState.ts";
import { OnboardingState } from "../onboarding/OnboardingState.ts";
import { TimetableState } from "../school-timetable/TimetableState.ts";
import { CourseNotes } from "../term-change/CourseNotes.ts";

// What Meine Woche shows, put together from the account's atoms, so its screen only draws.

export * as WeekState from "./WeekState.ts";

/** The grid of a school that has a timetable, and the day list that replaces it at large text. */
export interface Grid {
  readonly week: WeekItem.Week;
  /** Each column of `week` as the day list shows it. */
  readonly days: ReadonlyArray<WeekItem.DayList>;
  /** The Stand in the card's foot, once it is old. */
  readonly stand: AgendaItem.Stand | undefined;
  /**
   * The line about the week's courses, and about each column's for the day list
   * (`WeekItem.lastCourses`). `undefined` while no week of the timetable has one.
   */
  readonly lastCourses:
    | {
        readonly week: AgendaItem.CourseLine | undefined;
        readonly days: ReadonlyArray<AgendaItem.CourseLine | undefined>;
      }
    | undefined;
}

/** What the card under the header shows. */
export type Card = Data.TaggedEnum<{
  /** The device is still reading a week before the one it opens, or the school is still arriving. */
  Reading: {};
  /** A school without a timetable: all its rows are on the device, without a lesson or a Stand. */
  NoTimetable: {};
  Week: Grid;
}>;

export const Card = Data.taggedEnum<Card>();

export interface Shown {
  /** Its ISO week, such as `2026-W48`, for the route. */
  readonly id: string;
  /** "16. bis 20. November" */
  readonly heading: string;
  /** "16.–20. Nov." */
  readonly short: string;
  /** "KW 47, A-Woche" */
  readonly name: string;
  readonly offline: DeviceStatus.Status["offline"];
  readonly card: Card;
}

/** The Monday of the week opened by default: this one, or the next on Saturday and Sunday. */
const opening = Atom.family((accountId: string) =>
  Atom.make((get) =>
    Option.map(get(HomeworkState.screen(accountId)), ({ today }) => Timetable.schoolWeek(today)),
  ),
);

/** The timetable from the opening week on, which holds every later week too. */
const opened = Atom.family((accountId: string) =>
  Atom.make((get) =>
    Option.map(get(opening(accountId)), (monday) =>
      get(TimetableState.reading({ accountId, from: CivilTime.format(monday) })),
    ),
  ),
);

/**
 * The page of `requested`, an ISO week such as `2026-W48`: 0 for the week opened by default, and for
 * anything that is no week, 1 for the one after it, -1 for the one before.
 */
export const page = Atom.family(
  ({ accountId, requested }: { readonly accountId: string; readonly requested: string }) =>
    Atom.make((get) =>
      Option.map(get(opening(accountId)), (first) =>
        Option.match(CivilTime.mondayOf(requested), {
          onNone: () => 0,
          onSome: (monday) => CivilTime.daysUntil(first, monday) / 7,
        }),
      ),
    ),
);

const aYear = 366;

/** The times every week's grid spans, from the lessons of the opening week on. */
export const hours = Atom.family((accountId: string) =>
  Atom.make((get) =>
    get(opened(accountId)).pipe(
      Option.flatMap(AsyncResult.value),
      Option.flatten,
      Option.flatMap(({ plan }) => Timetable.hours(plan)),
    ),
  ),
);

/**
 * A week of the account's Meine Woche by its {@link page}. `None` until the device has read the
 * notebook and the timetable from the week it opens on, so the screen doesn't change as it appears.
 * The weeks before that one are read together, and while they are, their cards wait.
 */
export const week = Atom.family(
  ({ accountId, page }: { readonly accountId: string; readonly page: number }) =>
    Atom.make((get): Option.Option<Shown> => {
      const current = get(HomeworkState.screen(accountId));
      const now = get(DeviceStatus.now(accountId));
      const first = get(opening(accountId));
      const later = get(opened(accountId));

      if (
        Option.isNone(current) ||
        Option.isNone(now) ||
        Option.isNone(first) ||
        Option.isNone(later) ||
        AsyncResult.isInitial(later.value)
      ) {
        return Option.none();
      }

      const { today, offline, disconnected } = current.value;
      const student = get(OnboardingState.reading(accountId));

      // Empty while the notebook is locked, as on the Übersicht.
      const homework = Option.match(current.value.reading, {
        onNone: () => [],
        onSome: (value) => value.homework,
      });

      const monday = CivilTime.addDays(first.value, 7 * page);

      // One read holds all the weeks before. A school keeps four of them, and a device that was
      // offline for long may still hold more.
      const from = CivilTime.addDays(first.value, -aYear);

      const timetable =
        page < 0
          ? get(TimetableState.reading({ accountId, from: CivilTime.format(from) }))
          : later.value;

      const card = AsyncResult.isInitial(timetable)
        ? Card.Reading()
        : timetable.pipe(
            AsyncResult.value,
            Option.flatten,
            Option.match({
              onNone: () => Card.Reading(),
              onSome: (reading): Card => {
                // The device's lessons from the earlier Monday on tell whether there is a
                // timetable.
                if (reading.plan.coveredUntil === undefined && reading.plan.lessons.length === 0) {
                  return get(DeviceStatus.schoolArrived(accountId))
                    ? Card.NoTimetable()
                    : Card.Reading();
                }

                const { notes, lacking } = CourseNotes.of(reading, student, disconnected, today);
                const shown = Timetable.week({ ...reading.plan, lacking }, monday, today);

                return Card.Week({
                  week: WeekItem.week(shown, reading.names, now.value, homework),
                  days: shown.columns.map((_, index) =>
                    WeekItem.day(shown, index, reading.names, now.value, homework),
                  ),
                  stand: AgendaItem.staleStand(reading.observedAt, now.value, disconnected),
                  lastCourses:
                    notes.length === 0
                      ? undefined
                      : {
                          week: WeekItem.lastCourses(shown.columns, notes),
                          days: shown.columns.map((column) =>
                            WeekItem.lastCourses([column], notes),
                          ),
                        },
                });
              },
            }),
          );

      // Monday to Friday, and Saturday when a lesson falls on it.
      const days = card._tag === "Week" ? card.week.days.length : 5;

      // The school's rows are read whole, so the opening week's read has every label.
      const label = later.value.pipe(
        AsyncResult.value,
        Option.flatten,
        Option.flatMap((reading) =>
          Option.fromNullishOr(reading.weekLabels.get(CivilTime.isoWeek(monday))),
        ),
      );

      return Option.some({
        id: CivilTime.isoWeek(monday),
        heading: WeekItem.heading(monday, days),
        short: WeekItem.short(monday, days),
        name: WeekItem.name(monday, Option.getOrUndefined(label)),
        offline,
        card,
      });
    }),
);

// The pager draws the neighbours of the week that rested last while another one comes in, which can
// be two weeks from the shown one.
const reach = [-2, -1, 0, 1, 2];

/**
 * The shown week and those the pager draws around it, by page, and the opening week. They are read
 * before a swipe, and the opening week stays read while the student browses, so stepping to another
 * week never drops the header, and the focus on its arrows.
 */
export const around = Atom.family(
  ({ accountId, page }: { readonly accountId: string; readonly page: number }) =>
    Atom.make(
      (get): ReadonlyMap<number, Shown> =>
        new Map(
          [0, ...reach.map((step) => page + step)].flatMap((each) =>
            Option.toArray(
              Option.map(get(week({ accountId, page: each })), (shown) => [each, shown] as const),
            ),
          ),
        ),
    ),
);
