import {
  Absence,
  Course,
  CourseHistory,
  CourseOffering,
  Enrollment,
  ExamSubjects,
  Grade,
  ImportStatus,
  Notebook,
  NotebookProfile,
  School,
  SchoolClass,
  Studienbuch,
  Subject,
  Teacher,
  Term,
} from "@stu/core";
import { Sync } from "@stu/sync";
import { DeviceDatabase, DeviceSchema, SyncClient, SyncQuery } from "@stu/sync/client";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Struct from "effect/Struct";

import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { Drafts } from "../../infra/runtime/Drafts.ts";
import { Kept } from "../../infra/runtime/Kept.ts";
import { Schema as Device } from "../../infra/sqlite/Schema.ts";
import { NextTermPlan } from "../course-history/NextTermPlan.ts";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { Onboarding } from "./Onboarding.ts";

// The first start and Profil's edit as atoms for their screen, on the account's engine: what the
// device holds of the notebook and its school, the answers typed so far, and the writes that
// finish them.

export * as OnboardingState from "./OnboardingState.ts";

// The drafts live in the account's own database, encrypted at rest like every decrypted row
// (ADR 0038). A public computer keeps it in memory, and sign-out deletes it with the account.
const runtime = Atom.family((accountId: string) =>
  Atom.runtime(KeyValueStore.layerSql().pipe(Layer.provideMerge(AccountEngine.app(accountId)))),
);

const decode = {
  notebook: DeviceSchema.decodeView(Notebook.Row),
  profile: DeviceSchema.decodeView(NotebookProfile.Row),
  school: DeviceSchema.decodeView(School.Row),
  status: DeviceSchema.decodeView(ImportStatus.Row),
  term: DeviceSchema.decodeView(Term.Row),
  schoolClass: DeviceSchema.decodeView(SchoolClass.Row),
  offering: DeviceSchema.decodeView(CourseOffering.Row),
  course: DeviceSchema.decodeView(Course.Row),
  subject: DeviceSchema.decodeView(Subject.Row),
  teacher: DeviceSchema.decodeView(Teacher.Row),
  enrollment: DeviceSchema.decodeView(Enrollment.Row),
  history: DeviceSchema.decodeView(CourseHistory.Row),
  examSubjects: DeviceSchema.decodeView(ExamSubjects.Row),
  grade: DeviceSchema.decodeView(Grade.Row),
  absence: DeviceSchema.decodeView(Absence.Row),
  // As the outbox stores a command's arguments: the mutator's JSON codec.
  refused: Schema.decodeUnknownOption(Schema.toCodecJson(Enrollment.set.args)),
};

/** A view's row without the place it's kept, as core's row types have it. */
const fields = <A extends { readonly space: string; readonly id: string }>(row: A) =>
  Struct.omit(row, ["space", "id"]);

