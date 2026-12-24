/**
 * Fehlzeiten: the days a student notes they were absent, with the courses they missed and a reason
 * in their own words (D95). Absences are encrypted, so their mutators run on the device only: the
 * device's result is final, and the server checks the sealed rows without reading them (ADR 0023).
 *
 * ```ts
 * mutate(Absence.record, {
 *   notebook,
 *   id: Absence.Id.make(crypto.randomUUID()),
 *   termId,
 *   days: { start, end },
 *   reason,
 *   courses: Absence.missed(plan, { start, end }),
 * })
 * ```
 */
import { Sync, Tx } from "@stu/sync";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";
import { CivilTime } from "../civil-time/CivilTime.ts";
import { CourseHistory } from "../notebook/CourseHistory.ts";
import { Notebook } from "../notebook/Notebook.ts";
import { Course } from "../school/Course.ts";
import { Term } from "../school/Term.ts";
import { Signature } from "../signatures/Signature.ts";
import { Text } from "../text/Text.ts";
import { Timetable } from "../timetable/Timetable.ts";

export * as Absence from "./Absence.ts";

/**
 * A random UUID (version 4) from the caller, such as `crypto.randomUUID()`. The server sees the
 * ids of encrypted rows, and a UUIDv7 would tell it when the absence was noted.
 */
export const Id = Schema.String.check(Schema.isUUID(4)).pipe(Schema.brand("AbsenceId"));

export type Id = typeof Id.Type;

/** Counted in UTF-16 code units, as JavaScript and React Native's `maxLength` do. */
export const reasonMaxLength = 200;

/** Why the student was absent, such as "krank". */
export const Reason = Text.NonBlank.check(Schema.isMaxLength(reasonMaxLength));

export type Reason = typeof Reason.Type;

/**
 * A course the absence missed, with the day of each of its lessons that took place, a day twice
 * for a double period. Sorted by day.
 */
export const Missed = Schema.Struct({
  courseId: Course.Id,
  lessons: Schema.NonEmptyArray(CivilTime.PlainDate),
});

export type Missed = typeof Missed.Type;

/**
 * In the notebook space, one row per noted absence, a single day or several in one term. The
 * missed lessons are kept in the row, because devices hold a day's lessons only for a few weeks
 * after it (D113).
 */
export const Row = Sync.table("Absence", {
  class: "encrypted",
  ids: "random",
  fields: {
    termId: Term.Id,
    /** The days the student picked; the lessons tell which of them had school. */
    days: CivilTime.DateRange,
    reason: Reason,
    /** Sorted by course, one entry each. */
    courses: Schema.NonEmptyArray(Missed),
    parentSignature: Schema.optional(Signature.Drawn),
    /** Drawn on the student's device too. It counts only as {@link signers} says. */
    teacherSignature: Schema.optional(Signature.Drawn),
  },
  indexes: ["termId"],
  writableBy: { notebook: ["owner"] },
});

export type Row = Sync.Row<typeof Row>;

/**
 * The course isn't in the term's course choice, or in the notebook's copy of it once the server
 * deleted the term's Kurswahl (`CourseHistory.takenIn`).
 */
export class CourseNotChosen extends Schema.TaggedError<
  CourseNotChosen,
  { readonly brand: unique symbol }
>()("Absence.CourseNotChosen", { courseId: Course.Id, termId: Term.Id }) {}

/**
 * Another absence already holds a lesson of the course on one of its days, as when a second device
 * noted the same day a moment before. Its lessons would count twice.
 */
export class AlreadyRecorded extends Schema.TaggedError<
  AlreadyRecorded,
  { readonly brand: unique symbol }
>()("Absence.AlreadyRecorded", { courseId: Course.Id }) {}

/** The absence doesn't exist, as when another device deleted it before this one signed it. */
export class NotFound extends Schema.TaggedError<NotFound, { readonly brand: unique symbol }>()(
  "Absence.NotFound",
  { id: Id },
) {}

export const Refusal = Schema.Union([CourseNotChosen, AlreadyRecorded, NotFound]);

export type Refusal = typeof Refusal.Type;

const sameDay = (a: CivilTime.PlainDate, b: CivilTime.PlainDate) => CivilTime.order(a, b) === 0;

/** Whether one of `absences` holds a lesson of the course on `day`, which `record` refuses. */
export const holds = (
  absences: ReadonlyArray<Pick<Row, "courses">>,
  courseId: string,
  day: CivilTime.PlainDate,
): boolean =>
  absences.some((absence) =>
    absence.courses.some(
      (each) => each.courseId === courseId && each.lessons.some((lesson) => sameDay(lesson, day)),
    ),
  );

const byCourse = Order.mapInput(Order.String, (missed: Missed) => missed.courseId);

