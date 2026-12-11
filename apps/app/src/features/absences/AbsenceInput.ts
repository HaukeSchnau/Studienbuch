import { Absence, CivilTime, Term, type Timetable } from "@stu/core";
import type { Offered, Values } from "@stu/domain-ui/absence/AbsenceForm";
import { Pickable } from "@stu/domain-ui/calendar/Pickable";
import * as Arr from "effect/Array";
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
});

export type Draft = typeof Draft.Type;

const sameDraft = Schema.toEquivalence(Draft);

/**
 * Whether the draft `now` still holds just what a save submitted. Only then may the save drop it:
 * a change after the press would otherwise go without being saved.
 */
export const unchangedSince = (submitted: Draft, now: Draft): boolean => sameDraft(submitted, now);

/** There is one add sheet, so one draft. */
export const draftKey = "absence-new";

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

/** The days an absence from `start` may end on: up to its term's end, within `days`. */
export const endDays = (
  start: CivilTime.PlainDate,
  term: Option.Option<Pick<AbsenceBook.TermAbsences, "dates">>,
  days: Pickable.Days,
): Pickable.Days => {
  const end = Option.match(term, {
    onNone: () => start,
    onSome: ({ dates }) => earlier(dates.end, days.range.end),
  });

  return { range: { start, end: CivilTime.order(end, start) < 0 ? start : end } };
};

const clamp = (day: CivilTime.PlainDate, { range }: Pickable.Days) =>
  CivilTime.order(day, range.start) < 0
    ? range.start
    : CivilTime.order(day, range.end) > 0
      ? range.end
      : day;

/**
 * The sheet's values: the day the student picked, else today or the Monday after (`firstDay`)
 * within `days`. A picked day stays even once it is outside them, as a draft kept for weeks, and
 * `decode` then refuses it. The last day stays the first unless the student picked a later one in
 * the same term.
 */
export const values = (
  touched: Draft,
  today: CivilTime.PlainDate,
  terms: ReadonlyArray<AbsenceBook.TermAbsences>,
  days: Pickable.Days,
): Values => {
  const start = touched.start ?? clamp(firstDay(today), days);
  const until = endDays(start, termOf(terms, { start }), days);

  const end =
    touched.end !== undefined && Pickable.contains(until, touched.end) ? touched.end : start;

  return { start, end, reason: touched.reason ?? "" };
};

const asEntry = (term: AbsenceBook.TermAbsences) => ({ id: term.id, row: term });

/** The term the days lie in. */
export const termOf = (
  terms: ReadonlyArray<AbsenceBook.TermAbsences>,
  values: Pick<Values, "start">,
): Option.Option<AbsenceBook.TermAbsences> =>
  Option.map(Term.containing(terms.map(asEntry), values.start), (entry) => entry.row);

/** A course the sheet offers, with what an absence would keep of it. */
export interface Course extends Offered {
  readonly missed: Absence.Missed;
}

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
        }),
        onNonEmpty: (lessons) => ({
          id: missed.courseId,
          subject: names.get(missed.courseId) ?? "Ein Kurs",
          lessons: lessons.length,
          recorded: false,
          picked: !skipped.includes(missed.courseId),
          missed: { courseId: missed.courseId, lessons },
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
}

const decodeReason = Schema.decodeUnknownOption(Absence.Reason);

/**
 * The values as the mutator's arguments, or `None` without a term, a reason or a picked course,
 * as legacy's sheet kept "Speichern" disabled, or for a first day outside `days`, whose lessons
 * the device may no longer hold.
 */
export const decode = (
  values: Values,
  days: Pickable.Days,
  term: Option.Option<AbsenceBook.TermAbsences>,
  courses: ReadonlyArray<Course>,
): Option.Option<Valid> => {
  const picked = courses.flatMap((course) => (course.picked ? [course.missed] : []));

  if (!CivilTime.contains(days.range, values.start)) return Option.none();

  return Option.all({
    term,
    reason: decodeReason(values.reason),
    courses: Arr.match(picked, { onEmpty: Option.none, onNonEmpty: Option.some }),
  }).pipe(
    Option.map(({ term: { id }, reason, courses: missed }) => ({
      termId: Term.Id.make(id),
      days: { start: values.start, end: values.end },
      reason,
      courses: missed,
    })),
  );
};
