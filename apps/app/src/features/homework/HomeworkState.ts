import {
  CivilTime,
  Course,
  CourseOffering,
  Enrollment,
  Homework,
  Notebook,
  Studienbuch,
  Subject,
  Term,
  Timetable,
} from "@stu/core";
import type { CourseChoice } from "@stu/domain-ui/subject/SubjectRail";
import { HomeworkItem } from "@stu/domain-ui/homework/HomeworkItem";
import { SubjectMark } from "@stu/domain-ui/subject/SubjectMark";
import type { Attachments, Tx } from "@stu/sync";
import {
  DeviceDatabase,
  DeviceSchema,
  type Outbox,
  type Replaced,
  SyncClient,
  SyncQuery,
} from "@stu/sync/client";
import { eq } from "drizzle-orm";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Struct from "effect/Struct";

import { atKeyboard } from "../../infra/accessibility/keyboard.ts";
import { screenReaderOn } from "../../infra/accessibility/screen-reader.ts";
import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { EngineScope } from "../../infra/runtime/EngineScope.ts";
import { Drafts } from "../../infra/runtime/Drafts.ts";
import { Kept } from "../../infra/runtime/Kept.ts";
import { Schema as Device } from "../../infra/sqlite/Schema.ts";
import { DraftBase } from "../../ui/DraftBase.ts";
import { CarriedCourses } from "../course-history/CarriedCourses.ts";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { Versions } from "../replaced/Versions.ts";
import { TimetableState } from "../school-timetable/TimetableState.ts";
import { HomeworkInput } from "./HomeworkInput.ts";
import { HomeworkPhotos } from "./HomeworkPhotos.ts";
import { Refused } from "./Refused.ts";

// The notebook's homework as atoms for the screens, on the account's engine: the rows with their
// courses, which of them wait for the server, the refused changes, the courses to choose from,
// the sheet's drafts, and the writes.

export * as HomeworkState from "./HomeworkState.ts";

// The drafts live in the account's own database, as the first start's do (OnboardingState).
const runtime = Atom.family((accountId: string) =>
  Atom.runtime(KeyValueStore.layerSql().pipe(Layer.provideMerge(AccountEngine.app(accountId)))),
);

/** One homework as the device holds it: what the panel shows, and what its page and sheet add. */
export interface Stored extends HomeworkItem.Source {
  readonly courseId: string;
  readonly description: string | undefined;
  readonly photos: ReadonlyArray<Attachments.Ref>;
}

/** What the device holds of the notebook's homework. */
export interface Reading {
  readonly notebook: Notebook.Id;
  readonly homework: ReadonlyArray<Stored>;
  /** The notebook held homework on this device before, also if it is all deleted by now. */
  readonly ever: boolean;
  /** The notebook's refused changes, oldest first, apart from the course choice. */
  readonly refusals: ReadonlyArray<Outbox.Rejected>;
  /** The versions this device replaced unseen, oldest first. */
  readonly replaced: ReadonlyArray<Versions.Version<Homework.Row>>;
  /** Those of every area, whose refused restores all show here (`Studienbuch.shownIn`). */
  readonly replacedAnywhere: ReadonlyArray<Replaced.Kept>;
  /** The school's terms and the notebook's course choices, which `choices` picks Fach from. */
  readonly terms: ReadonlyArray<Tx.Entry<Term.Row>>;
  readonly enrollments: ReadonlyArray<HomeworkInput.Chosen>;
  /** The courses of a Halbjahr without a choice (`Enrollment.carried`). */
  readonly carried: ReadonlyArray<HomeworkInput.Chosen>;
  /** The school's courses by id, named and marked as homework shows them. */
  readonly courses: ReadonlyMap<string, CourseChoice>;
}

/** Up to which of this device's own changes a read holds them. The engine numbers them per client. */
export interface Mark {
  readonly clientId: string;
  readonly last: number;
}

/** A reading as it came from the database, before what was asked since (`withAsked`). */
interface Held extends Omit<Reading, "ever"> {
  readonly holds: Mark;
}

