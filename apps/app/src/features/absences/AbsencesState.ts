import { useAtomValue } from "@effect/atom-react";
import {
  Absence,
  CivilTime,
  Course,
  CourseHistory,
  CourseOffering,
  Enrollment,
  Notebook,
  NotebookProfile,
  School,
  type Signature,
  Studienbuch,
  Subject,
  Term,
  Timetable,
} from "@stu/core";
import type { MissedExam } from "@stu/domain-ui/absence/MissedExamSheet";
import type { Pickable } from "@stu/domain-ui/calendar/Pickable";
import { SubjectMark } from "@stu/domain-ui/subject/SubjectMark";
import { DeviceDatabase, DeviceSchema, type Outbox, SyncClient, SyncQuery } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Struct from "effect/Struct";

import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { Kept } from "../../infra/runtime/Kept.ts";
import { Schema as Device } from "../../infra/sqlite/Schema.ts";
import { DraftBase } from "../../ui/DraftBase.ts";
import { CarriedCourses } from "../course-history/CarriedCourses.ts";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { Versions } from "../replaced/Versions.ts";
import { TimetableState } from "../school-timetable/TimetableState.ts";
import { AbsenceBook } from "./AbsenceBook.ts";
import { AbsenceInput } from "./AbsenceInput.ts";

// The notebook's absences as atoms for the Fehlzeiten screens and the Übersicht's card, on the
// account's engine: the absences with their terms and courses, which of them wait for the server,
// the refused changes, the sheet's draft, and the writes.

export * as AbsencesState from "./AbsencesState.ts";

// The draft lives in the account's own database, as homework's and grades' do.
const runtime = Atom.family((accountId: string) =>
  Atom.runtime(KeyValueStore.layerSql().pipe(Layer.provideMerge(AccountEngine.app(accountId)))),
);

/** What the device holds of the notebook's absences. */
export interface Reading extends AbsenceBook.Source {
  readonly notebook: Notebook.Id;
  /** The absence changes the server or this device refused, oldest first. */
  readonly refusals: ReadonlyArray<Outbox.Rejected>;
  /** The versions this device replaced unseen, oldest first. */
  readonly replaced: ReadonlyArray<Versions.Version<Absence.Row>>;
  /** The notebook's copies of its Kurswahlen, which `CourseHistory.takenBy` falls back to. */
  readonly kept: ReadonlyArray<CourseHistory.Kept>;
  /** The courses of a Halbjahr without a Kurswahl (`Enrollment.carried`). */
  readonly carried: ReadonlyArray<Enrollment.Row>;
  readonly looks: AbsenceBook.Desk["looks"];
}

const decode = {
  notebook: DeviceSchema.decodeView(Notebook.Row),
  profile: DeviceSchema.decodeView(NotebookProfile.Row),
  school: DeviceSchema.decodeView(School.Row),
  course: DeviceSchema.decodeView(Course.Row),
  subject: DeviceSchema.decodeView(Subject.Row),
  term: DeviceSchema.decodeView(Term.Row),
  enrollment: DeviceSchema.decodeView(Enrollment.Row),
  history: DeviceSchema.decodeView(CourseHistory.Row),
  absence: DeviceSchema.decodeView(Absence.Row),
  pending: Schema.decodeUnknownEffect(
    Schema.Array(Schema.Struct({ tbl: Schema.String, id: Schema.String })),
  ),
};

