import {
  type CivilTime,
  Course,
  CourseHistory,
  CourseOffering,
  Enrollment,
  Exam,
  ExamSubjects,
  Grade,
  type GradeRules,
  ImportStatus,
  Notebook,
  School,
  Studienbuch,
  Subject,
  Term,
} from "@stu/core";
import { SubjectMark } from "@stu/domain-ui/subject/SubjectMark";
import { Sync } from "@stu/sync";
import { DeviceDatabase, DeviceSchema, type Outbox, SyncClient, SyncQuery } from "@stu/sync/client";
import * as Arr from "effect/Array";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Struct from "effect/Struct";

import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { Kept } from "../../infra/runtime/Kept.ts";
import { Schema as Device } from "../../infra/sqlite/Schema.ts";
import { DraftBase } from "../../ui/DraftBase.ts";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import type { Gradebook } from "./Gradebook.ts";
import { GradeInput } from "./GradeInput.ts";

// The notebook's grades as atoms for the Noten screens, on the account's engine: the grades with
// their terms and courses, which of them wait for the server, the refused changes, the sheet's
// drafts, and the writes.

export * as GradesState from "./GradesState.ts";

// The drafts live in the account's own database, as homework's do.
const runtime = Atom.family((accountId: string) =>
  Atom.runtime(KeyValueStore.layerSql().pipe(Layer.provideMerge(AccountEngine.app(accountId)))),
);

/** What the device holds of the notebook's grades. */
export interface Reading extends Gradebook.Source {
  readonly notebook: Notebook.Id;
  /** The grade changes the server refused, oldest first. */
  readonly refusals: ReadonlyArray<Outbox.Rejected>;
}

const decode = {
  notebook: DeviceSchema.decodeView(Notebook.Row),
  school: DeviceSchema.decodeView(School.Row),
  course: DeviceSchema.decodeView(Course.Row),
  subject: DeviceSchema.decodeView(Subject.Row),
  term: DeviceSchema.decodeView(Term.Row),
  offering: DeviceSchema.decodeView(CourseOffering.Row),
  status: DeviceSchema.decodeView(ImportStatus.Row),
  enrollment: DeviceSchema.decodeView(Enrollment.Row),
  history: DeviceSchema.decodeView(CourseHistory.Row),
  grade: DeviceSchema.decodeView(Grade.Row),
  exam: DeviceSchema.decodeView(Exam.Row),
  examSubjects: DeviceSchema.decodeView(ExamSubjects.Row),
  pending: Schema.decodeUnknownEffect(
    Schema.Array(Schema.Struct({ space: Schema.String, tbl: Schema.String, id: Schema.String })),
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

  const school = inSchool(
    yield* Effect.flatMap(db.select().from(Device.School), decode.school),
  ).find((row) => row.id === notebook.schoolId);

  const subjects = new Map(
    inSchool(yield* Effect.flatMap(db.select().from(Device.Subject), decode.subject)).map((row) => [
      row.id,
      row,
    ]),
  );

  const courses = inSchool(yield* Effect.flatMap(db.select().from(Device.Course), decode.course));

  const pending = yield* Effect.flatMap(
    sql`select space, tbl, id from pending_row where space = ${notebook.id}`,
    decode.pending,
  );

  const waiting = new Set(pending.flatMap((row) => (row.tbl === Grade.Row.name ? [row.id] : [])));

  // By id, as the view lists waiting rows first, and a row the server confirmed would move.
  const grades = (yield* Effect.flatMap(
    db.select().from(Device.Grade).orderBy(Device.Grade.id),
    decode.grade,
  )).flatMap((row): ReadonlyArray<Gradebook.Stored> =>
    row.space === notebook.id
      ? [
          {
            id: row.id,
            courseId: row.courseId,
            termId: row.termId,
            kind: row.kind,
            value: row.value,
            date: row.date,
            note: row.note,
            endOfTerm: row.endOfTerm === true,
            scale: row.scale,
            waiting: waiting.has(row.id),
          },
        ]
      : [],
  );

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

  const offerings = inSchool(
    yield* Effect.flatMap(db.select().from(Device.CourseOffering), decode.offering),
  );

  const status = Arr.findFirst(
    inSchool(yield* Effect.flatMap(db.select().from(Device.ImportStatus), decode.status)),
    (row) => row.id === notebook.schoolId,
  );

  // The device holds the Course spaces of every course the notebook ever chose, and no other.
  const exams = yield* Effect.flatMap(db.select().from(Device.Exam), decode.exam);

  const examSubjects = (yield* Effect.flatMap(
    db.select().from(Device.ExamSubjects),
    decode.examSubjects,
  )).find(
    (row) => row.space === notebook.id && row.id === Sync.idIn(ExamSubjects.Row, notebook.id),
  );

  const refusals = (yield* SyncClient.refusals.run()).filter(Studienbuch.shownIn("grades"));

  return Option.some<Reading>({
    notebook: Notebook.Id.make(notebook.id),
    settings: school ?? {},
    terms,
    enrollments,
    kept,
    offerings,
    lastRead: Enrollment.lastRead(school, status),
    grades,
    exams,
    examSubjects: ExamSubjects.bySubject(examSubjects),
    examResults: ExamSubjects.results(examSubjects),
    refusals,
    courses: new Map(
      courses.map((course) => {
        const subject = Option.fromNullishOr(subjects.get(course.subjectId ?? ""));

        return [
          course.id,
          {
            id: course.id,
            subjectId: course.subjectId,
            kind: Option.flatMap(subject, Subject.kindOf),
            ...SubjectMark.named(course.name, subject),
          },
        ];
      }),
    ),
  });
});