/** The device holds a handful of rows per table here, so each is read whole and picked in memory. */
const read = Effect.gen(function* () {
  const db = yield* DeviceDatabase.make;

  const [notebook] = yield* Effect.flatMap(db.select().from(Device.Notebook), decode.notebook);
  const spaces = yield* SyncClient.spaces.run();

  // Until the notebook's and the school's first rows arrived, an answer could only be a guess. So
  // is an account without a notebook before a pull listed its spaces, or while one lists it.
  if (notebook === undefined) {
    const known = yield* SyncClient.listed.run();

    return !known || spaces.some((space) => space.kind === Notebook.Space.name)
      ? waiting
      : noSchool;
  }

  const school = notebook.schoolId;

  if (!spaces.some((space) => space.id === school && space.version !== null)) return waiting;

  // A profile still sealed, as when a sign-in pulled it before its key arrived, may hold a name.
  if (yield* SyncClient.parked(notebook.id, Sync.idIn(NotebookProfile.Row, notebook.id))) {
    return sealed;
  }

  const inSchool = <A extends { readonly space: string }>(rows: ReadonlyArray<A>) =>
    rows.filter((row) => row.space === school);

  const [schoolRow] = inSchool(
    yield* Effect.flatMap(db.select().from(Device.School), decode.school),
  );

  const profile = (yield* Effect.flatMap(
    db.select().from(Device.NotebookProfile),
    decode.profile,
  )).find((row) => row.space === notebook.id);

  const examSubjects = (yield* Effect.flatMap(
    db.select().from(Device.ExamSubjects),
    decode.examSubjects,
  )).find(
    (row) => row.space === notebook.id && row.id === Sync.idIn(ExamSubjects.Row, notebook.id),
  );

  return Onboarding.Held.Ready({
    arriving: spaces.some((space) => space.id === notebook.id && space.arriving),
    student: {
      id: Notebook.Id.make(notebook.id),
      schoolName: schoolRow?.name ?? "",
      profile: { displayName: profile?.displayName, adult: profile?.adult },
      refused: Option.map(
        Arr.findLast(yield* SyncClient.refusals.run(), Studienbuch.shownIn("courseChoice")),
        (each) => ({
          ...each,
          termId: Option.getOrUndefined(
            Option.map(decode.refused(each.args), ({ termId }) => termId),
          ),
        }),
      ),
      examSubjects: ExamSubjects.bySubject(examSubjects),
    },
    school: {
      settings: schoolRow ?? {},
      published:
        inSchool(yield* Effect.flatMap(db.select().from(Device.ImportStatus), decode.status))
          .length > 0,
      terms: inSchool(yield* Effect.flatMap(db.select().from(Device.Term), decode.term)).map(
        (row) => ({ id: row.id, row: fields(row) }),
      ),
      classes: inSchool(
        yield* Effect.flatMap(db.select().from(Device.SchoolClass), decode.schoolClass),
      ).map((row) => ({ ...fields(row), id: SchoolClass.Id.make(row.id) })),
      offerings: inSchool(
        yield* Effect.flatMap(db.select().from(Device.CourseOffering), decode.offering),
      ).map(fields),
      courses: new Map(
        inSchool(yield* Effect.flatMap(db.select().from(Device.Course), decode.course)).map(
          (row) => [row.id, fields(row)],
        ),
      ),
      subjects: new Map(
        inSchool(yield* Effect.flatMap(db.select().from(Device.Subject), decode.subject)).map(
          (row) => [row.id, fields(row)],
        ),
      ),
      teachers: new Map(
        inSchool(yield* Effect.flatMap(db.select().from(Device.Teacher), decode.teacher)).map(
          (row) => [row.id, fields(row)],
        ),
      ),
      enrollments: (yield* Effect.flatMap(
        db.select().from(Device.Enrollment),
        decode.enrollment,
      )).flatMap((row) => (row.space === notebook.id ? [fields(row)] : [])),
      kept: (yield* Effect.flatMap(db.select().from(Device.CourseHistory), decode.history))
        .filter((row) => row.space === notebook.id)
        .flatMap((row) => row.enrollments),
    },
  });
});

const waiting = Onboarding.Held.Waiting({ school: true });

const sealed = Onboarding.Held.Waiting({ school: false });

const noSchool = Onboarding.Held.NoSchool();

/** What the first start needs on every day, which `reading` keeps current. */
export const query = SyncQuery.read({
  tables: [
    Notebook.Row,
    NotebookProfile.Row,
    School.Row,
    ImportStatus.Row,
    Term.Row,
    SchoolClass.Row,
    CourseOffering.Row,
    Course.Row,
    Subject.Row,
    Teacher.Row,
    Enrollment.Row,
    CourseHistory.Row,
    ExamSubjects.Row,
  ],
  queries: [SyncClient.spaces, SyncClient.listed, SyncClient.refusals],
  run: () => read.pipe(Effect.catchTags({ SchemaError: Effect.die })),
});

const held = Atom.family((accountId: string) => SyncQuery.family(runtime(accountId), query)());

/**
 * What the first start needs today at the school, again whenever a table it reads changes and at
 * the school's midnight (`DeviceStatus.today`), so a term's change asks for its courses at once.
 */
export const reading = Atom.family((accountId: string) =>
  Atom.make((get) => {
    // Read before today, so the notebook's reads run beside the school's rather than after it.
    const now = get(held(accountId));
    const ahead = get(NextTermPlan.reading(accountId));
    const today = get(DeviceStatus.today(accountId));

    if (Option.isNone(today) || AsyncResult.isInitial(ahead)) {
      return AsyncResult.initial<Onboarding.Reading>(true);
    }

    return AsyncResult.map(now, (value) =>
      Onboarding.on(
        value,
        today.value,
        Option.getOrElse(AsyncResult.value(ahead), () => NextTermPlan.none),
      ),
    );
  }),
);

