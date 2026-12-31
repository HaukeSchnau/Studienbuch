import { Absence, CivilTime, type Course, DateText, Term, Timetable } from "@stu/core";
import type { OfferedExam, Values } from "@stu/domain-ui/absence/AbsenceForm";
import type { Missable } from "@stu/domain-ui/absence/MissedStickers";
import { Pickable } from "@stu/domain-ui/calendar/Pickable";
import { ExamLine } from "@stu/domain-ui/exam/ExamLine";
import { SubjectMark } from "@stu/domain-ui/subject/SubjectMark";
import * as Arr from "effect/Array";
import * as Data from "effect/Data";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";

import { Drafts } from "../../infra/runtime/Drafts.ts";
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
  /** The lessons the student was at, or the courses over several days (`Missable`). */
  skipped: Schema.optionalKey(Schema.Array(Schema.String)),
  /** The exams (`examKey`) the student didn't have to write. Every one starts as missed. */
  notWritten: Schema.optionalKey(Schema.Array(Schema.String)),
});

export type Draft = typeof Draft.Type;

/** Each term's add sheet keeps its own draft, as the list opens it on one term. */
export const draftKey = (termId: string) => `${Drafts.forms.absence}${termId}`;

/** Today, or the Monday after it on a weekend, as legacy's sheet started. */
export const firstDay = (today: CivilTime.PlainDate) => {
  const weekday = CivilTime.dayOfWeek(today);

  return weekday <= 5 ? today : CivilTime.addDays(today, 8 - weekday);
};

/** Monday to Friday of the week that holds `day`. */
export const weekOf = (day: CivilTime.PlainDate): ReadonlyArray<CivilTime.PlainDate> =>
  Arr.makeBy(5, (weekday) => CivilTime.addDays(day, weekday + 1 - CivilTime.dayOfWeek(day)));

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

/**
 * The draft once the student changed a field of `shown`, the sheet's values. Other days held other
 * lessons, so all of them start as missed again. A new first day moves a single day whole, while an
 * absence of several days keeps its last.
 */
export const change = (draft: Draft, shown: Values, changes: Partial<Values>): Draft => {
  const { start, end, reason } = changes;

  if (reason !== undefined) return { ...draft, start: shown.start, ...changes };

  const { skipped: _skipped, notWritten: _notWritten, ...kept } = draft;
  const next = { ...kept, start: shown.start, ...changes };

  return start !== undefined && end === undefined && sameDay(shown.start, shown.end)
    ? { ...next, end: start }
    : next;
};

/** The lessons of one course at one time of a day, a double period as one. */
interface Block {
  readonly courseId: Course.Id;
  readonly date: CivilTime.PlainDate;
  readonly start: number;
  readonly lessons: number;
  /** Another absence already holds the course on that day. */
  readonly recorded: boolean;
  readonly exam: Absence.MissedExam | undefined;
}

/** What the sheet offers on the days, and what an absence would keep of it. */
export interface Offer {
  /** The one day's lessons in order of time, or over several days each course by name. */
  readonly missable: ReadonlyArray<Missable>;
  /** The exams in the picked lessons, by day. */
  readonly exams: ReadonlyArray<OfferedExam & { readonly missed: Absence.MissedExam }>;
  readonly missed: ReadonlyArray<Block>;
  /** Lessons on the days at which the student was, and which no absence holds. */
  readonly attended: ReadonlyArray<Block>;
}

/** What the sheet offers on days without a timetable. */
export const nothing: Offer = { missable: [], exams: [], missed: [], attended: [] };

/** An app before this one put a course away on one day too, where a lesson's id now has its start. */
const covers = (id: string) => (each: string) => each === id || id.startsWith(`${each} `);

/** The `ids` a draft leaves out, with `id` in them unless it is `picked`. */
export const toggled = (ids: ReadonlyArray<string> = [], id: string, picked: boolean) =>
  picked ? ids.filter((each) => !covers(id)(each)) : [...ids, id];

/** The draft with a lesson put away or taken back. The last one stays, as an absence misses something. */
export const pick = (draft: Draft, { missable }: Offer, id: string, picked: boolean): Draft =>
  !picked && missable.every((each) => each.id === id || !each.picked)
    ? draft
    : { ...draft, skipped: toggled(draft.skipped, id, picked) };

/** An exam of a course on a day, as the draft names it. */
export const examKey = ({ courseId, date }: Pick<Absence.MissedExam, "courseId" | "date">) =>
  `${courseId} ${CivilTime.format(date)}`;

const byTime: Order.Order<Block> = Order.combineAll([
  Order.mapInput(CivilTime.order, (block: Block) => block.date),
  Order.mapInput(Order.Number, (block: Block) => block.start),
  Order.mapInput(Order.String, (block: Block) => block.courseId),
]);

const sameDay = (a: CivilTime.PlainDate, b: CivilTime.PlainDate) => CivilTime.order(a, b) === 0;

