/**
 * Which course an entry of a class view is a lesson of: its subject and the classes it lists with
 * the view's own, so a Kopplung is one course in every view. Groups of one subject and classes that
 * meet at once under different teachers are parallel groups, a course each.
 */
import type { TimetableEntry } from "@schnau/webuntis-api/schemas";
import type { Lesson } from "@stu/core";
import * as Option from "effect/Option";
import { WebUntisEntry } from "./WebUntisEntry.ts";

export * as CourseKey from "./CourseKey.ts";

const sorted = (names: Iterable<string>) => [...new Set(names)].toSorted();

/** A subject and the classes taught it together, such as `INF/11.1+11.2+11.3`. */
export const family = (subject: string, classes: Iterable<string>) =>
  `${subject}/${sorted(classes).join("+")}`;

/**
 * The family of an entry in the view of `viewClass`, and the classes it is taught to, which include
 * the view's own class although the view doesn't list it. An entry without a subject, such as a
 * day of events for the whole school, is one lesson of its classes too, but has no parallel
 * groups.
 */
export const familyOf = (
  subject: Option.Option<string>,
  entry: TimetableEntry,
  viewClass: string,
) => {
  const taughtTo = [...WebUntisEntry.names(entry, "CLASS").planned, viewClass];

  return {
    family: family(
      Option.getOrElse(subject, () => "?"),
      taughtTo,
    ),
    taughtTo,
    grouped: Option.isSome(subject),
  };
};

/** One parallel group of a family, by the teachers the plan gives it. */
export const group = (familyKey: string, teachers: Iterable<string>) =>
  `${familyKey}/${sorted(teachers).join("+")}`;

/** An entry as parallel groups show in it. */
export interface Meeting {
  readonly family: string;
  readonly date: string;
  /** Milliseconds since midnight. */
  readonly start: number;
  /** The planned teachers' short names. */
  readonly teachers: ReadonlyArray<string>;
  readonly status: Lesson.Status;
}

/** Which groups of the families `meetings` show are courses of their own, for {@link resolver}. */
export interface Grouping {
  /** Families two of whose groups meet at once as planned, each group a course. */
  readonly parallels: ReadonlySet<string>;
  /** Groups that meet once, in a cancelled lesson's slot, each a course for that day only. */
  readonly once: ReadonlySet<string>;
}

/** The key of a group's course for one day only. */
const onceKey = (ofGroup: string, date: string) => `${ofGroup}@${date}`;

/**
 * Two rows of a family at the same start on the same day, under different teachers, are parallel
 * groups when both take place as planned. A group planned only once in the window, beside a
 * cancelled lesson of a group planned elsewhere too, is a course of its own for that day: in corpus
 * v1 such pairs never shared students. Substitutes', added and teacherless rows make neither.
 */
export const grouping = (meetings: Iterable<Meeting>): Grouping => {
  const slots = new Map<
    string,
    {
      family: string;
      date: string;
      regular: Map<string, string>;
      cancelled: Map<string, string>;
    }
  >();

  // How many slots each group is planned in, held or cancelled.
  const plannedIn = new Map<string, number>();

  for (const meeting of meetings) {
    const held = meeting.status === "Regular";

    if (!(held || meeting.status === "Cancelled") || meeting.teachers.length === 0) continue;

    const slot = `${meeting.family}\n${meeting.date}\n${meeting.start}`;
    const teachers = sorted(meeting.teachers).join("+");
    const ofGroup = group(meeting.family, meeting.teachers);

    const known = slots.get(slot) ?? {
      family: meeting.family,
      date: meeting.date,
      regular: new Map<string, string>(),
      cancelled: new Map<string, string>(),
    };

    if (!known.regular.has(teachers) && !known.cancelled.has(teachers)) {
      plannedIn.set(ofGroup, (plannedIn.get(ofGroup) ?? 0) + 1);
    }

    (held ? known.regular : known.cancelled).set(teachers, ofGroup);
    slots.set(slot, known);
  }

  const recurring = (ofGroup: string) => (plannedIn.get(ofGroup) ?? 0) > 1;

  return {
    parallels: new Set(
      [...slots.values()].flatMap((slot) => (slot.regular.size > 1 ? [slot.family] : [])),
    ),
    once: new Set(
      [...slots.values()].flatMap(({ date, regular, cancelled }) =>
        [...regular].flatMap(([teachers, ofGroup]) =>
          !recurring(ofGroup) &&
          !cancelled.has(teachers) &&
          [...cancelled].some(([other, theirs]) => other !== teachers && recurring(theirs))
            ? [onceKey(ofGroup, date)]
            : [],
        ),
      ),
    ),
  };
};

/**
 * The key of the course of a family's entry under its planned teachers, on `date` if it has one. A
 * group of a family in `parallels` is a course of its own, and one in `once` a course of that day,
 * and each stays one in a run whose reads show no such meeting, once `known` says a run made it.
 */
export const resolver =
  ({ parallels, once }: Grouping, known: (key: string) => boolean) =>
  (familyKey: string, teachers: Iterable<string>, date?: string) => {
    const ofGroup = group(familyKey, teachers);
    const ofDay = date === undefined ? undefined : onceKey(ofGroup, date);

    if (parallels.has(familyKey) || known(ofGroup)) return ofGroup;

    return ofDay !== undefined && (once.has(ofDay) || known(ofDay)) ? ofDay : familyKey;
  };

/** A lesson of a course with a subject, as an outing looks for its own course among them. */
export interface Taught {
  readonly key: string;
  readonly date: string;
  /** The planned teachers' short names. */
  readonly teachers: ReadonlyArray<string>;
  /** The classes it is taught to. */
  readonly taughtTo: ReadonlyArray<string>;
}

/**
 * The course of an outing among those `taught` shows: the one course its teachers teach to all of
 * its classes, or else the one of those that meets on its day. None when that leaves several, as
 * for a teacher with two courses in a grade who meets both that day.
 */
export const outingCourse = (
  outing: Omit<Taught, "key">,
  taught: Iterable<Taught>,
): Option.Option<string> => {
  const days = new Map<string, Set<string>>();

  for (const lesson of taught) {
    if (
      outing.teachers.every((teacher) => lesson.teachers.includes(teacher)) &&
      outing.taughtTo.every((name) => lesson.taughtTo.includes(name))
    ) {
      days.set(lesson.key, (days.get(lesson.key) ?? new Set()).add(lesson.date));
    }
  }

  const only = (keys: ReadonlyArray<string>) =>
    keys.length === 1 ? Option.fromUndefinedOr(keys[0]) : Option.none();

  const keys = [...days.keys()];

  return keys.length === 1
    ? only(keys)
    : only(keys.filter((key) => days.get(key)?.has(outing.date) === true));
};
