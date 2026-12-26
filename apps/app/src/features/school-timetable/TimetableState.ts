import {
  CivilTime,
  Closure,
  Course,
  CourseOffering,
  Enrollment,
  Exam,
  ImportStatus,
  Lesson,
  Notebook,
  Room,
  Subject,
  Teacher,
  Term,
  Timetable,
  WeekLabel,
} from "@stu/core";
import { SubjectMark } from "@stu/domain-ui/subject/SubjectMark";
import type { AgendaItem } from "@stu/domain-ui/timetable/AgendaItem";
import { DeviceDatabase, DeviceSchema, SyncClient, SyncQuery } from "@stu/sync/client";
import { eq, gte } from "drizzle-orm";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { Schema as Device } from "../../infra/sqlite/Schema.ts";
import { CarriedCourses } from "../course-history/CarriedCourses.ts";
import { GrantedCourses } from "../course-history/GrantedCourses.ts";

// The school's timetable as the device holds it, for the Übersicht's card, Meine Woche, the lesson
// sheet, homework and Fehlzeiten: the student's lessons from a date on with their courses and exams, and the school's
// teachers, rooms, closures, week labels and Stand. Today and now at the school come from
// `DeviceStatus.now`.

export * as TimetableState from "./TimetableState.ts";

const runtime = Atom.family((accountId: string) => Atom.runtime(AccountEngine.app(accountId)));

/** What the device holds of the timetable. */
export interface Reading {
  readonly plan: Timetable.Plan<AgendaItem.Source>;
  readonly names: AgendaItem.Names;
  /** When the import last read the school, in epoch milliseconds. `None` without a Stand. */
  readonly observedAt: Option.Option<number>;
  /** The school's label of a week, such as "A", by ISO week (`CivilTime.isoWeek`). */
  readonly weekLabels: ReadonlyMap<string, string>;
  /** The terms read with the last Kurswahl, until they have one (`Enrollment.carried`). */
  readonly carried: ReadonlyArray<{
    readonly termId: string;
    readonly dates: CivilTime.DateRange;
    /** `Enrollment.hasMore`: lessons are missing until the student answers. */
    readonly hasMore: boolean;
  }>;
  /**
   * The terms with courses the student just chose and the server hasn't confirmed, whose lessons the
   * device can't have yet (`Enrollment.courseMembership`), by their subjects. Project days have none.
   */
  readonly ungranted: ReadonlyArray<{
    readonly dates: CivilTime.DateRange;
    readonly subjects: ReadonlyArray<string>;
  }>;
}

const dateOf = Schema.decodeSync(CivilTime.PlainDate);

const decode = {
  notebook: DeviceSchema.decodeView(Notebook.Row),
  course: DeviceSchema.decodeView(Course.Row),
  subject: DeviceSchema.decodeView(Subject.Row),
  teacher: DeviceSchema.decodeView(Teacher.Row),
  room: DeviceSchema.decodeView(Room.Row),
  closure: DeviceSchema.decodeView(Closure.Row),
  status: DeviceSchema.decodeView(ImportStatus.Row),
  lesson: DeviceSchema.decodeView(Lesson.Row),
  exam: DeviceSchema.decodeView(Exam.Row),
  term: DeviceSchema.decodeView(Term.Row),
  enrollment: DeviceSchema.decodeView(Enrollment.Row),
  weekLabel: DeviceSchema.decodeView(WeekLabel.Row),
};

/**
 * The device holds the lessons of every course the notebook ever chose (`courseMembership`), so one
 * counts only when its course is chosen for its term, or carried into it (`Enrollment.carried`).
 * Lessons and exams are read from `from` on, as `CivilTime.format` writes it, other rows whole.
 */
