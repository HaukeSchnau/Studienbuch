import { CivilTime, Course, Homework, Timetable } from "@stu/core";
import { Pickable } from "@stu/domain-ui/calendar/Pickable";
import type { Change, CourseChoice, Values } from "@stu/domain-ui/homework/HomeworkForm";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { DraftBase } from "../../ui/DraftBase.ts";

// The add and edit sheet's rules: which courses it offers and starts with, when it is due, what can
// be saved, and what an edit sends. The sheet decodes its values with these before it calls a mutator, so an invalid
// value never reaches the outbox.

export * as HomeworkInput from "./HomeworkInput.ts";

/**
 * What the student touched in the sheet, kept across a restart until it is saved or dropped. Fields
 * they didn't touch aren't kept: an edit's follow the homework as it is now, and a new homework
 * without a date is due in its course's next lesson, whenever that is by then (`values`).
 */
export const Draft = Schema.Struct({
  courseId: Schema.optionalKey(Schema.String),
  title: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.String),
  dueOn: Schema.optionalKey(CivilTime.PlainDate),
  base: DraftBase.Base,
});

export type Draft = typeof Draft.Type;

/**
 * What the student typed after a save's press: the fields of the draft `now` that differ from what
 * the save submitted. The draft keeps only these, since a saved field that stayed touched would
 * overwrite another device's newer value at the next save. Empty once the draft may go.
 */
export const typedSince = (submitted: Draft, now: Draft): Draft => {
  const typed: { -readonly [Field in keyof Draft]: Draft[Field] } = {};

  if (now.courseId !== undefined && now.courseId !== submitted.courseId) {
    typed.courseId = now.courseId;
  }

  if (now.title !== undefined && now.title !== submitted.title) typed.title = now.title;

  if (now.description !== undefined && now.description !== submitted.description) {
    typed.description = now.description;
  }

  if (
    now.dueOn !== undefined &&
    (submitted.dueOn === undefined || CivilTime.order(now.dueOn, submitted.dueOn) !== 0)
  ) {
    typed.dueOn = now.dueOn;
  }

  return { ...typed, ...DraftBase.since(submitted, now, typed) };
};

/** The homework's texts, which another device may have changed since the draft began. */
export const texts = (current: Current | undefined): DraftBase.Texts | undefined =>
  current === undefined
    ? undefined
    : { title: current.title, description: current.description ?? "" };

const empty: Values = { courseId: null, title: "", description: "", dueOn: null };

/** A homework as the device holds it, which an edit starts from. */
export interface Current {
  readonly courseId: string;
  readonly title: string;
  readonly description: string | undefined;
  readonly dueOn: CivilTime.PlainDate;
}

export const fromCurrent = (current: Current): Values => ({
  courseId: current.courseId,
  title: current.title,
  description: current.description ?? "",
  dueOn: current.dueOn,
});

/** The add sheet's route params, as the router passes them on: the lesson it was given in. */
export interface Params {
  readonly courseId?: string | ReadonlyArray<string> | undefined;
  readonly givenOn?: string | ReadonlyArray<string> | undefined;
}

const decodeParam = Schema.decodeUnknownOption(Schema.String);
const decodeDate = Schema.decodeUnknownOption(CivilTime.PlainDate);

/**
 * The draft the sheet keeps: an edit's under the homework's id, a new homework's under `new`, and
 * one that "Hausaufgabe eintragen" started under its lesson's course and day, so each opens again as
 * it was left and a lesson's sheet never opens with what was typed for another lesson.
 */
export const draftKey = (id: string | undefined, params: Params): string =>
  id ??
  [
    "new",
    ...[params.courseId, params.givenOn].flatMap((param) => Option.toArray(decodeParam(param))),
  ].join("-");

/** What the sheet offers, put together from the course choice and the timetable. */
export interface Offer {
  /** The courses, the likeliest first. */
  readonly courses: ReadonlyArray<CourseChoice>;
  /** The course a new homework starts with, where the lesson or today's timetable names one. */
  readonly course: string | undefined;
  /** When each course has its next lesson, as far as the school has published one. */
  readonly next: ReadonlyMap<string, CivilTime.PlainDate>;
}