const decode = {
  mark: Schema.decodeUnknownEffect(
    Schema.Array(Schema.Struct({ client_id: Schema.String, last_mutation_id: Schema.Int })),
  ),
  notebook: DeviceSchema.decodeView(Notebook.Row),
  course: DeviceSchema.decodeView(Course.Row),
  subject: DeviceSchema.decodeView(Subject.Row),
  homework: DeviceSchema.decodeView(Homework.Row),
  term: DeviceSchema.decodeView(Term.Row),
  enrollment: DeviceSchema.decodeView(Enrollment.Row),
  pending: Schema.decodeUnknownEffect(
    Schema.Array(Schema.Struct({ space: Schema.String, tbl: Schema.String, id: Schema.String })),
  ),
};

type HomeworkRow = Effect.Success<ReturnType<typeof decode.homework>>[number];

type SubjectRow = Effect.Success<ReturnType<typeof decode.subject>>[number];

/**
 * Each row's `Stored` from the last read, with the subject it was made with. The decoder hands back
 * the same row while it is unchanged, and so does this, so a read after a change keeps every other
 * homework as it was, and comparing two readings costs little.
 */
const kept = new WeakMap<
  HomeworkRow,
  { readonly stored: Stored; readonly subject: SubjectRow | undefined }
>();

const stored = (
  row: HomeworkRow,
  course: string,
  subject: SubjectRow | undefined,
  waiting: boolean,
): Stored => {
  const known = kept.get(row);

  if (
    known !== undefined &&
    known.subject === subject &&
    known.stored.course === course &&
    known.stored.waiting === waiting
  ) {
    return known.stored;
  }

  const made: Stored = {
    id: row.id,
    courseId: row.courseId,
    dueOn: row.dueOn,
    doneOn: row.doneOn,
    title: row.title,
    description: row.description,
    photos: row.attachments ?? [],
    course,
    subject: Option.fromNullishOr(subject),
    waiting,
  };

  kept.set(row, { stored: made, subject });

  return made;
};

const mark = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const [meta] = yield* Effect.flatMap(
    sql`select client_id, last_mutation_id from sync_meta where id = 1`,
    decode.mark,
  );

  return meta === undefined
    ? yield* Effect.die("The device's meta row is missing")
    : ({ clientId: meta.client_id, last: meta.last_mutation_id } satisfies Mark);
});

/** The device holds a handful of rows per table here, so each is read whole and picked in memory. */
const read = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const db = yield* DeviceDatabase.make;
  const [notebook] = yield* Effect.flatMap(db.select().from(Device.Notebook), decode.notebook);

  if (notebook === undefined) return Option.none<Held>();

  const inSchool = <A extends { readonly space: string }>(rows: ReadonlyArray<A>) =>
    rows.filter((row) => row.space === notebook.schoolId);

  const courses = inSchool(yield* Effect.flatMap(db.select().from(Device.Course), decode.course));

  const subjects = new Map(
    inSchool(yield* Effect.flatMap(db.select().from(Device.Subject), decode.subject)).map((row) => [
      row.id,
      row,
    ]),
  );

  const pending = yield* Effect.flatMap(
    sql`select space, tbl, id from pending_row where space = ${notebook.id}`,
    decode.pending,
  );

  const waiting = new Set(
    pending.flatMap((row) => (row.tbl === Homework.Row.name ? [row.id] : [])),
  );

  const named = new Map(courses.map((course) => [course.id, course]));

  // The homework of a school year runs to 2,000 rows, so only the notebook's are decoded. By id,
  // as the view lists waiting rows first, and a row the server confirmed would move.
  const homework = (yield* Effect.flatMap(
    db
      .select()
      .from(Device.Homework)
      .where(eq(Device.Homework.space, notebook.space))
      .orderBy(Device.Homework.id),
    decode.homework,
  )).map((row) => {
    const course = named.get(row.courseId);

    return stored(
      row,
      course?.name ?? "",
      subjects.get(course?.subjectId ?? ""),
      waiting.has(row.id),
    );
  });

  const terms = inSchool(yield* Effect.flatMap(db.select().from(Device.Term), decode.term)).map(
    (row) => ({ id: row.id, row: Struct.omit(row, ["space", "id"]) }),
  );

  const enrollments = (yield* Effect.flatMap(
    db.select().from(Device.Enrollment),
    decode.enrollment,
  )).filter((row) => row.space === notebook.id);

  const refusals = (yield* SyncClient.refusals.run()).filter(Studienbuch.shownIn("homework"));
  const replaced = yield* Versions.of(Homework.Row);
  const replacedAnywhere = yield* SyncClient.replaced.run();

  return Option.some<Held>({
    holds: yield* mark,
    notebook: Notebook.Id.make(notebook.id),
    homework,
    refusals,
    replaced,
    replacedAnywhere,
    terms,
    enrollments,
    carried: yield* CarriedCourses.read({
      schoolId: notebook.schoolId,
      chosen: enrollments,
      terms,
    }),
    courses: new Map(
      courses.map((course) => [
        course.id,
        {
          id: course.id,
          ...SubjectMark.named(
            course.name,
            Option.fromNullishOr(subjects.get(course.subjectId ?? "")),
          ),
          short: Option.match(Option.fromNullishOr(subjects.get(course.subjectId ?? "")), {
            onNone: () => course.name,
            onSome: SubjectMark.short,
          }),
        },
      ]),
    ),
  });
});