/** The device holds a handful of rows per table here, so each is read whole and picked in memory. */
const read = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const db = yield* DeviceDatabase.make;
  const [notebook] = yield* Effect.flatMap(db.select().from(Device.Notebook), decode.notebook);

  if (notebook === undefined) return Option.none<Reading>();

  const inSchool = <A extends { readonly space: string }>(rows: ReadonlyArray<A>) =>
    rows.filter((row) => row.space === notebook.schoolId);

  const subjects = new Map(
    inSchool(yield* Effect.flatMap(db.select().from(Device.Subject), decode.subject)).map((row) => [
      row.id,
      row,
    ]),
  );

  const courses = inSchool(yield* Effect.flatMap(db.select().from(Device.Course), decode.course));

  const pending = yield* Effect.flatMap(
    sql`select tbl, id from pending_row where space = ${notebook.id}`,
    decode.pending,
  );

  const waiting = new Set(pending.flatMap((row) => (row.tbl === Absence.Row.name ? [row.id] : [])));

  // By id, as the view lists waiting rows first, and a row the server confirmed would move.
  const absences = (yield* Effect.flatMap(
    db.select().from(Device.Absence).orderBy(Device.Absence.id),
    decode.absence,
  ))
    .filter((row) => row.space === notebook.id)
    .map((row) => ({ ...Struct.omit(row, ["space"]), waiting: waiting.has(row.id) }));

  const terms = inSchool(yield* Effect.flatMap(db.select().from(Device.Term), decode.term)).map(
    (row) => ({ id: row.id, row: Struct.omit(row, ["space", "id"]) }),
  );

  const enrollments = (yield* Effect.flatMap(
    db.select().from(Device.Enrollment),
    decode.enrollment,
  )).filter((row) => row.space === notebook.id);

  const kept = (yield* Effect.flatMap(db.select().from(Device.CourseHistory), decode.history))
    .filter((row) => row.space === notebook.id)
    .flatMap((row) => row.enrollments);

  const profiles = yield* Effect.flatMap(db.select().from(Device.NotebookProfile), decode.profile);

  const [school] = inSchool(yield* Effect.flatMap(db.select().from(Device.School), decode.school));

  const refusals = (yield* SyncClient.refusals.run()).filter(Studienbuch.shownIn("absences"));
  const replaced = yield* Versions.of(Absence.Row);

  return Option.some<Reading>({
    notebook: Notebook.Id.make(notebook.id),
    terms,
    enrollments,
    kept,
    carried: yield* CarriedCourses.read({
      schoolId: notebook.schoolId,
      chosen: CourseHistory.taken(enrollments, kept),
      terms,
    }),
    absences,
    // A minor until the student says otherwise, as the onboarding's answer starts.
    ofAge: profiles.find((row) => row.space === notebook.id)?.adult ?? false,
    school: school ?? {},
    refusals,
    replaced,
    courses: new Map(
      courses.map((course) => [
        course.id,
        SubjectMark.named(course.name, Option.fromNullishOr(subjects.get(course.subjectId ?? "")))
          .subject,
      ]),
    ),
    codes: new Map(courses.map((course) => [course.id, course.name])),
    looks: new Map(
      courses.map((course) => {
        const subject = Option.fromNullishOr(subjects.get(course.subjectId ?? ""));

        return [
          course.id,
          {
            mark: SubjectMark.named(course.name, subject).mark,
            brief: Option.match(subject, {
              onNone: () => course.name,
              onSome: SubjectMark.short,
            }),
          },
        ];
      }),
    ),
  });
});

/**
 * The notebook's absences, which `reading` keeps current. The engine invalidates a table whenever
 * its rows in `pending_row` change, so `Absence` covers which of them wait.
 */
const query = SyncQuery.read({
  tables: [
    Notebook.Row,
    School.Row,
    Course.Row,
    Subject.Row,
    Term.Row,
    Enrollment.Row,
    CourseOffering.Row,
    CourseHistory.Row,
    NotebookProfile.Row,
    Absence.Row,
  ],
  queries: [SyncClient.refusals, SyncClient.replaced],
  run: () => read.pipe(Effect.catchTags({ SchemaError: Effect.die })),
});

/** The notebook's absences, again whenever a table it reads changes. `None` without a notebook. */
export const reading = Atom.family((accountId: string) =>
  SyncQuery.family(runtime(accountId), query)(),
);