/**
 * The notebook's grades, which `reading` keeps current. The engine invalidates a table whenever its
 * rows in `pending_row` change, so `Grade` covers which of them wait.
 */
const query = SyncQuery.read({
  tables: [
    Notebook.Row,
    School.Row,
    Course.Row,
    Subject.Row,
    Term.Row,
    CourseOffering.Row,
    ImportStatus.Row,
    Enrollment.Row,
    CourseHistory.Row,
    Grade.Row,
    Exam.Row,
    ExamSubjects.Row,
  ],
  queries: [SyncClient.refusals],
  run: () => read.pipe(Effect.catchTags({ SchemaError: Effect.die })),
});

/** The notebook's grades, again whenever a table it reads changes. `None` without a notebook. */
export const reading = Atom.family((accountId: string) =>
  SyncQuery.family(runtime(accountId), query)(),
);

/** What every Noten screen shows: the device's status, today and the notebook's grades. */
export interface Screen extends DeviceStatus.Status {
  readonly today: CivilTime.PlainDate;
  /** `None` until the device has read the notebook, or when the account has none. */
  readonly reading: Option.Option<Reading>;
}

/**
 * What the screens show of `held`. Without the notebook's key, none of its grades, refused changes
 * and history: the device may still hold them decrypted from before it locked. A grade's waiting
 * marker shows only offline, as homework's does: online, a change settles within a second.
 */
const shown = (
  held: Reading,
  device: Pick<DeviceStatus.Status, "readable" | "disconnected">,
): Reading =>
  device.readable
    ? {
        ...held,
        grades: held.grades.map((each) =>
          each.waiting && !device.disconnected ? { ...each, waiting: false } : each,
        ),
      }
    : { ...held, kept: [], grades: [], refusals: [] };

/**
 * The device's status, today at the school and what the screens show of the notebook. Compared by
 * value, so the server confirming a save, which only ends its wait, draws nothing again online.
 */
export const screen = Atom.family((accountId: string) =>
  Atom.make((get): Option.Option<Screen> => {
    const held = get(reading(accountId)).pipe(AsyncResult.value, Option.flatten);
    const today = get(DeviceStatus.today(accountId));

    if (Option.isNone(today)) return Option.none();

    const device = get(DeviceStatus.status(accountId));

    return Option.some({
      ...device,
      today: today.value,
      reading: Option.map(held, (value) => shown(value, device)),
    });
  }).pipe(Atom.withEquality(Equal.equals)),
);

/** "Nochmal versuchen": runs a refused change again from its stored arguments. */
export const redo = Atom.family((accountId: string) =>
  runtime(accountId).fn<Outbox.Rejected>()((rejected) =>
    Effect.flatMap(SyncClient.Service, (sync) => sync.redo(rejected)).pipe(
      AccountEngine.inEngineScope,
    ),
  ),
);

/** "Verwerfen": lets a refused change go. */
export const dismiss = Atom.family((accountId: string) =>
  runtime(accountId).fn<Outbox.Rejected>()((rejected) =>
    Effect.flatMap(SyncClient.Service, (sync) => sync.dismiss(rejected)).pipe(
      AccountEngine.inEngineScope,
    ),
  ),
);

const draftKey = (key: string) => `grade-touched-${key}`;

/** What the student touched in the sheet under its `GradeInput.draftKey`, kept across a restart. */
export const draft = Atom.family(
  ({ accountId, key }: { readonly accountId: string; readonly key: string }) =>
    Kept.atom({
      runtime: runtime(accountId),
      key: draftKey(key),
      schema: GradeInput.Draft,
      empty: {},
    }),
);

/** A save from the sheet: a new grade, or the fields an edit changed. */
export type Save = Data.TaggedEnum<{
  Create: {
    readonly notebook: Notebook.Id;
    /** A random UUIDv4, which `Grade.Id` explains. */
    readonly id: string;
    readonly courseId: string;
    readonly termId: string;
    readonly valid: GradeInput.Valid;
    /** The draft as it was at the press. */
    readonly touched: GradeInput.Draft;
  };
  Update: {
    readonly notebook: Notebook.Id;
    readonly id: string;
    readonly valid: GradeInput.Valid;
    readonly current: GradeInput.Current;
    readonly touched: GradeInput.Draft;
  };
}>;

export const Save = Data.taggedEnum<Save>();

/**
 * This device refused a save or a delete itself, as when the course left the term's course choice
 * on another device a moment before. `reason` is the refusal's tag.
 */