const everKey = "homework-ever";

/** Whether the device noted (`noted`) that it held homework, for when there is none. */
const remembered = Effect.flatMap(KeyValueStore.KeyValueStore, (store) =>
  KeyValueStore.toSchemaStore(store, Schema.Boolean).get(everKey),
).pipe(
  Effect.map(Option.isSome),
  Effect.provide(KeyValueStore.layerSql()),
  Effect.catchCause(() => Effect.succeed(false)),
);

/**
 * `held`, and whether the device ever held homework. A deleted one leaves no row, so the device looks up
 * its own note then. One that signs in after all of it was deleted can't know.
 */
const withEver = (held: Held) =>
  held.homework.length > 0
    ? Effect.succeed({ ...held, ever: true })
    : Effect.map(remembered, (ever) => ({ ...held, ever }));

/**
 * The notebook's homework, which `reading` keeps current. The engine invalidates a table whenever
 * its rows in `pending_row` change, so `Homework` covers which of them wait.
 */
const rows = SyncQuery.read({
  tables: [
    Notebook.Row,
    Course.Row,
    Subject.Row,
    Homework.Row,
    Term.Row,
    Enrollment.Row,
    CourseOffering.Row,
  ],
  queries: [SyncClient.refusals, SyncClient.replaced],
  run: () => read.pipe(Effect.catchTags({ SchemaError: Effect.die })),
});

export const query: SyncQuery.SyncQuery<
  void,
  Option.Option<Reading & { readonly holds: Mark }>,
  Effect.Error<ReturnType<typeof rows.run>>
> = {
  keys: rows.keys,
  run: (param) =>
    Effect.flatMap(
      rows.run(param),
      Option.match({
        onNone: () => Effect.succeedNone,
        onSome: (held) => Effect.asSome(withEver(held)),
      }),
    ),
};

/** The notebook's homework, again whenever a table it reads changes. `None` without a notebook. */
export const reading = Atom.family((accountId: string) =>
  SyncQuery.family(runtime(accountId), query)(),
);

const holdsAny = Atom.family((accountId: string) =>
  Atom.make((get) =>
    get(reading(accountId)).pipe(
      AsyncResult.value,
      Option.flatten,
      Option.exists(({ homework }) => homework.length > 0),
    ),
  ),
);

/**
 * Notes once that the device holds homework. No list waits for it, and a full storage, which refuses it,
 * takes nothing else down.
 */
const noted = Atom.family((accountId: string) =>
  runtime(accountId).atom((get) =>
    get(holdsAny(accountId))
      ? Effect.flatMap(KeyValueStore.KeyValueStore, (store) =>
          Effect.ignore(KeyValueStore.toSchemaStore(store, Schema.Boolean).set(everKey, true)),
        )
      : Effect.void,
  ),
);

/** A homework to tick done on `doneOn`, or to open again without it. */
export interface Toggle {
  readonly notebook: Notebook.Id;
  readonly id: string;
  readonly doneOn: CivilTime.PlainDate | undefined;
}

/**
 * The homework last marked done, for as long as "Rückgängig" offers to open it again: until the next
 * change, and for a few seconds only, or half a minute with a screen reader or by keyboard, which take longer to
 * get there. The undo is `setDone` without a day.
 */
export const undoable = Atom.family((accountId: string) =>
  Atom.make((get) => {
    const last = get(lastDone(accountId));

    if (Option.isSome(last) && !get(undoHeld(accountId))) {
      const timer = setTimeout(
        () => get.set(lastDone(accountId), Option.none()),
        get(screenReaderOn) || atKeyboard() ? undoStays.slow : undoStays.eyes,
      );

      get.addFinalizer(() => clearTimeout(timer));
    }

    return last;
  }),
);