/**
 * Puts the sheet's courses in order: the one it opens for, today's, then the others as `choices`
 * lists them. Of today's, the lesson that runs or ended last comes first, since homework is given at
 * a lesson's end, and what is still to come follows. On a day without lessons nothing hints at a
 * course, so none is chosen.
 */
export const offer = (
  choices: ReadonlyArray<CourseChoice>,
  plan: Timetable.Plan<Timetable.Timed> | undefined,
  now: CivilTime.Moment,
  params: Params,
  current: Pick<Current, "courseId"> | undefined,
): Offer => {
  const today =
    plan === undefined
      ? []
      : [...Timetable.takingPlace(plan, { start: now.date, end: now.date })].sort(
          (a, b) => a.start - b.start,
        );

  const opened = current?.courseId ?? Option.getOrUndefined(decodeParam(params.courseId));

  const begun = today.filter((lesson) => lesson.start <= now.time).reverse();

  const likely = [
    ...(opened === undefined ? [] : [opened]),
    ...[...begun, ...today].map((lesson) => lesson.courseId),
  ].filter((id) => choices.some((choice) => choice.id === id));

  const ids = new Set([...likely, ...choices.map((choice) => choice.id)]);
  const givenOn = Option.getOrElse(decodeDate(params.givenOn), () => now.date);

  return {
    courses: [...ids].flatMap((id) => choices.filter((choice) => choice.id === id)),
    course: likely[0],
    next: new Map(
      plan === undefined
        ? []
        : choices.flatMap(({ id }) =>
            Option.match(Timetable.nextLesson(plan, id, givenOn, now.date), {
              onNone: () => [],
              onSome: (lesson) => [[id, lesson.date] as const],
            }),
          ),
    ),
  };
};

/**
 * The sheet's values: the homework as it is now, or a new one as `offer` starts it, with what the
 * student touched over it. A new one without a date is due in its course's next lesson.
 */
export const values = (current: Current | undefined, touched: Draft, offer: Offer): Values => {
  const typed = Struct.omit(touched, ["base"]);

  if (current !== undefined) return { ...fromCurrent(current), ...typed };

  const courseId = touched.courseId ?? offer.course ?? null;

  return {
    ...empty,
    dueOn: (courseId === null ? undefined : offer.next.get(courseId)) ?? null,
    ...typed,
    courseId,
  };
};

/**
 * The draft after an input. A new homework's course is kept with the first one, as what the sheet
 * starts with is another course by the next lesson. An edit keeps the text it began from.
 */
export const touch = (
  touched: Draft,
  changes: Change,
  shown: Values,
  current: Current | undefined,
): Draft =>
  current !== undefined
    ? DraftBase.touch(touched, changes, texts(current))
    : shown.courseId === null
      ? { ...touched, ...changes }
      : { courseId: shown.courseId, ...touched, ...changes };

/** The draft once "Nächste Stunde" is picked: a new homework follows it, an edit takes its day. */
export const dueNext = (
  touched: Draft,
  next: ReturnType<typeof nextLesson>,
  isNew: boolean,
): Draft =>
  isNew || next === undefined || next === "any"
    ? Struct.omit(touched, ["dueOn"])
    : { ...touched, dueOn: next };

/**
 * When the chosen course has its next lesson. `"any"` before one is chosen, which will then decide it,
 * as long as the school has published a lesson at all.
 */
export const nextLesson = (offer: Offer, { courseId }: Pick<Values, "courseId">) =>
  courseId !== null ? offer.next.get(courseId) : offer.next.size > 0 ? "any" : undefined;

/** Whether the student wrote something, so that the draft is worth keeping and dropping. */
export const isWritten = ({ title = "", description = "" }: Draft): boolean =>
  title.trim() !== "" || description.trim() !== "";