/** The term's chosen courses' lessons that take place on the days. */
const blocksOf = (
  plan: Timetable.Plan<Timetable.Timed>,
  term: Pick<AbsenceBook.TermAbsences, "courseIds" | "absences">,
  days: CivilTime.DateRange,
): ReadonlyArray<Block> => {
  const taken = Timetable.takingPlace(plan, days).filter(({ courseId }) =>
    term.courseIds.includes(courseId),
  );

  const blocks = Timetable.joined(taken).map((halves) => {
    const [{ courseId, date, start, exam }] = halves;

    return {
      courseId,
      date,
      start,
      lessons: halves.length,
      recorded: Absence.holds(term.absences, courseId, date),
      exam: exam === undefined ? undefined : Absence.missedExam(exam),
    };
  });

  return Arr.sort(blocks, byTime);
};

/**
 * What the days held of the term's chosen courses. All of it starts as missed, except what the student
 * put away and what other absences hold. One day is offered lesson by lesson, several by course.
 */
export const offer = (
  plan: Timetable.Plan<Timetable.Timed>,
  term: AbsenceBook.TermAbsences,
  { start, end }: Pick<Values, "start" | "end">,
  touched: Draft,
  source: { readonly courses: ReadonlyMap<string, string> } & Pick<AbsenceBook.Desk, "looks">,
): Offer => {
  const one = sameDay(start, end);
  const skipped = touched.skipped ?? [];
  const notWritten = touched.notWritten ?? [];

  const idOf = (block: Block) =>
    one ? `${block.courseId} ${String(block.start)}` : block.courseId;

  const isPicked = (block: Block) => !block.recorded && !skipped.some(covers(idOf(block)));
  const nameOf = (courseId: string) => source.courses.get(courseId) ?? "Ein Kurs";
  const blocks = blocksOf(plan, term, { start, end });
  const count = (each: ReadonlyArray<Block>) => each.reduce((sum, { lessons }) => sum + lessons, 0);

  const missable = Object.entries(Arr.groupBy(blocks, idOf)).map(([id, each]): Missable => {
    const [{ courseId }] = each;
    const open = each.filter((block) => !block.recorded);
    const subject = nameOf(courseId);
    const look = source.looks.get(courseId);

    return {
      id,
      subject,
      brief: look?.brief ?? subject,
      mark: look?.mark ?? SubjectMark.ofCourse(subject),
      lessons: count(open.length === 0 ? each : open),
      recorded: open.length === 0,
      picked: open.some(isPicked),
    };
  });

  const missed = blocks.filter(isPicked);

  const exams = Arr.dedupeWith(
    missed.flatMap(({ exam }) => (exam === undefined ? [] : [exam])),
    (a, b) => examKey(a) === examKey(b),
  ).map((exam) => ({
    id: examKey(exam),
    name: ExamLine.short(ExamLine.name(exam)),
    subject: nameOf(exam.courseId),
    day: one ? undefined : DateText.medium(exam.date),
    picked: !notWritten.includes(examKey(exam)),
    missed: exam,
  }));

  return {
    missable: one ? missable : missable.sort((a, b) => a.subject.localeCompare(b.subject, "de")),
    exams,
    missed,
    attended: blocks.filter((block) => !block.recorded && !isPicked(block)),
  };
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

const decodeReason = Schema.decodeUnknownOption(Absence.Reason);

/**
 * The values as the mutator's arguments, or `None` without a missed lesson, or for a first day outside
 * the term's `days`, whose lessons the device may no longer hold. Nobody has to give a reason.
 */
export const decode = (
  values: Values,
  days: Pickable.Days,
  term: Pick<AbsenceBook.TermAbsences, "id">,
  { missed, exams, attended }: Offer,
): Option.Option<Valid> => {
  const reason =
    values.reason.trim() === "" ? Option.some(Absence.noReason) : decodeReason(values.reason);

  if (!CivilTime.contains(days.range, values.start) || Option.isNone(reason)) return Option.none();

  const courses = Object.values(Arr.groupBy(missed, ({ courseId }) => courseId)).map((blocks) => ({
    courseId: blocks[0].courseId,
    // A day once per lesson, so twice for a double period.
    lessons: Arr.flatMap(blocks, ({ date, lessons }) => Arr.makeBy(lessons, () => date)),
  }));

  const partDays = Arr.dedupeWith(
    missed.map(({ date }) => date).filter((day) => attended.some(({ date }) => sameDay(date, day))),
    sameDay,
  );

  return Arr.match(courses, {
    onEmpty: () => Option.none(),
    onNonEmpty: (some) =>
      Option.some({
        termId: Term.Id.make(term.id),
        days: { start: values.start, end: values.end },
        reason: reason.value,
        courses: some,
        exams: exams.flatMap(({ picked, missed: exam }) => (picked ? [exam] : [])),
        partDays,
      }),
  });
};