/** Notes an absence. Each course counts once, with the lessons given first for it, by day. */
export const record = Sync.mutator("absence.record", {
  version: 1,
  args: Schema.Struct({
    notebook: Notebook.Id,
    id: Id,
    termId: Term.Id,
    days: CivilTime.DateRange,
    reason: Reason,
    courses: Schema.NonEmptyArray(Missed),
  }),
  error: Schema.Union([CourseNotChosen, AlreadyRecorded]),
  writes: [Row],
  spaces: (args) => [args.notebook],
  run: Effect.fn("Absence.record")(function* ({ notebook, id, courses, ...row }) {
    const tx = yield* Tx.Service;
    const enrollment = yield* CourseHistory.takenIn(notebook, row.termId);

    const notChosen = courses.find(
      ({ courseId }) => !Option.exists(enrollment, (each) => each.courseIds.includes(courseId)),
    );

    if (notChosen !== undefined) {
      return yield* CourseNotChosen.make({ courseId: notChosen.courseId, termId: row.termId });
    }

    const ofTerm = yield* tx.list(Row, notebook, { index: "termId", equals: row.termId });
    const held = ofTerm.map((entry) => entry.row);

    const twice = courses.find(({ courseId, lessons }) =>
      lessons.some((day) => holds(held, courseId, day)),
    );

    if (twice !== undefined) return yield* AlreadyRecorded.make({ courseId: twice.courseId });

    const once = Arr.map(
      Arr.dedupeWith(courses, (a, b) => a.courseId === b.courseId),
      (each) => ({ ...each, lessons: Arr.sort(each.lessons, CivilTime.order) }),
    );

    yield* tx.insert(Row, notebook, id, { ...row, courses: Arr.sort(once, byCourse) });
  }),
});

/**
 * Sets a signer's signature, in place of an earlier one, or removes it. It checks no order, so a
 * replay after another device's change can't refuse a signature; {@link signers} says what counts.
 */
export const sign = Sync.mutator("absence.sign", {
  version: 1,
  args: Schema.Struct({
    notebook: Notebook.Id,
    id: Id,
    signer: Signature.Signer,
    /** `null` removes it. */
    signature: Schema.NullOr(Signature.Drawn),
  }),
  error: NotFound,
  writes: [Row],
  spaces: (args) => [args.notebook],
  run: Effect.fn("Absence.sign")(function* ({ notebook, id, signer, signature }) {
    const tx = yield* Tx.Service;

    if (Option.isNone(yield* tx.get(Row, notebook, id))) return yield* NotFound.make({ id });

    // `Tx.patch` removes a field given as `undefined`.
    const drawn = signature ?? undefined;

    yield* tx.patch(
      Row,
      notebook,
      id,
      signer === "parent" ? { parentSignature: drawn } : { teacherSignature: drawn },
    );
  }),
});

/** One signer of an absence, and whether they have signed it. */
export interface Signing {
  readonly signer: Signature.Signer;
  /**
   * `Again` is a teacher whose signature no longer counts, because the parent's one it was drawn
   * under was replaced or removed since.
   */
  readonly status: "Signed" | "Missing" | "Again";
}

/**
 * Who has signed an absence and who still has to, in the order they sign: the parent, then the
 * teacher. A student of age needs only the teacher, and a parent shows only if they signed before.
 */
export const signers = (
  { parentSignature, teacherSignature }: Pick<Row, "parentSignature" | "teacherSignature">,
  ofAge: boolean,
): ReadonlyArray<Signing> => {
  const parent: ReadonlyArray<Signing> =
    parentSignature !== undefined
      ? [{ signer: "parent", status: "Signed" }]
      : ofAge
        ? []
        : [{ signer: "parent", status: "Missing" }];

  const follows = parentSignature !== undefined && teacherSignature?.follows === parentSignature.id;

  return [
    ...parent,
    {
      signer: "teacher",
      status: teacherSignature === undefined ? "Missing" : ofAge || follows ? "Signed" : "Again",
    },
  ];
};

/** Whether everyone who has to sign the absence has. */
export const excused = (
  row: Pick<Row, "parentSignature" | "teacherSignature">,
  ofAge: boolean,
): boolean => signers(row, ofAge).every(({ status }) => status === "Signed");

/**
 * Deletes an absence with its signatures. Deleting one that is already gone succeeds, so a replay
 * is harmless.
 */
const remove = Sync.mutator("absence.delete", {
  version: 1,
  args: Schema.Struct({ notebook: Notebook.Id, id: Id }),
  writes: [Row],
  spaces: (args) => [args.notebook],
  run: Effect.fn("Absence.delete")(function* ({ notebook, id }) {
    const tx = yield* Tx.Service;

    yield* tx.remove(Row, notebook, id);
  }),
});

export { remove as delete };

/**
 * What an absence on `days` misses of the lessons in `plan`: each course with a lesson that takes
 * place on them (`Timetable.takingPlace`), with the day of each, sorted by course.
 */
export const missed = (
  plan: Timetable.Plan<Timetable.Timed>,
  days: CivilTime.DateRange,
): ReadonlyArray<Missed> =>
  Arr.sort(
    Object.values(
      Arr.groupBy(
        Arr.sort(
          Timetable.takingPlace(plan, days),
          Order.mapInput(CivilTime.order, (lesson: Timetable.Timed) => lesson.date),
        ),
        (lesson) => lesson.courseId,
      ),
    ).map((ofCourse) => ({
      courseId: ofCourse[0].courseId,
      lessons: Arr.map(ofCourse, (lesson) => lesson.date),
    })),
    byCourse,
  );

/** How many lessons an absence missed, over all its courses. */
export const lessons = (row: Pick<Row, "courses">): number =>
  row.courses.reduce((sum, each) => sum + each.lessons.length, 0);

/** On how many days the absences missed lessons, each day once, as legacy's "an 2 Tagen". */
export const days = (absences: ReadonlyArray<Pick<Row, "courses">>): number =>
  new Set(
    absences.flatMap((absence) =>
      absence.courses.flatMap((each) => each.lessons.map((day) => CivilTime.format(day))),
    ),
  ).size;