/** Whether "Rückgängig" has the focus, which would be lost with it. */
export const undoHeld = Atom.family((_accountId: string) => Atom.make(false));

/** The last change to a homework's box, if it marked it done. */
const lastDone = Atom.family((_accountId: string) => Atom.make(Option.none<Toggle>()));

/** Milliseconds "Rückgängig" stays. A homework's box under "Erledigt" opens it again at any time. */
const undoStays = { eyes: 3600, slow: 30_000 };

/**
 * What the student last asked of a homework's box. While the device writes it, it counts whatever is
 * read. Once `Written` as part of `change`, it counts until a read holds that change: one that began
 * before may still land after it.
 */
export type Asked = Data.TaggedEnum<{
  Writing: { readonly toggle: Toggle };
  Written: { readonly toggle: Toggle; readonly change: Mark };
}>;

export const Asked = Data.taggedEnum<Asked>();

const asked = Atom.family((_accountId: string) => Atom.make<ReadonlyMap<string, Asked>>(new Map()));

/** The homework with what was asked of it, so a tick shows under the finger, not once it is read. */
export const withAsked = (
  homework: ReadonlyArray<Stored>,
  changes: ReadonlyMap<string, Asked>,
  holds: Mark,
): ReadonlyArray<Stored> =>
  changes.size === 0
    ? homework
    : homework.map((each) => {
        const asked = changes.get(each.id);

        return asked === undefined || (asked._tag === "Written" && isIn(holds, asked.change))
          ? each
          : { ...each, doneOn: asked.toggle.doneOn };
      });

/** The outbox gets a new client when the server no longer knows the old one, and numbers anew. */
const isIn = (holds: Mark, change: Mark) =>
  holds.clientId !== change.clientId || holds.last >= change.last;

/**
 * Ticks a homework done or opens it again, on this device at once; the engine sends it later. A box
 * has no form that could show a refusal, so one is filed for its card. The writes run in the
 * engine's scope, so a second tap or a screen that closes doesn't cut the first one short.
 */
export const setDone = Atom.family((accountId: string) =>
  runtime(accountId).fn<Toggle>()((toggle, { registry }) => {
    const changes = asked(accountId);
    const last = lastDone(accountId);
    const writing = Asked.Writing({ toggle });

    registry.update(changes, (all) => new Map([...all, [toggle.id, writing]]));
    registry.set(last, toggle.doneOn === undefined ? Option.none() : Option.some(toggle));
    // A pressed "Rückgängig" goes without telling that it lost the focus.
    registry.set(undoHeld(accountId), false);

    // Only while nothing newer was asked of the same box.
    const settle = (then: Option.Option<Asked>) =>
      registry.update(changes, (all) => {
        if (all.get(toggle.id) !== writing) return all;

        const others = [...all].filter(([id]) => id !== toggle.id);

        return new Map([
          ...others,
          ...Option.toArray(Option.map(then, (change) => [toggle.id, change] as const)),
        ]);
      });

    // Refused, or cut short: the box shows what the device holds again.
    const takeBack = Effect.sync(() => {
      settle(Option.none());
      registry.update(
        last,
        Option.filter((each) => each !== toggle),
      );
    });

    return Effect.gen(function* () {
      const sync = yield* SyncClient.Service;

      const written = yield* sync.mutateOrFile(
        Homework.setDone,
        { notebook: toggle.notebook, id: Homework.Id.make(toggle.id), doneOn: toggle.doneOn },
        { open: noForm, entry: toggle.id },
      );

      if (Option.isNone(written)) return yield* takeBack;
      const change = yield* Effect.orDie(mark);
      settle(Option.some(Asked.Written({ toggle, change })));
    }).pipe(
      Effect.onError(() => takeBack),
      AccountEngine.inEngineScope,
    );
  }),
);

const noForm = () => false;

/**
 * The courses the sheet offers as Fach on `today` (`Enrollment.chosenOn`), by subject name, and
 * `kept`, the course of the homework being edited, even when it is no longer chosen.
 */
export const choices = (
  reading: Reading,
  today: CivilTime.PlainDate,
  kept?: string,
): ReadonlyArray<CourseChoice> => {
  const taken = [...reading.enrollments, ...reading.carried];
  const offered = Enrollment.chosenOn(taken, reading.terms, today);
  const ids = kept === undefined || offered.includes(kept) ? offered : [...offered, kept];

  return ids
    .flatMap((id) => Option.toArray(Option.fromNullishOr(reading.courses.get(id))))
    .sort((a, b) => a.subject.localeCompare(b.subject, "de"));
};