/** What every Fehlzeiten screen shows: the device's status, today and the notebook's absences. */
export interface Screen extends DeviceStatus.Status {
  readonly today: CivilTime.PlainDate;
  /** `None` when the account has no notebook. */
  readonly reading: Option.Option<Reading>;
}

/**
 * What the screens show of `held`. Without the notebook's key, no absences or refused changes (the
 * device may hold them decrypted from before it locked). With it, the courses taken by `today`
 * (`CourseHistory.takenBy`). A waiting marker shows only offline, as homework's does: online, a
 * change settles within a second.
 */
export const shown = (
  held: Reading,
  device: Pick<DeviceStatus.Status, "readable" | "disconnected">,
  today: CivilTime.PlainDate,
): Reading =>
  device.readable
    ? {
        ...held,
        enrollments: CourseHistory.takenBy(held, today, held.absences),
        absences: held.absences.map((each) =>
          each.waiting && !device.disconnected ? { ...each, waiting: false } : each,
        ),
      }
    : { ...held, absences: [], refusals: [], replaced: [] };

/**
 * The device's status, today at the school and what the screens show of the notebook. `None` until all
 * of it is read, or a screen would say for a moment that nothing is open. Compared by
 * value, so the server confirming a save, which only ends its wait, draws nothing again online.
 */
export const screen = Atom.family((accountId: string) =>
  Atom.make((get): Option.Option<Screen> => {
    const held = AsyncResult.value(get(reading(accountId)));
    const today = get(DeviceStatus.today(accountId));

    if (Option.isNone(today) || Option.isNone(held)) return Option.none();

    const device = get(DeviceStatus.status(accountId));

    return Option.some({
      ...device,
      today: today.value,
      reading: Option.map(held.value, (value) => shown(value, device, today.value)),
    });
  }).pipe(Atom.withEquality(Equal.equals)),
);

const teachersSince = (get: Atom.AtomContext, accountId: string, from: CivilTime.PlainDate) =>
  AsyncResult.value(get(TimetableState.reading({ accountId, from: CivilTime.format(from) }))).pipe(
    Option.flatten,
    Option.match({
      onNone: (): AbsenceBook.Desk["teachers"] => new Map(),
      onSome: ({ plan, names }) =>
        new Map(
          [...Timetable.teachers(plan.lessons)].flatMap(([courseId, id]) => {
            const name = names.teachers.get(id);

            return name === undefined ? [] : [[courseId, name] as const];
          }),
        ),
    }),
  );

/**
 * Each course's teacher by name. This week's lessons, which the Übersicht reads anyway, name most. In
 * the holidays and after a Halbjahr they don't, so the older ones the device holds do then.
 */
export const teachers = Atom.family((accountId: string) =>
  Atom.make((get): AbsenceBook.Desk["teachers"] => {
    const held = Option.flatten(AsyncResult.value(get(reading(accountId))));
    const today = get(DeviceStatus.today(accountId));

    if (Option.isNone(held) || Option.isNone(today)) return new Map();

    const open = AbsenceBook.openCourses(held.value);
    const monday = CivilTime.addDays(today.value, 1 - CivilTime.dayOfWeek(today.value));
    const now = teachersSince(get, accountId, monday);

    return [...open].every((courseId) => now.has(courseId))
      ? now
      : new Map([...teachersSince(get, accountId, Timetable.oldestKept(today.value)), ...now]);
  }).pipe(Atom.withEquality(Equal.equals)),
);

/** How many stamps landed since the app started, on any screen (`useStamped`). */
export const landed = Atom.make(0).pipe(Atom.keepAlive);

/**
 * Where in the window the line was whose pencil was tapped on the large slip, so the field on the page
 * above grows from it. That page takes it as it opens.
 */
export const tappedLine = Atom.make<number | undefined>(undefined).pipe(Atom.keepAlive);

