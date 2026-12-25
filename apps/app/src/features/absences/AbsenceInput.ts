import { Absence, CivilTime, DateText, Term, type Timetable } from "@stu/core";
import type { Offered, OfferedExam, Values } from "@stu/domain-ui/absence/AbsenceForm";
import { Pickable } from "@stu/domain-ui/calendar/Pickable";
import { ExamLine } from "@stu/domain-ui/exam/ExamLine";
import * as Arr from "effect/Array";
import * as Data from "effect/Data";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";

import type { AbsenceBook } from "./AbsenceBook.ts";

// The absence sheet's rules: which days it offers, which courses those days had, and when
// "Speichern" may run. The sheet decodes its values with these before it calls the mutator, so an
// invalid absence never reaches the outbox.

export * as AbsenceInput from "./AbsenceInput.ts";

/**
 * What the student touched in the sheet, kept across a restart until "Speichern" or "Abbrechen".
 * Fields they didn't touch follow the day and the timetable (`values`, `offered`).
 */
export const Draft = Schema.Struct({
  start: Schema.optionalKey(CivilTime.PlainDate),
  end: Schema.optionalKey(CivilTime.PlainDate),
  reason: Schema.optionalKey(Schema.String),
  /** The courses the student unpicked. Every course with lessons on the days starts picked. */
  skipped: Schema.optionalKey(Schema.Array(Schema.String)),
  /** The exams (`examKey`) the student didn't have to write. Every one starts as missed. */
  notWritten: Schema.optionalKey(Schema.Array(Schema.String)),
});

export type Draft = typeof Draft.Type;

const sameDraft = Schema.toEquivalence(Draft);

/**
 * Whether the draft `now` still holds just what a save submitted. Only then may the save drop it:
 * a change after the press would otherwise go without being saved.
 */
export const unchangedSince = (submitted: Draft, now: Draft): boolean => sameDraft(submitted, now);

/** Each term's add sheet keeps its own draft, as the list opens it on one term. */
export const draftKey = (termId: string) => `absence-new-${termId}`;

/** Today, or the Monday after it on a weekend, as legacy's sheet started. */
export const firstDay = (today: CivilTime.PlainDate) => {
  const weekday = CivilTime.dayOfWeek(today);

  return weekday <= 5 ? today : CivilTime.addDays(today, 8 - weekday);
};

const earlier = Order.min(CivilTime.order);

const later = Order.max(CivilTime.order);

/**
 * The days an absence may start on: those of the terms with a course choice whose lessons the
 * device knows, from its oldest lesson, as the server keeps them only a few weeks (D113), up to the
 * last day the school published (`coveredUntil`). None without a term or a lesson.
 */
export const startDays = (
  terms: ReadonlyArray<Pick<AbsenceBook.TermAbsences, "dates">>,
  plan: Pick<Timetable.Plan<Timetable.Timed>, "lessons" | "coveredUntil">,
): Option.Option<Pickable.Days> =>
  Option.map(
    Option.all({
      some: Arr.match(terms, { onEmpty: Option.none, onNonEmpty: Option.some }),
      oldest: Arr.match(plan.lessons, {
        onEmpty: Option.none,
        onNonEmpty: (lessons) =>
          Option.some(
            Arr.min(
              Arr.map(lessons, ({ date }) => date),
              CivilTime.order,
            ),
          ),
      }),
    }),
    ({ some, oldest }) => {
      const start = later(Arr.headNonEmpty(some).dates.start, oldest);
      const last = Arr.lastNonEmpty(some).dates.end;
      const end = plan.coveredUntil === undefined ? last : earlier(last, plan.coveredUntil);

      return { range: { start, end: CivilTime.order(end, start) < 0 ? start : end } };
    },
  );

/**
 * Whether the sheet can take a day of `term`, given the `startDays` of every term: its days among
 * them, or why it can't. The device no longer holds a lesson of it (`Forgotten`), the school hasn't
 * published its lessons yet (`Unpublished`), or the device holds no lesson at all (`NoLessons`).
 */
export type Reach = Data.TaggedEnum<{
  Open: { readonly days: Pickable.Days };
  Forgotten: {};
  Unpublished: {};
  NoLessons: {};
}>;

export const Reach = Data.taggedEnum<Reach>();

export const reach = (
  term: Pick<AbsenceBook.TermAbsences, "dates">,
  days: Option.Option<Pickable.Days>,
): Reach =>
  Option.match(days, {
    onNone: () => Reach.NoLessons(),
    onSome: ({ range }) =>
      CivilTime.order(term.dates.end, range.start) < 0
        ? Reach.Forgotten()
        : CivilTime.order(term.dates.start, range.end) > 0
          ? Reach.Unpublished()
          : Reach.Open({
              days: {
                range: {
                  start: later(term.dates.start, range.start),
                  end: earlier(term.dates.end, range.end),
                },
              },
            }),
  });

/** The days an absence from `start` may end on: up to the last of the term's `days`. */
export const endDays = (start: CivilTime.PlainDate, days: Pickable.Days): Pickable.Days => ({
  range: { start, end: later(days.range.end, start) },
});

const clamp = (day: CivilTime.PlainDate, { range }: Pickable.Days) =>
  CivilTime.order(day, range.start) < 0
    ? range.start
    : CivilTime.order(day, range.end) > 0
      ? range.end
      : day;

// A past term's last day can be a weekend without lessons, so it opens on the Friday before.
const opening = (today: CivilTime.PlainDate, days: Pickable.Days) => {
  const day = clamp(firstDay(today), days);
  const weekday = CivilTime.dayOfWeek(day);

  return weekday <= 5 ? day : clamp(CivilTime.addDays(day, 5 - weekday), days);
};