/** `Onboarding.ended`, none until the device has read what it takes. */
export const ended = Atom.family((accountId: string) =>
  Atom.make((get) =>
    Option.match(
      Option.all([
        AsyncResult.value(get(held(accountId))),
        AsyncResult.value(get(NextTermPlan.reading(accountId))),
      ]),
      { onNone: () => [], onSome: ([now, ahead]) => Onboarding.ended(now, ahead) },
    ),
  ),
);

/** The answers typed so far. `null` where the student hasn't answered, so the notebook's own shows. */
export const Draft = Schema.Struct({
  step: Schema.NullOr(Schema.Literals(["who", "courses"])),
  name: Schema.NullOr(Schema.String),
  adult: Schema.NullOr(Schema.Boolean),
  gradeLevel: Schema.NullOr(Schema.Int),
  classId: Schema.NullOr(Schema.String),
  chosen: Schema.String.pipe(Schema.Array, Schema.NullOr),
  // How the student passed the Notfallkarte step. Optional, so a draft an older release kept reads.
  card: Schema.optionalKey(Schema.Literals(["declined", "made"])),
  // The term the course answers were given for. Optional, as `card` is.
  termId: Schema.optionalKey(Schema.String),
});

export type Draft = typeof Draft.Type;

export const emptyDraft: Draft = {
  step: null,
  name: null,
  adult: null,
  gradeLevel: null,
  classId: null,
  chosen: null,
};

/**
 * The draft for the snapshot's term, which saves name it. A draft given for another term is stale,
 * as another device may have finished that term: its course answers go, and once the notebook holds
 * a profile, its name and age go too. An unfinished first start keeps those.
 */
export const draftFor = (
  draft: Draft,
  snapshot: Pick<Onboarding.Snapshot, "profile"> & {
    readonly term: Option.Option<{ readonly id: string }>;
  },
): Draft =>
  Option.match(snapshot.term, {
    onNone: () => draft,
    onSome: ({ id }) => {
      if (draft.termId === undefined || draft.termId === id) return { ...draft, termId: id };

      return snapshot.profile.displayName === undefined
        ? { ...draft, step: null, gradeLevel: null, classId: null, chosen: null, termId: id }
        : { ...emptyDraft, termId: id };
    },
  });

const decodeName = Schema.decodeUnknownOption(NotebookProfile.DisplayName);

/** The name in the draft, or else the notebook's. `None` while it can't be saved, as an empty one. */
export const nameOf = (draft: Draft, { profile }: Pick<Onboarding.Snapshot, "profile">) =>
  decodeName((draft.name ?? profile.displayName ?? "").trim());

/** Whether the student answered something in the draft. A page of the app then offers to drop it. */
export const isAnswered = ({ name, adult, gradeLevel, classId, chosen }: Draft): boolean =>
  [name, adult, gradeLevel, classId, chosen].some((each) => each !== null);

const keep = (accountId: string, key: string) =>
  Kept.atom({ runtime: runtime(accountId), key, schema: Draft, empty: emptyDraft });

const kept = (key: string) => Atom.family((accountId: string) => keep(accountId, key));

/** The draft of the first start, kept across a reload or a restart until it finishes. */
export const draft = kept("onboarding-draft");

/**
 * Whether some device finished the steps of today's Halbjahr. `Onboarding.next` alone also says "done"
 * for a moment while a course's lessons arrive, with the student still choosing.
 */
const isFinished = (now: Onboarding.Reading) =>
  now._tag === "Ready" &&
  Onboarding.next(now) === "done" &&
  Option.exists(now.snapshot.term, (term) => Option.isSome(term.enrollment));

/**
 * Empties the first start's draft once another device finished the steps. No step would show it again,
 * and "Abmelden" would ask about it. The gate mounts it.
 */