/** What the student touched in a term's sheet, kept across a restart. */
export const draft = Atom.family(
  ({ accountId, termId }: { readonly accountId: string; readonly termId: string }) =>
    Kept.atom({
      runtime: runtime(accountId),
      key: AbsenceInput.draftKey(termId),
      schema: AbsenceInput.Draft,
      empty: {},
    }),
);

/** The device's lessons of the terms with a course choice. */
export interface Lessons {
  readonly plan: Option.Option<Timetable.Plan<Timetable.Timed>>;
  /** `AbsenceInput.startDays`. */
  readonly days: Option.Option<Pickable.Days>;
}

/**
 * The device's lessons from the first of `terms` on, which it holds a few weeks back, and the days
 * an absence may start on. `None` until they are read. Where that fails, the device holds none.
 */
export const useLessons = (
  accountId: string,
  terms: ReadonlyArray<AbsenceBook.TermAbsences>,
): Option.Option<Lessons> => {
  const from = terms[0] === undefined ? "" : CivilTime.format(terms[0].dates.start);
  const timetable = useAtomValue(TimetableState.reading({ accountId, from }));

  if (AsyncResult.isInitial(timetable)) return Option.none();

  const plan = AsyncResult.value(timetable).pipe(
    Option.flatten,
    Option.map((held) => held.plan),
  );

  return Option.some({
    plan,
    days: AbsenceInput.startDays(
      terms,
      Option.getOrElse(plan, () => ({ lessons: [], coveredUntil: undefined })),
    ),
  });
};

/**
 * This device refused a save or a signature whose form is open, as when another device noted the
 * same day a moment before. `reason` is the refusal's tag.
 */
export class Unsaved extends Schema.TaggedError<Unsaved, { readonly brand: unique symbol }>()(
  "AbsencesState.Unsaved",
  { reason: Schema.String },
) {}

const unsaved = (refused: { readonly _tag: string }) => Unsaved.make({ reason: refused._tag });

/** A list has no form that could show a refusal, so one is filed for its card. */
const noForm = () => false;

/**
 * Notes the absence on this device at once; the engine sends it later. The draft keeps only what
 * changed since the press, for the next sheet. It runs in the engine's scope like every write here,
 * so a sheet that closes right after the press neither loses the absence nor leaves its draft
 * behind. Refused once the sheet has gone, the change has a card, so its draft goes too.
 */
export const save = Atom.family((accountId: string) =>
  runtime(accountId).fn<{
    readonly notebook: Notebook.Id;
    /** A random UUIDv4, which `Absence.Id` explains. */
    readonly id: string;
    readonly valid: AbsenceInput.Valid;
    /** The draft as it was at the press. */
    readonly touched: AbsenceInput.Draft;
    /** `useIsOpen` of the form. */
    readonly open: () => boolean;
  }>()(({ notebook, id, valid, touched, open }, { registry }) =>
    Effect.gen(function* () {
      const sync = yield* SyncClient.Service;

      yield* sync
        .mutateOrFile(
          Absence.enter,
          { notebook, id: Absence.Id.make(id), ...valid },
          { open, entry: id },
        )
        .pipe(Effect.mapError(unsaved));

      const kept = draft({ accountId, termId: valid.termId });

      const typed = Option.match(AsyncResult.value(registry.get(kept)), {
        onNone: (): AbsenceInput.Draft => ({}),
        onSome: (now) => DraftBase.changedSince(touched, now),
      });

      if (Object.keys(typed).length > 0) registry.set(kept, typed);
      else yield* kept.drop(registry);
    }).pipe(AccountEngine.inEngineScope),
  ),
);

/** "Abbrechen": drops the term's draft. */
export const discard = Atom.family((accountId: string) =>
  runtime(accountId).fn<string>()((termId, { registry }) =>
    AccountEngine.inEngineScope(draft({ accountId, termId }).drop(registry)),
  ),
);

