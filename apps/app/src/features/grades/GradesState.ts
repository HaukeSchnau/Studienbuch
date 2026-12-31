import {
  type CivilTime,
  Closure,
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
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Struct from "effect/Struct";

import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { Drafts } from "../../infra/runtime/Drafts.ts";
import { Kept } from "../../infra/runtime/Kept.ts";
import { Schema as Device } from "../../infra/sqlite/Schema.ts";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { Versions } from "../replaced/Versions.ts";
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
  /** The refused grade changes, oldest first. */
  readonly refusals: ReadonlyArray<Outbox.Rejected>;
  /** The versions this device replaced unseen, oldest first. */
  readonly replaced: ReadonlyArray<Versions.Version<Grade.Row>>;
}

const decode = {
  notebook: DeviceSchema.decodeView(Notebook.Row),
  school: DeviceSchema.decodeView(School.Row),
  course: DeviceSchema.decodeView(Course.Row),
  subject: DeviceSchema.decodeView(Subject.Row),
  term: DeviceSchema.decodeView(Term.Row),
  closure: DeviceSchema.decodeView(Closure.Row),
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
            enteredAt: row.enteredAt,
            scale: row.scale,
            waiting: waiting.has(row.id),
          },
        ]
      : [],
  );

  const terms = inSchool(yield* Effect.flatMap(db.select().from(Device.Term), decode.term)).map(
    (row) => ({ id: row.id, row: Struct.omit(row, ["space", "id"]) }),
  );

  const closures = inSchool(
    yield* Effect.flatMap(db.select().from(Device.Closure), decode.closure),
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
  const replaced = yield* Versions.of(Grade.Row);

  return Option.some<Reading>({
    notebook: Notebook.Id.make(notebook.id),
    settings: school ?? {},
    terms,
    closures,
    enrollments,
    kept,
    carried: Enrollment.carried(CourseHistory.taken(enrollments, kept), terms, offerings),
    offerings,
    lastRead: Enrollment.lastRead(school, status),
    grades,
    exams,
    examSubjects: ExamSubjects.bySubject(examSubjects),
    examResults: ExamSubjects.results(examSubjects),
    refusals,
    replaced,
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
            short: Option.match(subject, {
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
    Closure.Row,
    CourseOffering.Row,
    ImportStatus.Row,
    Enrollment.Row,
    CourseHistory.Row,
    Grade.Row,
    Exam.Row,
    ExamSubjects.Row,
  ],
  queries: [SyncClient.refusals, SyncClient.replaced],
  run: () => read.pipe(Effect.catchTags({ SchemaError: Effect.die })),
});

/** The notebook's grades, again whenever a table it reads changes. `None` without a notebook. */
export const reading = Atom.family((accountId: string) =>
  SyncQuery.family(runtime(accountId), query)(),
);

/** What every Noten screen shows: the device's status, today and the notebook's grades. */
export interface Screen extends DeviceStatus.Status {
  readonly today: CivilTime.PlainDate;
  /** `None` when the account has no notebook. */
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
    : { ...held, kept: [], grades: [], refusals: [], replaced: [] };

/**
 * The device's status, today at the school and what the screens show of the notebook. `None` until all
 * of it is read, or a screen would say for a moment that there are no courses. Compared by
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
      reading: Option.map(held.value, (value) => shown(value, device)),
    });
  }).pipe(Atom.withEquality(Equal.equals)),
);

const draftKey = (key: string) => `${Drafts.forms.grade}${key}`;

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

/** Whether the form of a press is still open (`useIsOpen`), so it shows a refusal itself. */
interface FromForm {
  readonly open: () => boolean;
}

/** For `SyncClient.CallOptions`: a note that came in since the student saw these goes on a card. */
const seenOf = (space: Notebook.Id, grades: ReadonlyArray<GradeInput.Seen>) =>
  grades.map(({ id, note }) => ({ space, table: Grade.Row.name, id, row: { note: note ?? null } }));

/** A save from the sheet: a new grade, or the fields an edit changed. */
export type Save = Data.TaggedEnum<{
  Create: {
    readonly notebook: Notebook.Id;
    /** A random UUIDv4, which `Grade.Id` explains. */
    readonly id: string;
    readonly courseId: string;
    readonly termId: string;
    readonly valid: GradeInput.Valid;
    /** The scale the sheet showed. */
    readonly scale: GradeRules.Graded;
    /** The grades of the same day and kind that the student chose to replace, as the sheet showed them. */
    readonly replaces: ReadonlyArray<GradeInput.Seen>;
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

const isGone = Schema.is(Grade.NotFound);

/**
 * What the sheet does after a save: close (`Done`), or stay open with what the student picked
 * after the press (`Kept`). A new grade's sheet closes either way, since saving it again would add
 * the grade twice. The draft keeps only what was picked since (`GradeInput.typedSince`). A sheet
 * still open whose save was refused and has a card (`Filed`) closes, onto the page that shows it.
 */
export type Saved = Data.TaggedEnum<{ Done: {}; Kept: {}; Filed: {} }>;

export const Saved = Data.taggedEnum<Saved>();

/**
 * Saves the sheet on this device at once; the engine sends it later. It runs in the engine's scope
 * like every write here, so a sheet that closes right after the press neither loses the grade nor
 * leaves its draft behind. Refused once the sheet has gone, the change has a card, so its draft goes
 * as if it were saved.
 */
export const save = Atom.family((accountId: string) =>
  runtime(accountId).fn<{ readonly save: Save; readonly draft: string } & FromForm>()(
    ({ save, draft: key, open }, { registry }) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;

        const saved = yield* save._tag === "Create"
          ? sync
              .mutateOrFile(
                Grade.enter,
                {
                  notebook: save.notebook,
                  id: Grade.Id.make(save.id),
                  courseId: Course.Id.make(save.courseId),
                  termId: Term.Id.make(save.termId),
                  ...save.valid,
                  scale: save.scale,
                  enteredAt: yield* DateTime.now,
                  replaces: save.replaces.map(({ id }) => Grade.Id.make(id)),
                },
                { open, entry: save.id, seen: seenOf(save.notebook, save.replaces) },
              )
              .pipe(Effect.mapError(unsaved))
          : sync
              .mutateOrFile(
                Grade.update,
                {
                  notebook: save.notebook,
                  id: Grade.Id.make(save.id),
                  ...GradeInput.changes(save.valid, save.current, save.touched),
                },
                // Its sheet turns into a notice and drops the draft, so only a card can keep it.
                { open: (refused) => !isGone(refused) && open() },
              )
              .pipe(Effect.mapError(unsaved));

        const typed = Option.match(AsyncResult.value(registry.get(draft({ accountId, key }))), {
          onNone: (): GradeInput.Draft => ({}),
          onSome: (now) => GradeInput.typedSince(save.touched, now, Option.isSome(saved)),
        });

        const picked = Object.keys(typed).length > 0;

        if (picked) registry.set(draft({ accountId, key }), typed);
        else yield* draft({ accountId, key }).drop(registry);

        if (Option.isNone(saved)) return Saved.Filed();

        return picked && save._tag === "Update" ? Saved.Kept() : Saved.Done();
      }).pipe(AccountEngine.inEngineScope),
  ),
);

/**
 * Makes the course's subject one of P1 to P5, or none with `null`, on this device at once. The
 * course's page has no form to show a refusal in, so one is filed for its card.
 */
export const markExamSubject = Atom.family((accountId: string) =>
  runtime(accountId).fn<{
    readonly notebook: Notebook.Id;
    readonly subjectId: string;
    readonly examSubject: GradeRules.ExamSubject | null;
  }>()(({ notebook, subjectId, examSubject }) =>
    Effect.flatMap(SyncClient.Service, (sync) =>
      sync.mutateOrFile(
        ExamSubjects.choose,
        { notebook, subjectId: Subject.Id.make(subjectId), examSubject },
        { open: () => false, entry: subjectId },
      ),
    ).pipe(AccountEngine.inEngineScope),
  ),
);

/** Enters the Abitur exam result of a Prüfungsfach, or removes it with `null`, on this device at once. */
export const enterExamResult = Atom.family((accountId: string) =>
  runtime(accountId).fn<
    {
      readonly notebook: Notebook.Id;
      readonly subjectId: string;
      readonly points: number | null;
    } & FromForm
  >()(({ notebook, subjectId, points, open }) =>
    Effect.flatMap(SyncClient.Service, (sync) =>
      sync.mutateOrFile(
        ExamSubjects.enterResult,
        { notebook, subjectId: Subject.Id.make(subjectId), points },
        { open, entry: subjectId },
      ),
    ).pipe(Effect.mapError(unsaved), AccountEngine.inEngineScope),
  ),
);

/**
 * Hands what was begun in the sheet without a course to `courseId`. Where that course's own sheet holds
 * something begun, it waits: one would replace the other's topic without a word.
 */
export const adopt = Atom.family((accountId: string) =>
  runtime(accountId).fn<{ readonly courseId: string; readonly termId: string }>()(
    ({ courseId, termId }, { registry }) =>
      Effect.gen(function* () {
        const at = (course: string | undefined) =>
          draft({ accountId, key: GradeInput.draftKey(undefined, course, termId) });

        const loose = at(undefined);
        const { course: _, ...begun } = yield* AtomRegistry.getResult(registry, loose);
        const own = at(courseId);

        if (!GradeInput.isEmpty(yield* AtomRegistry.getResult(registry, own))) return;

        yield* own.put(registry, begun);
        yield* loose.drop(registry);
      }).pipe(AccountEngine.inEngineScope),
  ),
);

/** "Abbrechen": drops the sheet's draft. */
export const discard = Atom.family((accountId: string) =>
  runtime(accountId).fn<string>()((key, { registry }) =>
    AccountEngine.inEngineScope(draft({ accountId, key }).drop(registry)),
  ),
);

/**
 * Deletes a grade on this device at once, and its edit's draft; the engine sends it later, and keeps
 * a note that came in after the question on a card. A grade that stays, as its delete was refused,
 * keeps the draft.
 */
export const remove = Atom.family((accountId: string) =>
  runtime(accountId).fn<
    {
      readonly notebook: Notebook.Id;
      /** The grade as the sheet had it when the student was asked. */
      readonly seen: GradeInput.Seen;
    } & FromForm
  >()(({ notebook, seen, open }, { registry }) =>
    Effect.flatMap(SyncClient.Service, (sync) =>
      sync.mutateOrFile(
        Grade.delete,
        { notebook, id: Grade.Id.make(seen.id) },
        { open, entry: seen.id, seen: seenOf(notebook, [seen]) },
      ),
    ).pipe(
      Effect.mapError(unsaved),
      Effect.flatMap((deleted) =>
        Option.isSome(deleted) ? draft({ accountId, key: seen.id }).drop(registry) : Effect.void,
      ),
      AccountEngine.inEngineScope,
    ),
  ),
);