// Earlier builds kept whole values under `homework-draft-…`; this shape gets a key of its own.
const draftKey = (key: string) => `${Drafts.forms.homework}${key}`;

/**
 * What the student touched in the sheet under its `HomeworkInput.draftKey`, kept across a restart
 * until it is saved, refused with the sheet gone, or dropped (`HomeworkInput.Draft`).
 */
export const draft = Atom.family(
  ({ accountId, key }: { readonly accountId: string; readonly key: string }) =>
    Kept.atom({
      runtime: runtime(accountId),
      key: draftKey(key),
      schema: HomeworkInput.Draft,
      empty: {},
    }),
);

/** What the student typed in the sheet since the press that submitted `submitted`. */
const typedMeanwhile = (
  accountId: string,
  key: string,
  submitted: HomeworkInput.Draft,
  registry: AtomRegistry.AtomRegistry,
  saved = true,
): HomeworkInput.Draft =>
  Option.match(AsyncResult.value(registry.get(draft({ accountId, key }))), {
    onNone: () => ({}),
    onSome: (now) => DraftBase.typedSince(submitted, now, saved),
  });

/** A save from the sheet: a new homework, or the fields an edit changed. */
export type Save = Data.TaggedEnum<{
  Create: {
    readonly notebook: Notebook.Id;
    /** A random UUIDv4, which `Homework.Id` explains. */
    readonly id: string;
    readonly valid: HomeworkInput.Valid;
    /** The draft as it was at the press. */
    readonly touched: HomeworkInput.Draft;
  };
  Update: {
    readonly notebook: Notebook.Id;
    readonly id: string;
    readonly valid: HomeworkInput.Valid;
    readonly current: HomeworkInput.Current;
    readonly touched: HomeworkInput.Draft;
  };
}>;

export const Save = Data.taggedEnum<Save>();

/**
 * This device refused a save itself, as when the course left the course choice on another device a
 * moment before. `reason` is the refusal's tag.
 */
export class Unsaved extends Schema.TaggedError<Unsaved, { readonly brand: unique symbol }>()(
  "HomeworkState.Unsaved",
  { reason: Schema.String },
) {}

const isGone = Schema.is(Homework.NotFound);

/**
 * What the sheet does after a save: close (`Done`), stay open with what the student typed after
 * the press (`Kept`), or open the new homework's edit with it (`Moved`), since saving the add sheet
 * again would add the homework twice. The draft keeps only that (`DraftBase.typedSince`). A sheet
 * still open whose save was refused and has a card (`Filed`) closes, onto the page that shows it.
 */
export type Saved = Data.TaggedEnum<{
  Done: {};
  Kept: {};
  Moved: { readonly id: string };
  Filed: {};
}>;

export const Saved = Data.taggedEnum<Saved>();

interface Press {
  readonly save: Save;
  readonly draft: string;
  /** `useIsOpen` of the form. */
  readonly open: () => boolean;
}

/**
 * The save's commands. `saved` is `None` once this device refused the homework with the sheet gone, and
 * `forget` takes the photos that went with it out of the draft.
 */
const write = (
  accountId: string,
  { save, draft, open }: Press,
  registry: AtomRegistry.AtomRegistry,
) => {
  const { notebook, valid } = save;
  const id = Homework.Id.make(save.id);

  const written =
    save._tag === "Update"
      ? Effect.flatMap(SyncClient.Service, (sync) =>
          sync.mutateOrFile(
            Homework.update,
            { notebook, id, ...HomeworkInput.changes(valid, save.current, save.touched) },
            // Its sheet turns into a notice and drops the draft, so only a card can keep the text.
            { open: (refused) => !isGone(refused) && open() },
          ),
        ).pipe(Effect.map((saved) => ({ saved, forget: Effect.void })))
      : Effect.zipWith(
          SyncClient.Service,
          HomeworkPhotos.entering({ accountId, draft }, { notebook, id }, open, registry),
          (sync, photos) =>
            sync
              .mutateAllOrFile(
                [SyncClient.call(Homework.create, { notebook, id, ...valid }), ...photos.calls],
                { open },
              )
              .pipe(
                Effect.map(([created]) => ({
                  saved: created ?? Option.none<SyncClient.Mutation>(),
                  // One that fails leaves a stale draft rather than a save that looks refused.
                  forget: Effect.ignore(photos.forget),
                })),
              ),
        ).pipe(Effect.flatten);

  return Effect.mapError(written, (refused) =>
    Unsaved.make({
      reason: refused._tag === "HomeworkPhotos.PhotoFailed" ? refused.reason : refused._tag,
    }),
  );
};