export class Unsaved extends Schema.TaggedError<Unsaved, { readonly brand: unique symbol }>()(
  "GradesState.Unsaved",
  { reason: Schema.String },
) {}

const unsaved = (refused: { readonly _tag: string }) => Unsaved.make({ reason: refused._tag });

/**
 * What the sheet does after a save: close (`Done`), or stay open with what the student picked
 * after the press (`Kept`). A new grade's sheet closes either way, since saving it again would add
 * the grade twice; its draft then goes only if nothing changed since the press.
 */
export type Saved = Data.TaggedEnum<{ Done: {}; Kept: {} }>;

export const Saved = Data.taggedEnum<Saved>();

/**
 * Saves the sheet on this device at once; the engine sends it later. It runs in the engine's scope
 * like every write here, so a sheet that closes right after the press neither loses the grade nor
 * leaves its draft behind.
 */
export const save = Atom.family((accountId: string) =>
  runtime(accountId).fn<{ readonly save: Save; readonly draft: string }>()(
    ({ save, draft: key }, { registry }) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;

        yield* save._tag === "Create"
          ? sync
              .mutate(Grade.record, {
                notebook: save.notebook,
                id: Grade.Id.make(save.id),
                courseId: Course.Id.make(save.courseId),
                termId: Term.Id.make(save.termId),
                ...save.valid,
              })
              .pipe(Effect.mapError(unsaved))
          : sync
              .mutate(Grade.update, {
                notebook: save.notebook,
                id: Grade.Id.make(save.id),
                ...GradeInput.changes(save.valid, save.current, save.touched),
              })
              .pipe(Effect.mapError(unsaved));

        const now = AsyncResult.value(registry.get(draft({ accountId, key })));

        const changed = Option.exists(
          now,
          (each) => !GradeInput.unchangedSince(save.touched, each),
        );

        if (changed && save._tag === "Update") {
          // The saved note is the student's own now, not another device's.
          Option.map(now, (each) =>
            registry.set(draft({ accountId, key }), {
              ...each,
              ...DraftBase.since(save.touched, each, each),
            }),
          );

          return Saved.Kept();
        }

        if (!changed) yield* dropDraft(accountId, key, registry);

        return Saved.Done();
      }).pipe(AccountEngine.inEngineScope),
  ),
);

/** Makes the course's subject one of P1 to P5, or none with `null`, on this device at once. */
export const markExamSubject = Atom.family((accountId: string) =>
  runtime(accountId).fn<{
    readonly notebook: Notebook.Id;
    readonly subjectId: string;
    readonly examSubject: GradeRules.ExamSubject | null;
  }>()(({ notebook, subjectId, examSubject }) =>
    Effect.flatMap(SyncClient.Service, (sync) =>
      sync.mutate(ExamSubjects.choose, {
        notebook,
        subjectId: Subject.Id.make(subjectId),
        examSubject,
      }),
    ).pipe(Effect.mapError(unsaved), AccountEngine.inEngineScope),
  ),
);

/** Enters the Abitur exam result of a Prüfungsfach, or removes it with `null`, on this device at once. */
export const enterExamResult = Atom.family((accountId: string) =>
  runtime(accountId).fn<{
    readonly notebook: Notebook.Id;
    readonly subjectId: string;
    readonly points: number | null;
  }>()(({ notebook, subjectId, points }) =>
    Effect.flatMap(SyncClient.Service, (sync) =>
      sync.mutate(ExamSubjects.enterResult, {
        notebook,
        subjectId: Subject.Id.make(subjectId),
        points,
      }),
    ).pipe(Effect.mapError(unsaved), AccountEngine.inEngineScope),
  ),
);

/** "Abbrechen": drops the sheet's draft. */
export const discard = Atom.family((accountId: string) =>
  runtime(accountId).fn<string>()((key, { registry }) =>
    AccountEngine.inEngineScope(dropDraft(accountId, key, registry)),
  ),
);

// From the store itself, not through the draft atom, which writes through an atom of its own that
// the sheet closing right after would interrupt (as homework's sheet does).
const dropDraft = (accountId: string, key: string, registry: AtomRegistry.AtomRegistry) =>
  Effect.sync(() => registry.set(draft({ accountId, key }), {})).pipe(
    Effect.andThen(KeyValueStore.KeyValueStore),
    Effect.flatMap((store) => store.remove(draftKey(key))),
    Effect.ignore,
  );

/** Deletes a grade on this device at once, and its edit's draft; the engine sends it later. */
export const remove = Atom.family((accountId: string) =>
  runtime(accountId).fn<{ readonly notebook: Notebook.Id; readonly id: string }>()(
    ({ notebook, id }, { registry }) =>
      Effect.flatMap(SyncClient.Service, (sync) =>
        sync.mutate(Grade.delete, { notebook, id: Grade.Id.make(id) }),
      ).pipe(
        Effect.mapError(unsaved),
        Effect.andThen(dropDraft(accountId, id, registry)),
        AccountEngine.inEngineScope,
      ),
  ),
);