/** What a signature is about: one signer of one absence. */
const signing = (id: string, signer: Absence.Signer) =>
  `${id} ${signer._tag === "Teacher" ? signer.courseId : signer._tag}`;

const isGone = Schema.is(Absence.NotFound);

/** Adds a signer's signature on this device at once; the engine sends it later. */
export const sign = Atom.family((accountId: string) =>
  runtime(accountId).fn<{
    readonly notebook: Notebook.Id;
    readonly id: string;
    readonly signer: Absence.Signer;
    readonly signature: Signature.Drawn;
    /** `useIsOpen` of the page. */
    readonly open: () => boolean;
  }>()(({ notebook, id, signer, signature, open }) =>
    Effect.flatMap(SyncClient.Service, (sync) => {
      const args = { notebook, id: Absence.Id.make(id), signature };

      const filing = {
        // Without its absence the page turns blank and drops the drawing, so only a card can keep it.
        open: (refused: { readonly _tag: string }) => !isGone(refused) && open(),
        entry: signing(id, signer),
      };

      return signer._tag === "ClassTeacher"
        ? sync.mutateOrFile(Absence.classTeacherSign, args, filing)
        : sync.mutateOrFile(Absence.sign, { ...args, signer }, filing);
    }).pipe(Effect.mapError(unsaved), AccountEngine.inEngineScope),
  ),
);

/** Removes a signature on this device at once; the engine sends it later. */
export const unsign = Atom.family((accountId: string) =>
  runtime(accountId).fn<{
    readonly notebook: Notebook.Id;
    readonly id: string;
    readonly signer: Absence.Signer;
    readonly signature: Signature.Id;
  }>()(({ notebook, id, signer, signature }) =>
    Effect.flatMap(SyncClient.Service, (sync) => {
      const args = { notebook, id: Absence.Id.make(id), signature };

      const filing = { open: noForm, entry: signing(id, signer) };

      return signer._tag === "ClassTeacher"
        ? sync.mutateOrFile(Absence.classTeacherUnsign, args, filing)
        : sync.mutateOrFile(Absence.unsign, { ...args, signer }, filing);
    }).pipe(AccountEngine.inEngineScope),
  ),
);

/** Marks a missed exam as sorted out, or as open again, on this device at once. */
export const settleExam = Atom.family((accountId: string) =>
  runtime(accountId).fn<{
    readonly notebook: Notebook.Id;
    readonly exam: Pick<MissedExam, "absence" | "courseId" | "date">;
    readonly settled: boolean;
  }>()(({ notebook, exam: { absence, courseId, date }, settled }) =>
    Effect.flatMap(SyncClient.Service, (sync) =>
      sync.mutateOrFile(
        Absence.settleExam,
        { notebook, id: Absence.Id.make(absence), courseId, date, settled },
        { open: noForm, entry: `${absence} ${courseId} ${CivilTime.format(date)}` },
      ),
    ).pipe(AccountEngine.inEngineScope),
  ),
);

/**
 * Deletes an absence on this device at once; the engine sends it later, and keeps what came in after
 * the question on a card. `seen` is the absence as it was on screen when the student was asked.
 */
export const remove = Atom.family((accountId: string) =>
  runtime(accountId).fn<{
    readonly notebook: Notebook.Id;
    readonly seen: AbsenceBook.Stored;
  }>()(({ notebook, seen }) =>
    Effect.gen(function* () {
      const sync = yield* SyncClient.Service;

      return yield* sync.mutateOrFile(
        Absence.delete,
        { notebook, id: Absence.Id.make(seen.id) },
        {
          open: noForm,
          entry: seen.id,
          seen: [
            {
              space: notebook,
              table: Absence.Row.name,
              id: seen.id,
              row: yield* SyncClient.stored(Absence.Row, seen),
            },
          ],
        },
      );
    }).pipe(AccountEngine.inEngineScope),
  ),
);