/**
 * Saves the sheet on this device at once; the engine sends it later. The draft goes only if it still
 * holds what was submitted, as the fields stay editable meanwhile. It runs in the engine's scope, so a
 * sheet that closes right after the press neither loses the homework nor leaves its draft behind.
 * Refused once the sheet has gone, the change has a card, so its draft goes as if it were saved.
 */
export const save = Atom.family((accountId: string) =>
  runtime(accountId).fn<Press>()((press, { registry }) => {
    const { save, draft: key } = press;
    // Called at the press, which decides which photos it waits for.
    const written = write(accountId, press, registry);

    return Effect.gen(function* () {
      // "Rückgängig" stands for the last change, and this is a newer one.
      registry.set(lastDone(accountId), Option.none());

      const { saved, forget } = yield* written;
      const typed = typedMeanwhile(accountId, key, save.touched, registry, Option.isSome(saved));

      if (Object.keys(typed).length === 0) {
        // Before its photos: once the draft is empty, the sheet keeps showing what it sent.
        yield* draft({ accountId, key }).drop(registry);
        yield* forget;

        return Option.isSome(saved) ? Saved.Done() : Saved.Filed();
      }

      yield* forget;

      // A new homework that was refused has no edit to take the draft.
      if (save._tag === "Update" || Option.isNone(saved)) {
        // Through the atom, as the sheet stays open: a store write would land after keys typed
        // meanwhile.
        registry.set(draft({ accountId, key }), typed);

        return Option.isSome(saved) ? Saved.Kept() : Saved.Filed();
      }

      yield* moveDraft(accountId, key, save.id, save.touched, registry);

      return Saved.Moved({ id: save.id });
    }).pipe(AccountEngine.inEngineScope);
  }),
);

/** "Verwerfen", and an edit's "Abbrechen": drops the sheet's draft with its photos. */
export const discard = Atom.family((accountId: string) =>
  runtime(accountId).fn<string>()((key, { registry }) => {
    // Called at the press, which decides which photos it means.
    const photos = HomeworkPhotos.discard({ accountId, draft: key }, registry);

    return draft({ accountId, key })
      .drop(registry)
      .pipe(Effect.andThen(photos), AccountEngine.inEngineScope);
  }),
);

// The add sheet's draft goes only once the new homework's edit holds all of it, so neither a failed
// write nor what is typed while it moves loses a word.
const moveDraft = Effect.fnUntraced(
  function* (
    accountId: string,
    from: string,
    to: string,
    submitted: HomeworkInput.Draft,
    registry: AtomRegistry.AtomRegistry,
  ) {
    const typed = () => typedMeanwhile(accountId, from, submitted, registry);
    let moved: HomeworkInput.Draft;

    do {
      moved = typed();
      yield* draft({ accountId, key: to }).put(registry, moved);
    } while (!Equal.equals(typed(), moved));

    // Not waited for: what is typed into the emptied sheet before it gives way goes nowhere.
    yield* Effect.forkIn(
      draft({ accountId, key: from }).drop(registry),
      yield* EngineScope.Service,
      {
        startImmediately: true,
      },
    );
  },
  (moving) => Effect.ignore(moving),
);

interface Removal {
  readonly notebook: Notebook.Id;
  readonly id: string;
  /** The homework as it was on screen when the student was asked. */
  readonly seen: Pick<Stored, "title" | "description" | "photos">;
}

/**
 * Deletes a homework on this device at once; the engine sends it later, and keeps what came in after
 * the question on a card. One that works lets the homework's refused tick go, which could only fail
 * again.
 */
export const remove = Atom.family((accountId: string) =>
  runtime(accountId).fn<Removal>()(({ notebook, id, seen }, get) => {
    get.set(lastDone(accountId), Option.none());

    return Effect.gen(function* () {
      const sync = yield* SyncClient.Service;

      const deleted = yield* sync.mutateOrFile(
        Homework.delete,
        { notebook, id: Homework.Id.make(id) },
        {
          open: noForm,
          entry: id,
          seen: [
            {
              space: notebook,
              table: Homework.Row.name,
              id,
              row: {
                title: seen.title,
                description: seen.description ?? null,
                attachments: seen.photos,
              },
            },
          ],
        },
      );

      if (Option.isSome(deleted)) yield* sync.dismiss(Refused.tickOf(id));
    }).pipe(AccountEngine.inEngineScope);
  }),
);

