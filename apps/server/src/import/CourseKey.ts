/**
 * Which course an entry of a class view is a lesson of: its subject and the classes it lists with
 * the view's own, so a Kopplung is one course in every view. `CourseFiling` decides when the groups
 * of one subject and classes under different teachers are a course each.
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
 * the view's own class although the view doesn't list it.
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
  };
};

/** One parallel group of a family, by the teachers the plan gives it. */
export const group = (familyKey: string, teachers: Iterable<string>) =>
  `${familyKey}/${sorted(teachers).join("+")}`;

/** The teachers in the name of a family's {@link group}. */
export const teachersOf = (familyKey: string, ofGroup: string): ReadonlyArray<string> => {
  const names = ofGroup.slice(familyKey.length + 1);

  return names === "" ? [] : names.split("+");
};

/** An entry as its teachers' group meets in it. */
export interface Meeting {
  readonly family: string;
  readonly date: string;
  /** Milliseconds since midnight. */
  readonly start: number;
  /** The planned teachers' short names. */
  readonly teachers: ReadonlyArray<string>;
  readonly status: Lesson.Status;
}

/** The key of a group's course for one day only. */
export const onceKey = (ofGroup: string, date: string) => `${ofGroup}@${date}`;

/**
 * The groups that meet once in the window, beside a cancelled lesson of a group planned elsewhere
 * too: each is a course of its own for that day, by {@link onceKey}. In corpus v1 such pairs never
 * shared students. Substitutes', added and teacherless rows make none.
 */
export const once = (meetings: Iterable<Meeting>): ReadonlySet<string> => {
  const slots = new Map<
    string,
    { date: string; regular: Map<string, string>; cancelled: Map<string, string> }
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

  return new Set(
    [...slots.values()].flatMap(({ date, regular, cancelled }) =>
      [...regular].flatMap(([teachers, ofGroup]) =>
        !recurring(ofGroup) &&
        !cancelled.has(teachers) &&
        [...cancelled].some(([other, theirs]) => other !== teachers && recurring(theirs))
          ? [onceKey(ofGroup, date)]
          : [],
      ),
    ),
  );
};

/** A lesson of a course with a subject, as an outing looks for its own course among them. */
export interface Taught<Key extends string> {
  readonly key: Key;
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
export const outingCourse = <Key extends string>(
  outing: Omit<Taught<Key>, "key">,
  taught: Iterable<Taught<Key>>,
): Option.Option<Key> => {
  const days = new Map<Key, Set<string>>();

  for (const lesson of taught) {
    if (
      outing.teachers.every((teacher) => lesson.teachers.includes(teacher)) &&
      outing.taughtTo.every((name) => lesson.taughtTo.includes(name))
    ) {
      days.set(lesson.key, (days.get(lesson.key) ?? new Set()).add(lesson.date));
    }
  }

  const only = (keys: ReadonlyArray<Key>) =>
    keys.length === 1 ? Option.fromUndefinedOr(keys[0]) : Option.none();

  const keys = [...days.keys()];

  return keys.length === 1
    ? only(keys)
    : only(keys.filter((key) => days.get(key)?.has(outing.date) === true));
};