export const dropOutlived = Atom.family((accountId: string) =>
  runtime(accountId).atom((get) =>
    Effect.gen(function* () {
      const now = yield* get.result(reading(accountId));
      const left = yield* get.result(draft(accountId));

      if (isFinished(now) && !Equal.equals(left, emptyDraft)) {
        get.registry.set(draft(accountId), emptyDraft);
      }
    }),
  ),
);

/** The draft of "Profil und Kurse", kept until it is saved or dropped with "Verwerfen". */
export const editDraft = kept(`${Drafts.forms.courses}edit`);

/** The draft of a past term's courses, kept as the edit's, one for each term. */
export const pastDraft = Atom.family(
  ({ accountId, termId }: { readonly accountId: string; readonly termId: string }) =>
    keep(accountId, `${Drafts.forms.courses}past-${termId}`),
);

/** The draft of the next Halbjahr's courses, kept as the edit's. */
export const aheadDraft = kept(`${Drafts.forms.courses}ahead`);

/** The steps for the term `termId` (`Onboarding.steps`), again whenever a table they read changes. */
export const steps = Atom.family(
  ({ accountId, termId }: { readonly accountId: string; readonly termId: string }) =>
    Atom.make((get) =>
      AsyncResult.map(get(held(accountId)), (value) => Onboarding.steps(value, termId)),
    ),
);

/**
 * Notes the courses of Halbjahre that nobody answered for in the notebook's history. One that fails
 * stays as it is, and its tag goes to the log.
 */
export const note = Effect.fn("OnboardingState.note")(function* (
  notebook: Notebook.Id,
  rows: ReadonlyArray<Enrollment.Row>,
) {
  const sync = yield* SyncClient.Service;

  yield* Effect.forEach(
    rows,
    (row) =>
      sync
        .mutate(CourseHistory.note, { notebook, ...row })
        .pipe(
          Effect.catch(({ _tag: reason }) =>
            Effect.logWarning("The courses of an unanswered Halbjahr weren't noted", { reason }),
          ),
        ),
    { concurrency: 1, discard: true },
  );
});

/**
 * Notes, before a correction of `termId`, the Halbjahre that are read with its courses and hold a grade
 * or a Fehlzeit (`Onboarding.readWith`): those would leave the Schnitt with a course the student takes
 * out. One that holds nothing may be from before they used the app, so Noten goes on asking for it.
 */
const noteFollowing = Effect.fn("OnboardingState.noteFollowing")(
  function* (notebook: Notebook.Id, termId: string) {
    const now = yield* read;

    if (now._tag !== "Ready") return;

    const following = Onboarding.readWith(now.school, termId);

    if (following.length === 0) return;

    const db = yield* DeviceDatabase.make;

    const filed = [
      ...(yield* Effect.flatMap(db.select().from(Device.Grade), decode.grade)),
      ...(yield* Effect.flatMap(db.select().from(Device.Absence), decode.absence)),
    ].filter(({ space }) => space === notebook);

    yield* note(
      notebook,
      following.filter((row) => filed.some((each) => each.termId === row.termId)),
    );
  },
  Effect.catchTags({ SchemaError: Effect.die }),
);

/**
 * Enters a past term's courses on this device (`courseHistory.record`), unless they didn't change,
 * then drops the draft. A refusal stays in the step, or has a card in Noten once the step has gone.
 */
export const record = Atom.family((accountId: string) =>
  runtime(accountId).fn<{
    readonly termId: string;
    readonly choice: Option.Option<typeof CourseHistory.record.args.Type>;
    /** `useIsOpen` of the steps. */
    readonly open: () => boolean;
  }>()(({ termId, choice, open }, { registry }) =>
    Effect.gen(function* () {
      const sync = yield* SyncClient.Service;

      if (Option.isSome(choice)) {
        yield* noteFollowing(choice.value.notebook, choice.value.termId);

        yield* sync.mutateOrFile(CourseHistory.record, choice.value, {
          open,
          entry: choice.value.termId,
        });
      }

      registry.set(pastDraft({ accountId, termId }), emptyDraft);
    }).pipe(AccountEngine.inEngineScope),
  ),
);

