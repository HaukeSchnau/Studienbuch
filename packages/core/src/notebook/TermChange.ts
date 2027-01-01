/**
 * What the app asks a student at the change of Halbjahr. Their courses go on without an answer
 * (`Enrollment.carried`), so it asks only whether that is right, names a course that is missing, or
 * where too much changed lets them choose again.
 */
import type { Tx } from "@stu/sync";
import * as Arr from "effect/Array";
import * as Data from "effect/Data";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import { CivilTime } from "../civil-time/CivilTime.ts";
import type { Course } from "../school/Course.ts";
import { CourseOffering } from "../school/CourseOffering.ts";
import { Subject } from "../school/Subject.ts";
import { Term } from "../school/Term.ts";
import { Timetable } from "../timetable/Timetable.ts";
import { Enrollment } from "./Enrollment.ts";

export * as TermChange from "./TermChange.ts";

/** What a device holds of the notebook's courses and the school's plan. */
export interface Held {
  readonly enrollments: ReadonlyArray<Enrollment.Row>;
  readonly terms: ReadonlyArray<Tx.Entry<Term.Row>>;
  /** Of the last chosen term and the one after it. */
  readonly offerings: ReadonlyArray<CourseOffering.Row>;
  readonly courses: ReadonlyMap<string, Pick<Course.Row, "subjectId">>;
  readonly subjects: ReadonlyMap<string, Pick<Subject.Row, "name" | "shortName">>;
  /** The lessons of the last courses. */
  readonly plan: {
    readonly lessons: ReadonlyArray<Pick<Timetable.Timed, "courseId" | "date" | "status">>;
  } & Pick<Timetable.Plan<Timetable.Timed>, "closures" | "coveredUntil">;
}

/** A course that doesn't go on in the new Halbjahr, and the new courses that may stand for it. */
export interface Missing {
  readonly courseId: Course.Id;
  /** Courses of its subject that the student may choose and only the new Halbjahr offers. */
  readonly instead: ReadonlyArray<Course.Id>;
}

interface Asked {
  readonly termId: Term.Id;
  /** The courses that go on, without a missing one, as `enrollment.set` takes them. */
  readonly row: Enrollment.Row;
}

export type Change = Data.TaggedEnum<{
  /**
   * There is nothing to ask, or the lessons on the device can't say what. `tooShort` is the Halbjahr
   * while the plan doesn't reach far enough into it to tell: a course may be missing there.
   */
  None: { readonly tooShort: CivilTime.DateRange | undefined };
  /** Every course goes on, and the student hasn't said yes yet. */
  Same: Asked;
  /** Some don't: one or two, or any number of confirmed ones the student can choose another for. */
  Named: Asked & { readonly missing: Arr.NonEmptyReadonlyArray<Missing> };
  /** More don't, none goes on, or a compulsory group is new: the course step asks from the first day. */
  Choose: Asked;
}>;

export const Change = Data.taggedEnum<Change>();

const nothing = Change.None({ tooShort: undefined });

/** School days that hold a lesson of every course: an A and a B week. */
const twoWeeks = 10;

const threeWeeks = 15;

/**
 * School days that hold a lesson of every course even if one of them, such as a whole-school day, took
 * one: without it, a course of every other week meets again after nineteen. A Praktikum of three weeks
 * leaves no more between two lessons of a weekly one.
 */
const fourWeeks = 20;

/** Up to this many missing courses are named one by one. */
const named = 2;

const byStart = Order.mapInput(CivilTime.order, (term: Tx.Entry<Term.Row>) => term.row.dates.start);

const isBefore = (one: CivilTime.PlainDate, other: CivilTime.PlainDate) =>
  CivilTime.order(one, other) < 0;

/** Whether the plan reaches `count` school days from `start` on, within the Halbjahr. */
const reaches = (
  { closures, coveredUntil }: Held["plan"],
  start: CivilTime.PlainDate,
  { end }: CivilTime.DateRange,
  count: number,
): boolean => {
  const until = Timetable.schoolDays({ closures }, { start, end }, count)[count - 1];

  return until !== undefined && coveredUntil !== undefined && !isBefore(coveredUntil, until);
};

/**
 * What the lessons say of one course: it goes on, it doesn't, the plan is too short to hold its first
 * one, or they can't tell, as those that could have left the device.
 */
type Fate = "GoesOn" | "Gone" | "TooShort" | "Unknown";

