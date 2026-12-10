/**
 * What students see, as the harness and later the nightly self-check measure it: each student's
 * Kurswahl, taken from the lessons the import showed when the term began and then held, and the
 * courses nobody chose. A course the import splits or renames after the Kurswahl then shows as
 * missing lessons, not as a new choice. Only entries and our lessons go in, never a corpus.
 */
import { CivilTime, Course, type CourseOffering, Enrollment } from "@stu/core";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { SchoolProfile } from "../profiles/SchoolProfile.ts";
import type { SchoolImport } from "../SchoolImport.ts";
import { Metrics } from "./Metrics.ts";
import { Truth } from "./Truth.ts";

export * as Students from "./Students.ts";

const regular = <A extends { readonly status: string }>(rows: ReadonlyArray<A>) =>
  rows.filter(({ status }) => status !== "Added");

const decodeDate = Schema.decodeOption(CivilTime.PlainDate);

/** A teaching group in a term: its subjects, classes and the teachers the plan gives it. */
const groupOf = (entry: Metrics.TruthEntry, term: string | undefined) =>
  [
    term,
    entry.subjects.join("+"),
    entry.classes.join("+"),
    [...entry.plannedTeachers].toSorted((a, b) => a - b).join("+"),
  ].join("\n");

/** The weekly slot an entry meets in: its weekday, start and end. */
const slotOf = (entry: Metrics.TruthEntry) =>
  Option.map(
    decodeDate(entry.date),
    (date) => `${CivilTime.dayOfWeek(date)} ${entry.start} ${entry.end}`,
  );

/** A lesson of the plan that takes place: neither cancelled nor added. */
const planned = (entry: Metrics.TruthEntry) =>
  entry.status === "Regular" || entry.status === "Changed";

const overlap = (a: Metrics.TruthEntry, b: Metrics.TruthEntry) =>
  a.date === b.date && a.start < b.end && b.start < a.end;

/**
 * The views without the entries WebUntis shows beyond their group, such as a lesson without a
 * student group, which every student of its classes sees: an entry at the same time as a lesson
 * that takes place, of a group that met in other weekly slots while the student's view was shown,
 * none of which the student sees (m2-import-corpus.md, section 6).
 */
export const attended = (
  views: ReadonlyArray<Truth.View>,
  termOf: (date: string) => string | undefined,
): ReadonlyArray<Truth.View> => {
  const judged = (entry: Metrics.TruthEntry) =>
    entry.status !== "Added" && entry.subjects.length > 0;

  // Each group's slots, with the dates any student saw them on.
  const slots = new Map<string, Map<string, Set<string>>>();

  for (const entry of views.flatMap((view) => view.entries).filter(judged)) {
    const group = groupOf(entry, termOf(entry.date));

    for (const slot of Option.toArray(slotOf(entry))) {
      const ofGroup = slots.get(group) ?? new Map<string, Set<string>>();

      ofGroup.set(slot, (ofGroup.get(slot) ?? new Set<string>()).add(entry.date));
      slots.set(group, ofGroup);
    }
  }

  return views.map((view) => {
    const seen = new Map<string, Set<string>>();

    for (const entry of view.entries.filter(judged)) {
      const group = groupOf(entry, termOf(entry.date));

      for (const slot of Option.toArray(slotOf(entry))) {
        seen.set(group, (seen.get(group) ?? new Set<string>()).add(slot));
      }
    }

    const shown = (date: string) =>
      !view.hidden.has(date) &&
      Option.exists(decodeDate(date), (each) => view.weeks.has(CivilTime.isoWeek(each)));

    const beyond = (entry: Metrics.TruthEntry) => {
      const group = groupOf(entry, termOf(entry.date));
      const ofGroup = slots.get(group) ?? new Map<string, Set<string>>();

      const elsewhere = (slot: string) => (each: string) =>
        each !== slot && (ofGroup.get(each)?.size ?? 0) >= 2;

      return Option.match(slotOf(entry), {
        onNone: () => false,
        onSome: (slot) =>
          judged(entry) &&
          view.entries.some(
            (other) => other !== entry && planned(other) && overlap(entry, other),
          ) &&
          [...ofGroup].some(([each, dates]) => elsewhere(slot)(each) && [...dates].some(shown)) &&
          ![...(seen.get(group) ?? [])].some(elsewhere(slot)),
      });
    };

    return { ...view, entries: view.entries.filter((entry) => !beyond(entry)) };
  });
};

/** What a store offers: the terms, classes and offerings a Kurswahl is made from. */
export type Offered = Pick<SchoolImport.ImportResult, "terms" | "classes" | "offerings">;

/** The term of `date` in what a store offers. */
const termOn = (offered: Offered, date: string) =>
  offered.terms.find(({ start, end }) => start <= date && date <= end);

/** Who a student of the class `name` chooses as in `term`, or none for a class of no grade. */
const chooserOf = (
  offered: Offered,
  classify: SchoolProfile.SchoolProfile["classify"],
  term: Offered["terms"][number],
  name: string,
): Option.Option<CourseOffering.Chooser> => {
  const classification = classify(name);

  if (classification._tag === "Collection") return Option.none();

  const classId = offered.classes.find(
    (each) => each.schoolYearId === term.schoolYearId && each.name === name,
  )?.id;

  return Option.some({ termId: term.id, gradeLevel: classification.gradeLevel, classId });
};