/** What every homework screen and the Übersicht show: the device's status, today and the notebook. */
export interface Screen extends DeviceStatus.Status {
  readonly today: CivilTime.PlainDate;
  /** `None` until the device has read the notebook, or when the account has none. */
  readonly reading: Option.Option<Reading>;
}

/**
 * The homework a list shows, `undefined` while the device can't tell: before it has read the notebook
 * and while it lacks the key. An empty list instead would say that there is none.
 */
export const known = ({ readable, reading }: Screen): ReadonlyArray<Stored> | undefined =>
  readable ? Option.getOrUndefined(Option.map(reading, ({ homework }) => homework)) : undefined;

/** Whether the student has entered homework before, also one that is deleted by now. */
export const ever = ({ reading }: Screen): boolean => Option.exists(reading, (held) => held.ever);

/**
 * What the screens show of `held`. Without the notebook's key, none of its homework and refused
 * changes: the device may hold them decrypted from before it locked. The waiting marker shows only
 * offline, as an online change settles within a second; changes held back online, as behind a key
 * renewed elsewhere, wait under the account's banner (`AccountNotice`).
 */
export const shown = (
  held: Reading,
  device: Pick<DeviceStatus.Status, "readable" | "disconnected">,
): Reading =>
  device.readable
    ? {
        ...held,
        homework: held.homework.map((each) =>
          each.waiting && !device.disconnected ? { ...each, waiting: false } : each,
        ),
      }
    : { ...held, homework: [], refusals: [], replaced: [], replacedAnywhere: [] };

/** The homework with the time of the lesson it is due in, for what is due today ("heute, 11:40"). */
export const withTimes = (
  homework: ReadonlyArray<Stored>,
  plan: Timetable.Plan<Timetable.Timed>,
  today: CivilTime.PlainDate,
): ReadonlyArray<Stored> => {
  const lessons = Timetable.takingPlace(plan, { start: today, end: today });

  return homework.map((each) => {
    if (CivilTime.order(each.dueOn, today) !== 0) return each;

    const starts = lessons.flatMap(({ courseId, start }) =>
      courseId === each.courseId ? [start] : [],
    );

    return starts.length === 0 ? each : { ...each, dueAt: Math.min(...starts) };
  });
};

/**
 * The device's status, today at the school (`DeviceStatus.today`) and what the screens show of the
 * notebook (`shown`), with the lesson's time where the timetable knows it. `None` until today is
 * known. Compared by value, so the server confirming a
 * save, which only ends its wait, draws nothing again online.
 */
export const screen = Atom.family((accountId: string) =>
  Atom.make((get): Option.Option<Screen> => {
    get.mount(noted(accountId));

    // Read before today, so the notebook's read runs beside the school's rather than after it.
    const held = get(reading(accountId)).pipe(AsyncResult.value, Option.flatten);
    const today = get(DeviceStatus.today(accountId));

    if (Option.isNone(today)) return Option.none();

    const device = get(DeviceStatus.status(accountId));
    const changes = get(asked(accountId));

    const timetable = get(TimetableState.thisWeek(accountId, today.value)).pipe(
      AsyncResult.value,
      Option.flatten,
    );

    const timed = (homework: ReadonlyArray<Stored>) =>
      Option.match(timetable, {
        onNone: () => homework,
        onSome: ({ plan }) => withTimes(homework, plan, today.value),
      });

    return Option.some({
      ...device,
      today: today.value,
      reading: Option.map(held, (value) =>
        shown(
          Struct.omit(
            {
              ...value,
              homework: timed(withAsked(value.homework, changes, value.holds)),
            },
            ["holds"],
          ),
          device,
        ),
      ),
    });
  }).pipe(Atom.withEquality(Equal.equals)),
);

/** Whether it is evening at the school (`HomeworkItem.isEvening`), which changes twice a day. */
export const evening = Atom.family((accountId: string) =>
  Atom.make((get) =>
    Option.exists(get(DeviceStatus.now(accountId)), ({ time }) => HomeworkItem.isEvening(time)),
  ),
);