/**
 * The sheet's values for one term's `days`: the day the student picked, else today or the Monday
 * after (`firstDay`) within them, so a past term starts on its last weekday. A picked day stays even
 * once it is outside them, as a draft kept for weeks, and `decode` then refuses it. The last day
 * stays the first unless the student picked a later one.
 */
export const values = (touched: Draft, today: CivilTime.PlainDate, days: Pickable.Days): Values => {
  const start = touched.start ?? opening(today, days);
  const until = endDays(start, days);

  const end =
    touched.end !== undefined && Pickable.contains(until, touched.end) ? touched.end : start;

  return { start, end, reason: touched.reason ?? "" };
};

/** A course the sheet offers, with what an absence would keep of it. */
export interface Course extends Offered {
  readonly missed: Absence.Missed;
  readonly exams: ReadonlyArray<OfferedExam & { readonly missed: Absence.MissedExam }>;
}

/** An exam of a course on a day, as the draft names it. */
export const examKey = ({ courseId, date }: Pick<Absence.MissedExam, "courseId" | "date">) =>
  `${courseId} ${CivilTime.format(date)}`;

/**
 * The term's chosen courses with a lesson that takes place on the days, by name, with the lessons
 * no other absence holds yet. Each starts picked, except one the student unpicked and one whose
 * lessons other absences hold all (`recorded`).
 */
export const offered = (
  plan: Timetable.Plan<Timetable.Timed>,
  term: AbsenceBook.TermAbsences,
  values: Pick<Values, "start" | "end">,
  touched: Draft,
  names: ReadonlyMap<string, string>,
): ReadonlyArray<Course> => {
  const days = { start: values.start, end: values.end };
  const skipped = touched.skipped ?? [];
  const notWritten = touched.notWritten ?? [];
  const exams = Absence.missedExams(plan, days);

  /** The course's exams on `lessons`, with their day where the absence has several. */
  const examsOn = (courseId: string, lessons: ReadonlyArray<CivilTime.PlainDate>) =>
    exams
      .filter(
        (exam) =>
          exam.courseId === courseId &&
          lessons.some((day) => CivilTime.order(day, exam.date) === 0),
      )
      .map((exam) => ({
        id: examKey(exam),
        name: ExamLine.short(ExamLine.name(exam)),
        day: CivilTime.order(days.start, days.end) === 0 ? undefined : DateText.medium(exam.date),
        picked: !notWritten.includes(examKey(exam)),
        missed: exam,
      }));

  return Absence.missed(plan, days)
    .filter((missed) => term.courseIds.includes(missed.courseId))
    .map((missed) => {
      const open = Arr.filter(
        missed.lessons,
        (day) => !Absence.holds(term.absences, missed.courseId, day),
      );

      return Arr.match(open, {
        onEmpty: () => ({
          id: missed.courseId,
          subject: names.get(missed.courseId) ?? "Ein Kurs",
          lessons: missed.lessons.length,
          recorded: true,
          picked: false,
          missed,
          exams: [],
        }),
        onNonEmpty: (lessons) => ({
          id: missed.courseId,
          subject: names.get(missed.courseId) ?? "Ein Kurs",
          lessons: lessons.length,
          recorded: false,
          picked: !skipped.includes(missed.courseId),
          missed: { courseId: missed.courseId, lessons },
          exams: examsOn(missed.courseId, lessons),
        }),
      });
    })
    .sort((a, b) => a.subject.localeCompare(b.subject, "de"));
};

/** Values that decode, ready for `absence.record`. */
export interface Valid {
  readonly termId: Term.Id;
  readonly days: CivilTime.DateRange;
  readonly reason: Absence.Reason;
  readonly courses: Arr.NonEmptyReadonlyArray<Absence.Missed>;
  readonly exams: ReadonlyArray<Absence.MissedExam>;
  readonly partDays: ReadonlyArray<CivilTime.PlainDate>;
}

/** The days of the picked lessons on which the student was there for another one. */
const partDays = (courses: ReadonlyArray<Course>): ReadonlyArray<CivilTime.PlainDate> => {
  const there = courses.flatMap(({ picked, recorded, missed }) =>
    picked || recorded ? [] : [...missed.lessons],
  );

  return Arr.sort(
    Arr.dedupeWith(
      courses
        .flatMap(({ picked, missed }) => (picked ? [...missed.lessons] : []))
        .filter((day) => there.some((other) => CivilTime.order(day, other) === 0)),
      (a, b) => CivilTime.order(a, b) === 0,
    ),
    CivilTime.order,
  );
};

const decodeReason = Schema.decodeUnknownOption(Absence.Reason);

/**
 * The values as the mutator's arguments, or `None` without a reason or a picked course, as legacy's
 * sheet kept "Speichern" disabled, or for a first day outside the term's `days`, whose lessons the
 * device may no longer hold.
 */
export const decode = (
  values: Values,
  days: Pickable.Days,
  term: Pick<AbsenceBook.TermAbsences, "id">,
  courses: ReadonlyArray<Course>,
): Option.Option<Valid> => {
  const picked = courses.flatMap((course) => (course.picked ? [course.missed] : []));

  if (!CivilTime.contains(days.range, values.start)) return Option.none();

  return Option.all({
    reason: decodeReason(values.reason),
    courses: Arr.match(picked, { onEmpty: Option.none, onNonEmpty: Option.some }),
  }).pipe(
    Option.map(({ reason, courses: missed }) => ({
      termId: Term.Id.make(term.id),
      days: { start: values.start, end: values.end },
      reason,
      courses: missed,
      exams: courses.flatMap((course) =>
        course.picked ? course.exams.flatMap((exam) => (exam.picked ? [exam.missed] : [])) : [],
      ),
      partDays: partDays(courses),
    })),
  );
};