/**
 * The courses a student takes on `date` without choosing them, by being in their classes: those
 * `Enrollment.courses` gives every student the term's offerings are for, such as a project week.
 */
export const joined = (
  offered: Offered,
  classify: SchoolProfile.SchoolProfile["classify"],
  student: Pick<Truth.View, "classes">,
  date: string,
): ReadonlySet<string> => {
  const term = termOn(offered, date);

  if (term === undefined) return new Set();

  return new Set(
    Truth.classesOn(student, date).flatMap((name) =>
      Option.match(chooserOf(offered, classify, term, name), {
        onNone: () => [],
        onSome: (chooser) => Enrollment.courses(offered.offerings, chooser, new Set()),
      }),
    ),
  );
};

/**
 * The class a student names in the app to choose `wanted` in the term of `day`: of their classes in
 * its school year, the one whose offerings take most of `wanted`, on a tie the one dated to `day`.
 * The directory dates some classes months after the timetable shows them (corpus v1).
 */
export const chooser = (
  offered: Offered,
  classify: SchoolProfile.SchoolProfile["classify"],
  student: Pick<Truth.View, "classes">,
  day: string,
  wanted: ReadonlySet<Course.Id>,
): Option.Option<CourseOffering.Chooser> => {
  const term = termOn(offered, day);

  if (term === undefined) return Option.none();

  const ofYear = offered.terms.filter(({ schoolYearId }) => schoolYearId === term.schoolYearId);

  const [start = term.start, end = term.end] = [
    ofYear.map((each) => each.start).toSorted()[0],
    ofYear.map((each) => each.end).toSorted((a, b) => (a < b ? 1 : -1))[0],
  ];

  const dated = new Set(Truth.classesOn(student, day));

  const names = new Set(
    student.classes.flatMap((each) => (each.start <= end && start <= each.end ? [each.name] : [])),
  );

  const candidates = [...names].toSorted().flatMap((name) =>
    Option.toArray(chooserOf(offered, classify, term, name)).map((each) => ({
      chooser: each,
      takes: Enrollment.courses(offered.offerings, each, wanted).filter((id) => wanted.has(id))
        .length,
      dated: dated.has(name),
    })),
  );

  const best = candidates.toSorted(
    (a, b) => b.takes - a.takes || Number(b.dated) - Number(a.dated),
  )[0];

  return Option.fromUndefinedOr(best?.chooser);
};

/**
 * Of the courses a student wants in the term of `day`, those the app's course step keeps, with the
 * term's required ones: `Enrollment.courses` for the class they name ({@link chooser}). Without a
 * class in the directory that year, which one they'd name is unknown, so they keep every course.
 */
export const accepts =
  (
    offered: Offered,
    classify: SchoolProfile.SchoolProfile["classify"],
    student: Pick<Truth.View, "classes">,
    day: string,
  ) =>
  (wanted: ReadonlySet<string>): ReadonlySet<string> => {
    const ids = new Set([...wanted].map((id) => Course.Id.make(id)));

    return new Set(
      Option.match(chooser(offered, classify, student, day, ids), {
        onNone: () => [...ids],
        onSome: (each) => Enrollment.courses(offered.offerings, each, ids),
      }),
    );
  };

/** The courses the term of `date` requires of whoever its offerings are for, such as events. */
export const required = (offered: Offered, date: string): ReadonlySet<string> => {
  const term = termOn(offered, date);

  return new Set(
    offered.offerings.flatMap(({ courseId, termId, groupKey }) =>
      termId === term?.id && groupKey === undefined ? [courseId] : [],
    ),
  );
};

/** The courses a student chooses: those whose lessons in `index` cover their entries, added ones aside. */
export const kurswahl = (
  entries: ReadonlyArray<Metrics.TruthEntry>,
  index: ReadonlyMap<string, ReadonlyArray<Metrics.Lesson>>,
): ReadonlySet<string> => Metrics.enrollment(regular(entries), index);

/** A student's lessons: those of the courses their Kurswahl names. */
export const lessonsOf = (lessons: ReadonlyArray<Metrics.Lesson>, chosen: ReadonlySet<string>) =>
  lessons.filter(({ courseId }) => chosen.has(courseId));

/** Whether the lesson claims one of the entry's WebUntis ids, on its date, at its start and end. */
const matches = (lesson: Metrics.Lesson, entry: Metrics.TruthEntry) =>
  lesson.date === entry.date &&
  lesson.start === entry.start &&
  lesson.end === entry.end &&
  lesson.entries.some(
    (claim) => claim.date === entry.date && claim.ids.some((id) => entry.ids.includes(id)),
  );

/**
 * Whether the Kurswahl's lessons are exactly the student's entries, added ones aside: each entry
 * matched by one lesson and each lesson by some entry, so choosing courses gives them their week.
 */