interface Judged {
  readonly id: Course.Id;
  /** Whether the new Halbjahr offers it to the student. */
  readonly isOffered: boolean;
  /** What else it offers them in the subject: a course the last one didn't have, only others, or none. */
  readonly choice: "New" | "Parallel" | "None";
}

/**
 * Whether a course of the student goes on. It has ended when it stopped early in the Halbjahr and the
 * plan holds no lesson of it for weeks after. One that stops later, as before the Abitur, goes on. A
 * course that a new one replaced needs less proof: the student has another to choose.
 */
const fateOf = (
  { plan }: Held,
  dates: CivilTime.DateRange,
  course: Judged,
  hasAnswered: boolean,
  today: CivilTime.PlainDate,
): Fate => {
  const lessons = plan.lessons.flatMap((each) =>
    course.isOffered &&
    each.courseId === course.id &&
    each.status !== "Added" &&
    CivilTime.contains(dates, each.date)
      ? [each.date]
      : [],
  );

  const stopped = Arr.match(lessons, {
    onEmpty: () => undefined,
    onNonEmpty: (some) => Arr.max(some, CivilTime.order),
  });

  // Not by one before today: it stays on the device after the school changed its plan.
  if (stopped !== undefined && !isBefore(stopped, today)) return "GoesOn";

  // There is nothing to choose, and the student may keep it for its grades.
  if (hasAnswered && course.choice === "None") return "GoesOn";

  const isReplaced = course.choice === "New";
  const first = Timetable.schoolDays(plan, dates, isReplaced ? threeWeeks : twoWeeks);
  const early = first.at(-1) ?? dates.end;

  if (stopped !== undefined && isBefore(early, stopped)) return "GoesOn";

  // From then on one that stopped later has no lesson on the device either.
  const isForgotten = isBefore(CivilTime.addDays(early, Timetable.keptDays), today);

  if (isForgotten && (hasAnswered || (course.isOffered && !isReplaced))) return "Unknown";

  const since = stopped === undefined ? dates.start : CivilTime.addDays(stopped, 1);

  if (reaches(plan, since, dates, isReplaced ? twoWeeks : fourWeeks)) return "Gone";

  // One that had a lesson has stopped, or the device was offline for weeks.
  return stopped === undefined ? "TooShort" : "Unknown";
};

/** The letters of a course's subject, by which two courses are of one. Project days have none. */
const lettersOf = ({ courses, subjects }: Held, courseId: string) =>
  Option.map(
    Option.fromNullishOr(subjects.get(courses.get(courseId)?.subjectId ?? "")),
    Subject.letters,
  );

/**
 * Whether the new Halbjahr has a compulsory group that `row` doesn't answer and the student hasn't met: none
 * of its courses is of a subject they had. One they had says itself whether it goes on ({@link fateOf}).
 */
const asksAnew = (held: Held, row: Enrollment.Row, last: ReadonlyArray<Course.Id>): boolean => {
  const open = Enrollment.unanswered(held.offerings, row, new Set(row.courseIds));
  const had = new Set(last.flatMap((id) => Option.toArray(lettersOf(held, id))));

  return Enrollment.groups(held.offerings, row).some(
    ({ key, courseIds }) =>
      open.includes(key) &&
      !courseIds.some((id) => Option.exists(lettersOf(held, id), (letters) => had.has(letters))),
  );
};

/**
 * Of the `judged` courses, those that don't go on in the term of `row`, whose courses it holds, and
 * whether the plan can tell of all the others, or is too short to for one. `last` are the courses of
 * the Halbjahr before.
 */
const missingIn = (
  held: Held,
  dates: CivilTime.DateRange,
  { judged, last }: Record<"judged" | "last", ReadonlyArray<Course.Id>>,
  row: Enrollment.Row,
  hasAnswered: boolean,
  today: CivilTime.PlainDate,
) => {
  const { offerings } = held;

  const isNew = (offering: CourseOffering.Row) =>
    offering.termId === row.termId &&
    !offerings.some((each) => each.termId !== row.termId && each.courseId === offering.courseId);

  const fates = judged.flatMap((courseId) => {
    const letters = lettersOf(held, courseId);

    // A class's project days have no subject. They were for one Halbjahr, so nobody misses them.
    if (Option.isNone(letters)) return [];

    const isOfSubject = (id: Course.Id) => Option.contains(lettersOf(held, id), letters.value);

    // The student has taken another course of it instead.
    if (row.courseIds.some((id) => id !== courseId && !last.includes(id) && isOfSubject(id))) {
      return [];
    }

    const others = offerings.filter(
      (each) =>
        CourseOffering.isFor(each, row) &&
        isOfSubject(each.courseId) &&
        !row.courseIds.includes(each.courseId) &&
        each.courseId !== courseId,
    );

    const instead = others.flatMap((each) => (isNew(each) ? [each.courseId] : []));

    const course = {
      id: courseId,
      isOffered: row.courseIds.includes(courseId),
      choice: instead.length > 0 ? "New" : others.length > 0 ? "Parallel" : "None",
    } as const;

    return [{ courseId, instead, fate: fateOf(held, dates, course, hasAnswered, today) }];
  });

  return {
    missing: fates.flatMap(({ courseId, instead, fate }) =>
      fate === "Gone" ? [{ courseId, instead }] : [],
    ),
    isSure: !fates.some(({ fate }) => fate === "TooShort" || fate === "Unknown"),
    isTooShort: fates.some(({ fate }) => fate === "TooShort"),
  };
};