/** An enrollment as the device holds it: the courses chosen in one term. */
export interface Chosen {
  readonly termId: string;
  readonly courseIds: ReadonlyArray<string>;
}

export interface Context {
  readonly today: CivilTime.PlainDate;
  /** The course ids from `Enrollment.chosenOn` for `today`. */
  readonly offered: ReadonlyArray<string>;
  /**
   * When editing, the homework as it is. Its own course and due date stay valid, so homework of a
   * dropped course or a passed date can still be edited.
   */
  readonly current?: Current | undefined;
}

/** Values that decode, ready for `homework.create` or `homework.update`. */
export interface Valid {
  readonly courseId: Course.Id;
  readonly title: Homework.Title;
  readonly description: Homework.Description | undefined;
  readonly dueOn: CivilTime.PlainDate;
}

/**
 * The due dates the sheet offers: today to a year ahead, and in an edit the homework's own due date,
 * which may have passed and stays pickable after the student tries another one.
 */
export const dueDays = (
  today: CivilTime.PlainDate,
  current: Current | undefined,
): Pickable.Days => ({
  range: Homework.dueDates(today),
  kept: current?.dueOn,
});

const courseAllowed = (courseId: string, context: Context) =>
  context.offered.includes(courseId) || context.current?.courseId === courseId;

const dayAllowed = (dueOn: CivilTime.PlainDate, context: Context) =>
  Pickable.contains(dueDays(context.today, context.current), dueOn);

/**
 * Why the sheet can't save what it holds: a course or day picked before that it no longer offers, as
 * in a draft kept from an earlier day. What is only missing isn't a problem.
 */
export const problem = (values: Values, context: Context): string | undefined => {
  if (values.courseId !== null && !courseAllowed(values.courseId, context)) {
    return "Dieser Kurs ist nicht mehr in deiner Kurswahl. Wähl einen anderen.";
  }

  if (values.dueOn !== null && !dayAllowed(values.dueOn, context)) {
    return "Diesen Abgabetermin kannst du nicht mehr wählen. Wähl einen neuen.";
  }

  return undefined;
};

const decodeTitle = Schema.decodeUnknownOption(Homework.Title);
const decodeDescription = Schema.decodeUnknownOption(Homework.Description);
const decodeCourse = Schema.decodeUnknownOption(Course.Id);

/**
 * The values as the mutator's arguments, or `None` while one is missing or out of bounds: no Fach,
 * a blank title, a description too long, or a due date outside today to a year ahead.
 */
export const decode = (values: Values, context: Context): Option.Option<Valid> => {
  const { courseId, dueOn } = values;

  if (courseId === null || dueOn === null) return Option.none();

  if (!courseAllowed(courseId, context) || !dayAllowed(dueOn, context)) return Option.none();

  const description =
    values.description.trim() === ""
      ? Option.some(undefined)
      : decodeDescription(values.description);

  return Option.all({
    courseId: decodeCourse(courseId),
    title: decodeTitle(values.title),
    description,
    dueOn: Option.some(dueOn),
  });
};

type Changes = Omit<typeof Homework.update.args.Type, "notebook" | "id">;

/**
 * The fields an edit changes: those the student touched that differ from the homework as it is now.
 * `homework.update` patches what it is given, so a field another device changed while the sheet was
 * open keeps that change (ADR 0020). `null` removes the description.
 */
export const changes = (valid: Valid, current: Current, touched: Draft) => {
  const changed: { -readonly [Field in keyof Changes]?: Changes[Field] } = {};

  if (touched.courseId !== undefined && valid.courseId !== current.courseId) {
    changed.courseId = valid.courseId;
  }

  if (touched.title !== undefined && valid.title !== current.title) changed.title = valid.title;

  if (touched.description !== undefined && valid.description !== current.description) {
    changed.description = valid.description ?? null;
  }

  if (touched.dueOn !== undefined && CivilTime.order(valid.dueOn, current.dueOn) !== 0) {
    changed.dueOn = valid.dueOn;
  }

  return changed;
};