export const isExact = (
  entries: ReadonlyArray<Metrics.TruthEntry>,
  lessons: ReadonlyArray<Metrics.Lesson>,
  chosen: ReadonlySet<string>,
) => {
  const expected = regular(entries);
  const mine = regular(lessonsOf(lessons, chosen));

  return (
    expected.every((entry) => mine.filter((lesson) => matches(lesson, entry)).length === 1) &&
    mine.every((lesson) => expected.some((entry) => matches(lesson, entry)))
  );
};

/** A student's timetable as WebUntis shows it: their entries, and the days it hid from the account. */
export interface View {
  readonly entries: ReadonlyArray<Metrics.TruthEntry>;
  readonly hidden: ReadonlySet<string>;
}

/** Of `lessons`, those of the courses a student takes on each lesson's date. */
const takenOf = (
  lessons: ReadonlyArray<Metrics.Lesson>,
  coursesOn: (date: string) => ReadonlySet<string>,
) => lessons.filter(({ courseId, date }) => coursesOn(date).has(courseId));

/**
 * A student's Kurswahl: the courses of their entries of the opening days that `accepts` keeps, but
 * those a class requires. With it, whether its lessons on the opening days, with those of the
 * courses their classes join them to on each day, are exactly those entries.
 */
export const choose = (
  student: View,
  opening: (date: string) => boolean,
  store: {
    readonly lessons: ReadonlyArray<Metrics.Lesson>;
    readonly index: ReadonlyMap<string, ReadonlyArray<Metrics.Lesson>>;
  },
  classes: {
    readonly required: ReadonlySet<string>;
    /** Of the courses a student wants, those the app lets them choose, such as {@link accepts}. */
    readonly accepts: (wanted: ReadonlySet<string>) => ReadonlySet<string>;
    readonly joinedOn: (date: string) => ReadonlySet<string>;
  },
) => {
  const entries = student.entries.filter((entry) => opening(entry.date));

  const courses = new Set(
    [...classes.accepts(kurswahl(entries, store.index))].filter((id) => !classes.required.has(id)),
  );

  const lessons = takenOf(
    store.lessons.filter((lesson) => opening(lesson.date) && !student.hidden.has(lesson.date)),
    (date) => new Set([...courses, ...classes.joinedOn(date)]),
  );

  return {
    courses,
    exact: isExact(entries, lessons, new Set(lessons.map(({ courseId }) => courseId))),
  };
};

/** A Kurswahl taken again within `term`, from `weeks`, which holds from `from` in `week` on. */
export interface Rechoice {
  readonly term: string | undefined;
  readonly from: string;
  readonly week: string;
  readonly weeks: ReadonlyArray<string>;
}

/**
 * The Kurswahl a student takes again within a term, as the app asks after a change of class: for
 * each class of theirs that starts after the term's opening weeks, the term's first two full weeks
 * from its start on (`fullWeeks`), where the capture has them.
 */
export const rechoices = (
  student: Pick<Truth.View, "classes">,
  calendar: {
    readonly termOf: (day: string) => string | undefined;
    readonly opening: (term: string | undefined) => ReadonlySet<string>;
    readonly fullWeeks: (term: string | undefined, from: string) => ReadonlyArray<string>;
  },
): ReadonlyArray<Rechoice> =>
  [...new Set(student.classes.map(({ start }) => start))].toSorted().flatMap((from) => {
    const term = calendar.termOf(from);
    const lastOpening = [...calendar.opening(term)].toSorted().at(-1);
    const weeks = calendar.fullWeeks(term, from).slice(0, 2);
    // A class can start on a day the capture lacks, such as a Saturday.
    const week = Option.match(decodeDate(from), { onNone: () => "", onSome: CivilTime.isoWeek });

    return lastOpening !== undefined && lastOpening < week && weeks.length === 2
      ? [{ term, from, week, weeks }]
      : [];
  });

/**
 * A student's week: their entries of it against the lessons of the courses they take on each
 * day, hidden days aside.
 */
export const week = (
  student: View,
  inWeek: (date: string) => boolean,
  lessons: ReadonlyArray<Metrics.Lesson>,
  coursesOn: (date: string) => ReadonlySet<string>,
) =>
  Metrics.scoreView(
    student.entries.filter((entry) => inWeek(entry.date)),
    takenOf(
      lessons.filter((lesson) => inWeek(lesson.date) && !student.hidden.has(lesson.date)),
      coursesOn,
    ),
  );

/**
 * The courses with lessons in some term of which no student takes one on its date, so no student
 * sees them. A course taken in one term is no excuse in another.
 */
export const ghosts = (
  terms: ReadonlyArray<{
    readonly lessons: ReadonlyArray<Metrics.Lesson>;
    /** The courses some student takes on the date. */
    readonly takenOn: (date: string) => ReadonlySet<string>;
  }>,
) =>
  new Set(
    terms.flatMap(({ lessons, takenOn }) => {
      const taken = new Set(takenOf(lessons, takenOn).map(({ courseId }) => courseId));

      return lessons.flatMap(({ courseId }) => (taken.has(courseId) ? [] : [courseId]));
    }),
  ).size;