const read = Effect.fn("TimetableState.read")(function* (from: string) {
  const db = yield* DeviceDatabase.make;
  const [notebook] = yield* Effect.flatMap(db.select().from(Device.Notebook), decode.notebook);

  if (notebook === undefined) return Option.none<Reading>();

  const inSchool = <A extends { readonly space: string }>(rows: ReadonlyArray<A>) =>
    rows.filter((row) => row.space === notebook.schoolId);

  const courses = inSchool(yield* Effect.flatMap(db.select().from(Device.Course), decode.course));

  const subjects = new Map(
    inSchool(yield* Effect.flatMap(db.select().from(Device.Subject), decode.subject)).map((row) => [
      row.id,
      row,
    ]),
  );

  const teachers = inSchool(
    yield* Effect.flatMap(db.select().from(Device.Teacher), decode.teacher),
  );

  const rooms = inSchool(yield* Effect.flatMap(db.select().from(Device.Room), decode.room));

  const closures = inSchool(
    yield* Effect.flatMap(db.select().from(Device.Closure), decode.closure),
  );

  const status = inSchool(
    yield* Effect.flatMap(db.select().from(Device.ImportStatus), decode.status),
  ).find((row) => row.id === notebook.schoolId);

  const lessons = yield* Effect.flatMap(
    db.select().from(Device.Lesson).where(gte(Device.Lesson.date, from)),
    decode.lesson,
  );

  const exams = yield* Effect.flatMap(
    db.select().from(Device.Exam).where(gte(Device.Exam.date, from)),
    decode.exam,
  );

  const terms = inSchool(yield* Effect.flatMap(db.select().from(Device.Term), decode.term)).map(
    (row) => ({ id: row.id, row: Struct.omit(row, ["space", "id"]) }),
  );

  const enrollments = (yield* Effect.flatMap(
    db.select().from(Device.Enrollment),
    decode.enrollment,
  )).filter((row) => row.space === notebook.id);

  const granted = yield* GrantedCourses.read(notebook.id);

  const weekLabels = inSchool(
    yield* Effect.flatMap(db.select().from(Device.WeekLabel), decode.weekLabel),
  );

  // For most of the year the plan doesn't reach such a term, or it is over.
  const carried = yield* CarriedCourses.read(
    { schoolId: notebook.schoolId, chosen: enrollments, terms },
    ({ dates }) =>
      CivilTime.format(dates.end) >= from &&
      status?.coveredUntil !== undefined &&
      CivilTime.order(dates.start, status.coveredUntil) <= 0,
  );

  const taken = [...enrollments, ...carried];

  const chosen = (row: Pick<Lesson.Row, "courseId" | "date">) =>
    Enrollment.chosenOn(taken, terms, row.date).includes(row.courseId);

  const written = exams.filter(chosen);

  const byId = new Map(courses.map((course) => [course.id, course]));

  const attended = lessons.filter(chosen);

  /** A lesson, or an exam without one, as the screens read it. */
  const source = <A extends Pick<Lesson.Row, "courseId">>(row: A) => {
    const course = byId.get(row.courseId);

    return {
      ...row,
      course: course?.name ?? "",
      subject: Option.fromNullishOr(subjects.get(course?.subjectId ?? "")),
    };
  };

  const held = attended.map((lesson) => ({
    ...source(lesson),
    exam: Option.getOrUndefined(Timetable.examOf(written, lesson)),
  }));

  // The server confirms a Kurswahl and lists its courses' spaces in one answer. Which space is which
  // course's only their lessons say, so one still arriving leaves every Halbjahr open.
  const arriving = (yield* SyncClient.spaces.run()).some(
    (space) => space.kind === Course.Space.name && space.arriving,
  );

  // What a carried Halbjahr adds waits for an answer, not for its lessons (`hasMore`).
  const ever = new Set(enrollments.flatMap(({ courseIds }) => courseIds));

  const awaited = taken.flatMap(({ termId, courseIds }) =>
    arriving || courseIds.some((each) => ever.has(each) && !granted.has(each))
      ? terms.flatMap(({ id, row }) =>
          id === termId && CivilTime.format(row.dates.end) >= from ? [row.dates] : [],
        )
      : [],
  );

  // Without one lesson of theirs, nothing published says that a day is free.
  const none =
    attended.length === 0 && status !== undefined && CivilTime.format(status.coveredUntil) >= from
      ? { start: dateOf(from), end: status.coveredUntil }
      : undefined;

  const unsure = Timetable.span([none, ...awaited]);

  return Option.some<Reading>({
    plan: {
      unsure,
      exams: written.flatMap((exam) =>
        held.some((lesson) => lesson.exam === exam)
          ? []
          : [{ ...source(exam), teacherIds: [], roomIds: [], status: "Regular", exam }],
      ),
      lessons: held,
      closures,
      coveredUntil: status?.coveredUntil,
    },
    names: {
      teachers: new Map(teachers.map((row) => [row.id, row.displayName ?? row.shortName])),
      rooms: new Map(rooms.map((row) => [row.id, row.name])),
    },
    observedAt: Option.map(Option.fromNullishOr(status), (row) =>
      DateTime.toEpochMillis(row.observedAt),
    ),
    weekLabels: new Map(weekLabels.map((row) => [row.id, row.label])),
    carried: Enrollment.following(enrollments, terms).flatMap(({ term, last }) =>
      carried.flatMap((row) =>
        row.termId === term.id
          ? [
              {
                termId: term.id,
                dates: term.row.dates,
                hasMore: Enrollment.hasMore(row, last.courseIds),
              },
            ]
          : [],
      ),
    ),
    ungranted: terms.flatMap(({ id, row }) => {
      const chosen = enrollments.find(({ termId }) => termId === id)?.courseIds ?? [];
      const waiting = chosen.filter((courseId) => !granted.has(courseId));

      const named = waiting.flatMap((courseId) => {
        const course = byId.get(courseId);
        const subject = subjects.get(course?.subjectId ?? "");

        return course === undefined || subject === undefined
          ? []
          : [SubjectMark.named(course.name, Option.some(subject)).subject];
      });

      return waiting.length === 0
        ? []
        : [
            {
              dates: row.dates,
              subjects: Arr.dedupe(named).sort((a, b) => a.localeCompare(b, "de")),
            },
          ];
    }),
  });
});