/** "Halbjahr entfernen": takes a recorded term's courses back on this device, and the draft. */
export const removePast = Atom.family((accountId: string) =>
  runtime(accountId).fn<typeof CourseHistory.remove.args.Type & { readonly open: () => boolean }>()(
    ({ open, ...args }, { registry }) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;

        yield* noteFollowing(args.notebook, args.termId);
        yield* sync.mutateOrFile(CourseHistory.remove, args, { open, entry: args.termId });
        registry.set(pastDraft({ accountId, termId: args.termId }), emptyDraft);
      }).pipe(AccountEngine.inEngineScope),
  ),
);

/** The answers of both steps. Without a term today there is no course choice to write. */
export interface Answers {
  readonly notebook: Notebook.Id;
  /** The name and "volljährig" if they changed (`Onboarding.profileChange`). */
  readonly profile: ReturnType<typeof Onboarding.profileChange>;
  /** The course choice if it changed (`Onboarding.choiceChange`). */
  readonly choice: Option.Option<typeof Enrollment.set.args.Type>;
  /** The refusal the course step showed, which this choice answers. */
  readonly refused: Option.Option<Onboarding.Refused>;
  /** Whether the steps are still open. The first start's always are, as the gate shows them. */
  readonly open: () => boolean;
}

/**
 * Writes the course choice, then the profile, on this device first; the engine sends both when it
 * can. The profile goes last, so a refused choice leaves the student in the first start. Refused
 * once the steps have gone, it brings the course step back (`Onboarding.next`), and the profile is
 * still written.
 */
const write = Effect.fn("OnboardingState.write")(function* (answers: Answers) {
  const sync = yield* SyncClient.Service;

  if (Option.isSome(answers.refused)) yield* sync.dismiss(answers.refused.value);

  if (Option.isSome(answers.choice)) {
    yield* sync.mutateOrFile(Enrollment.set, answers.choice.value, {
      open: answers.open,
      entry: answers.choice.value.termId,
    });
  }

  if (Option.isSome(answers.profile)) {
    yield* sync.mutateOrFile(
      NotebookProfile.update,
      { notebook: answers.notebook, ...answers.profile.value },
      { open: answers.open },
    );
  }
});

/**
 * Finishes an edit from Profil: its answers {@link write} on this device, so it needs no connection,
 * and its draft goes.
 */
export const edit = Atom.family((accountId: string) =>
  runtime(accountId).fn<Answers>()((answers, { registry }) =>
    Effect.gen(function* () {
      yield* write(answers);
      registry.set(editDraft(accountId), emptyDraft);
    }).pipe(AccountEngine.inEngineScope),
  ),
);

/**
 * Answers the slip, or finishes the steps it opened: {@link write} on this device, so it needs no
 * connection, and the draft goes.
 */
export const answer = Atom.family((accountId: string) =>
  runtime(accountId).fn<Answers>()((answers, { registry }) =>
    Effect.gen(function* () {
      yield* write(answers);
      registry.set(aheadDraft(accountId), emptyDraft);
    }).pipe(AccountEngine.inEngineScope),
  ),
);

/**
 * Finishes the first start: its answers {@link write} on this device. The draft goes once the gate
 * reads both, so the first step never shows again in between. The gate mounts it, so it runs on
 * while the screen gives way to the tabs and goes with the account.
 */
export const finish = Atom.family((accountId: string) =>
  runtime(accountId).fn<Answers>()((answers, get) =>
    Effect.gen(function* () {
      yield* write(answers);

      // A term that ends meanwhile ends the wait too, and the next one asks for its own choice.
      const answered = (now: Onboarding.Reading) =>
        Onboarding.next(now) === "done" ||
        Option.exists(answers.choice, (choice) => !Onboarding.inTerm(now, choice.termId));

      const ended = yield* get
        .streamResult(reading(accountId))
        .pipe(Stream.filter(answered), Stream.runHead);

      // Only a draft for the term the app moved on to while the choice waited stays: the next
      // term's step began it. One for this term or an earlier one goes.
      const movedOn = Option.flatMap(ended, (now) =>
        Option.filter(Onboarding.termOf(now), (id) =>
          Option.exists(answers.choice, (choice) => choice.termId !== id),
        ),
      );

      const left = AsyncResult.value(get.registry.get(draft(accountId)));
      const begun = Option.exists(Option.all([left, movedOn]), ([now, id]) => now.termId === id);

      if (!begun) get.set(draft(accountId), emptyDraft);
    }),
  ),
);