const without = (row: Enrollment.Row, missing: ReadonlyArray<Missing>): Enrollment.Row => ({
  ...row,
  courseIds: row.courseIds.filter((id) => !missing.some(({ courseId }) => courseId === id)),
});

/** What to ask on `today` about the Halbjahr that runs or comes next. */
export const on = (held: Held, today: CivilTime.PlainDate): Change => {
  const { enrollments, terms, offerings } = held;

  const next = Arr.findFirst(Arr.sort(terms, byStart), (term) =>
    isBefore(term.row.dates.end, today)
      ? Option.none()
      : Option.map(Enrollment.before(enrollments, terms, term), (last) => ({ term, last })),
  );

  if (Option.isNone(next)) return nothing;

  const { term, last } = next.value;
  const { dates } = term.row;
  const termId = Term.Id.make(term.id);

  // The school's plan isn't there yet: an answer now would keep no course.
  if (!offerings.some((each) => CourseOffering.isFor(each, { ...last, termId }))) {
    return nothing;
  }

  const answer = Arr.findFirst(enrollments, (each) => each.termId === termId);

  const row = Option.orElse(answer, () =>
    Arr.findFirst(
      Enrollment.carried(enrollments, terms, offerings),
      (each) => each.termId === termId,
    ),
  );

  if (Option.isNone(row)) {
    return Change.Choose({ termId, row: { ...last, termId, courseIds: [] } });
  }

  const judged = Option.match(answer, {
    onNone: () => last.courseIds,
    onSome: ({ courseIds }) => courseIds,
  });

  const { missing, isSure, isTooShort } = missingIn(
    held,
    dates,
    { judged, last: last.courseIds },
    row.value,
    Option.isSome(answer),
    today,
  );

  const isAskedAnew = Option.isNone(answer) && asksAnew(held, row.value, last.courseIds);
  const none = isTooShort || isAskedAnew ? Change.None({ tooShort: dates }) : nothing;

  // Before that, a plan the school only began to copy would look complete.
  if (!reaches(held.plan, dates.start, dates, twoWeeks)) return none;

  const goOn = without(row.value, missing);

  // A school may use one id for the project days of both Halbjahre.
  const isTaught = (id: Course.Id) => Option.isSome(lettersOf(held, id));
  const goesOn = goOn.courseIds.some((id) => last.courseIds.includes(id) && isTaught(id));

  // Only the course step offers it. An answer on the slip, or none at all, would pass it by.
  if (isAskedAnew) return Change.Choose({ termId, row: goOn });

  return Arr.match(missing, {
    onEmpty: () => (Option.isSome(answer) || !isSure ? none : Change.Same({ termId, row: goOn })),
    onNonEmpty: (some) =>
      Option.isNone(answer) && (some.length > named || !goesOn)
        ? Change.Choose({ termId, row: goOn })
        : Change.Named({ termId, row: goOn, missing: some }),
  });
};

/**
 * The first day the app may keep the courses by itself, which the slip announces: after two school weeks
 * of the Halbjahr, and as many since `shownOn`, when the student first saw it on this device.
 */
export const savesOn = (
  plan: Pick<Held["plan"], "closures">,
  dates: CivilTime.DateRange,
  shownOn: CivilTime.PlainDate,
): Option.Option<CivilTime.PlainDate> => {
  const start = Order.max(CivilTime.order)(dates.start, CivilTime.addDays(shownOn, 1));
  const until = Timetable.schoolDays(plan, { start, end: dates.end }, twoWeeks)[twoWeeks - 1];

  return Option.map(Option.fromNullishOr(until), (day) => CivilTime.addDays(day, 1));
};