const tables = [
  Notebook.Row,
  Course.Row,
  Subject.Row,
  Teacher.Row,
  Room.Row,
  Closure.Row,
  ImportStatus.Row,
  Lesson.Row,
  Exam.Row,
  Term.Row,
  Enrollment.Row,
  CourseOffering.Row,
  WeekLabel.Row,
];

/** The timetable from a date on, again whenever a table it reads changes. */
export const query = SyncQuery.read({
  tables,
  queries: [SyncClient.spaces],
  run: (from: string) => read(from).pipe(Effect.catchTags({ SchemaError: Effect.die })),
});

/** The account's timetable from a date on, such as `2026-11-16`. `None` without a notebook. */
export const reading = Atom.family(
  ({ accountId, from }: { readonly accountId: string; readonly from: string }) =>
    SyncQuery.family(runtime(accountId), query)(from),
);

/**
 * The account's timetable from the Monday of `today`'s week on: one read for the Übersicht, whose free
 * periods need the whole week, and for homework.
 */
export const thisWeek = (accountId: string, today: CivilTime.PlainDate) =>
  reading({
    accountId,
    from: CivilTime.format(CivilTime.addDays(today, 1 - CivilTime.dayOfWeek(today))),
  });

/** One lesson the device holds, or an exam without one, with the timetable from its day on. */
export interface Held {
  readonly reading: Reading;
  /** With the other half of its double period, as the card shows it (`Timetable.blocks`). */
  readonly lesson: AgendaItem.Source;
}

/** The entry `id` and the timetable from its day on, `None` once it is gone or not chosen. */
const readLesson = Effect.fn("TimetableState.readLesson")(function* (id: string) {
  const db = yield* DeviceDatabase.make;

  const [lessonRow] = yield* Effect.flatMap(
    db.select().from(Device.Lesson).where(eq(Device.Lesson.id, id)),
    decode.lesson,
  );

  const [examRow] = yield* Effect.flatMap(
    db.select().from(Device.Exam).where(eq(Device.Exam.id, id)),
    decode.exam,
  );

  const row = lessonRow ?? examRow;

  if (row === undefined) return Option.none<Held>();

  const held = yield* read(CivilTime.format(row.date));

  return Option.flatMap(held, (reading) =>
    Arr.findFirst(Timetable.blocks(reading.plan.lessons), (lesson) => lesson.id === id).pipe(
      Option.orElse(() =>
        Arr.findFirst(
          [...reading.plan.lessons, ...(reading.plan.exams ?? [])],
          (lesson) => lesson.id === id,
        ),
      ),
      Option.map((lesson) => ({ reading, lesson })),
    ),
  );
});

/** One lesson by its id, again whenever a table it reads changes. */
export const lessonQuery = SyncQuery.read({
  tables,
  queries: [SyncClient.spaces],
  run: (id: string) => readLesson(id).pipe(Effect.catchTags({ SchemaError: Effect.die })),
});

/** The account's lesson by its id, as the lesson sheet shows it. */
export const lesson = Atom.family(
  ({ accountId, id }: { readonly accountId: string; readonly id: string }) =>
    SyncQuery.family(runtime(accountId), lessonQuery)(id),
);
