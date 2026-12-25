import {
  CivilTime,
  Course,
  Enrollment,
  Homework,
  Notebook,
  Studienbuch,
  Subject,
  Term,
  Timetable,
} from "@stu/core";
import type { CourseChoice } from "@stu/domain-ui/homework/HomeworkForm";
import { HomeworkItem } from "@stu/domain-ui/homework/HomeworkItem";
import { SubjectMark } from "@stu/domain-ui/subject/SubjectMark";
import type { Tx } from "@stu/sync";
import { DeviceDatabase, DeviceSchema, type Outbox, SyncClient, SyncQuery } from "@stu/sync/client";
import { and, eq, getTableName, inArray, sql } from "drizzle-orm";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Atom from "effect/reactivity/Atom";
import * as Reactivity from "effect/reactivity/Reactivity";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Struct from "effect/Struct";

import { atKeyboard } from "../../infra/accessibility/keyboard.ts";
import { screenReaderOn } from "../../infra/accessibility/screen-reader.ts";
import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { EngineScope } from "../../infra/runtime/EngineScope.ts";
import { Kept } from "../../infra/runtime/Kept.ts";
import { Schema as Device } from "../../infra/sqlite/Schema.ts";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { TimetableState } from "../school-timetable/TimetableState.ts";
import { HomeworkInput } from "./HomeworkInput.ts";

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
}

/** What the device holds of the notebook's homework. */
export interface Reading {
  readonly notebook: Notebook.Id;
  readonly homework: ReadonlyArray<Stored>;
  /** The notebook's changes the server refused, oldest first, apart from the course choice. */
  readonly refusals: ReadonlyArray<Outbox.Rejected>;
  /** The school's terms and the notebook's course choices, which `choices` picks Fach from. */
  readonly terms: ReadonlyArray<Tx.Entry<Term.Row>>;
  readonly enrollments: ReadonlyArray<HomeworkInput.Chosen>;
  /** The school's courses by id, named and marked as homework shows them. */
  readonly courses: ReadonlyMap<string, CourseChoice>;
}

/** Up to which of this device's own changes a read holds them. The engine numbers them per client. */
export interface Mark {
  readonly clientId: string;
  readonly last: number;
}

/** A reading as it came from the database, before what was asked since (`withAsked`). */
interface Held extends Reading {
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
      .where(eq(Device.Homework.space, notebook.id))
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

  return Option.some<Held>({
    holds: yield* mark,
    notebook: Notebook.Id.make(notebook.id),
    homework,
    refusals,
    terms,
    enrollments,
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

/**
 * The notebook's homework, which `reading` keeps current. The engine invalidates a table whenever
 * its rows in `pending_row` change, so `Homework` covers which of them wait.
 */
export const query = SyncQuery.read({
  tables: [Notebook.Row, Course.Row, Subject.Row, Homework.Row, Term.Row, Enrollment.Row],
  queries: [SyncClient.refusals],
  run: () => read.pipe(Effect.catchTags({ SchemaError: Effect.die })),
});

/** The notebook's homework, again whenever a table it reads changes. `None` without a notebook. */
export const reading = Atom.family((accountId: string) =>
  SyncQuery.family(runtime(accountId), query)(),
);

/** A homework to tick done on `doneOn`, or to open again without it. */
export interface Toggle {
  readonly notebook: Notebook.Id;
  readonly id: string;
  readonly doneOn: CivilTime.PlainDate | undefined;
}

/**
 * The device itself refused a tick, as when another device deleted the homework a moment before.
 * `reason` is the refusal's tag.
 */
export class NotToggled extends Schema.TaggedError<NotToggled, { readonly brand: unique symbol }>()(
  "HomeworkState.NotToggled",
  { id: Schema.String, done: Schema.Boolean, reason: Schema.String },
) {}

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
 * Ticks a homework done or opens it again, on this device at once; the engine sends it later. The
 * card actions below run in the engine's scope, so a second tap or a screen that closes doesn't cut
 * the first one short.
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

    return write(toggle).pipe(
      Effect.andThen(Effect.orDie(mark)),
      Effect.tap((change) =>
        Effect.sync(() => settle(Option.some(Asked.Written({ toggle, change })))),
      ),
      // Refused, or cut short: the box shows what the device holds again.
      Effect.onExit((exit) =>
        Effect.sync(() => {
          if (Exit.isSuccess(exit)) return;

          settle(Option.none());
          registry.update(
            last,
            Option.filter((each) => each !== toggle),
          );
        }),
      ),
      Effect.asVoid,
      AccountEngine.inEngineScope,
    );
  }),
);

const write = (toggle: Toggle) =>
  Effect.flatMap(SyncClient.Service, (sync) =>
    sync.mutate(Homework.setDone, {
      notebook: toggle.notebook,
      id: Homework.Id.make(toggle.id),
      doneOn: toggle.doneOn,
    }),
  ).pipe(
    Effect.mapError((refused) =>
      NotToggled.make({ id: toggle.id, done: toggle.doneOn !== undefined, reason: refused._tag }),
    ),
    holdRefusal("HomeworkState.NotToggled", toggle.id),
  );

/** A refused change to run again: one the server refused, or a tick or a delete this device did. */
export type Retry = Data.TaggedEnum<{
  Rejected: { readonly rejected: Outbox.Rejected };
  Local: {
    readonly refused: LocalRefusal;
    readonly notebook: Notebook.Id;
    readonly today: CivilTime.PlainDate;
  };
}>;

export const Retry = Data.taggedEnum<Retry>();

/** A retry the device refused again. `reason` is the new refusal's tag. */
export class RetryFailed extends Schema.TaggedError<
  RetryFailed,
  { readonly brand: unique symbol }
>()("HomeworkState.RetryFailed", { reason: Schema.String }) {}

/** "Nochmal versuchen" on the refusal card `card`, which shows its own retry's failure. */
export const retry = Atom.family(
  ({ accountId }: { readonly accountId: string; readonly card: string }) =>
    runtime(accountId).fn<Retry>()(
      Retry.$match({
        Rejected: ({ rejected }) =>
          Effect.flatMap(SyncClient.Service, (sync) => sync.redo(rejected)).pipe(
            AccountEngine.inEngineScope,
            Effect.mapError((refused) => RetryFailed.make({ reason: refused._tag })),
          ),
        Local: retryLocal,
      }),
    ),
);

const retryLocal = Effect.fn("HomeworkState.retryLocal")(
  function* ({ refused, notebook, today }: Retry & { readonly _tag: "Local" }) {
    if (refused._tag === "HomeworkState.NotToggled") {
      yield* AccountEngine.inEngineScope(
        write({ notebook, id: refused.id, doneOn: refused.done ? today : undefined }),
      );
    } else {
      yield* erase({ notebook, id: refused.id });
    }
  },
  Effect.mapError((again) =>
    RetryFailed.make({ reason: isLocalRefusal(again) ? again.reason : again._tag }),
  ),
);

/** "Verwerfen": lets a refused change go. */
export const dismiss = Atom.family((accountId: string) =>
  runtime(accountId).fn<Outbox.Rejected>()((rejected) =>
    AccountEngine.inEngineScope(
      Effect.flatMap(SyncClient.Service, (sync) => sync.dismiss(rejected)),
    ),
  ),
);

/**
 * The courses the sheet offers as Fach on `today` (`Enrollment.chosenOn`), by subject name, and
 * `kept`, the course of the homework being edited, even when it is no longer chosen.
 */
export const choices = (
  reading: Reading,
  today: CivilTime.PlainDate,
  kept?: string,
): ReadonlyArray<CourseChoice> => {
  const offered = Enrollment.chosenOn(reading.enrollments, reading.terms, today);
  const ids = kept === undefined || offered.includes(kept) ? offered : [...offered, kept];

  return ids
    .flatMap((id) => Option.toArray(Option.fromNullishOr(reading.courses.get(id))))
    .sort((a, b) => a.subject.localeCompare(b.subject, "de"));
};

// Earlier builds kept whole values under `homework-draft-…`; this shape gets a key of its own.
const draftKey = (key: string) => `homework-touched-${key}`;

/**
 * What the student touched in the sheet under its `HomeworkInput.draftKey`, kept across a restart
 * until it is saved or dropped (`HomeworkInput.Draft`).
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
): HomeworkInput.Draft =>
  Option.match(AsyncResult.value(registry.get(draft({ accountId, key }))), {
    onNone: () => ({}),
    onSome: (now) => HomeworkInput.typedSince(submitted, now),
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

/**
 * What the sheet does after a save: close (`Done`), stay open with what the student typed after
 * the press (`Kept`), or open the new homework's edit with it (`Moved`), since saving the add sheet
 * again would add the homework twice. The draft keeps only that (`HomeworkInput.typedSince`).
 */
export type Saved = Data.TaggedEnum<{ Done: {}; Kept: {}; Moved: { readonly id: string } }>;

export const Saved = Data.taggedEnum<Saved>();

/**
 * Saves the sheet on this device at once; the engine sends it later. The draft goes only if it still
 * holds what was submitted, as the fields stay editable meanwhile. It runs in the engine's scope, so a
 * sheet that closes right after the press neither loses the homework nor leaves its draft behind.
 */
export const save = Atom.family((accountId: string) =>
  runtime(accountId).fn<{ readonly save: Save; readonly draft: string }>()(
    ({ save, draft: key }, { registry }) =>
      Effect.gen(function* () {
        // "Rückgängig" stands for the last change, and this is a newer one.
        registry.set(lastDone(accountId), Option.none());

        const sync = yield* SyncClient.Service;

        yield* Effect.mapError(
          save._tag === "Create"
            ? sync.mutate(Homework.create, {
                notebook: save.notebook,
                id: Homework.Id.make(save.id),
                ...save.valid,
              })
            : sync.mutate(Homework.update, {
                notebook: save.notebook,
                id: Homework.Id.make(save.id),
                ...HomeworkInput.changes(save.valid, save.current, save.touched),
              }),
          (refused) => Unsaved.make({ reason: refused._tag }),
        );

        const typed = typedMeanwhile(accountId, key, save.touched, registry);

        if (Object.keys(typed).length > 0) {
          if (save._tag === "Update") {
            // Through the atom, as the sheet stays open: a store write would land after keys typed
            // meanwhile.
            registry.set(draft({ accountId, key }), typed);

            return Saved.Kept();
          }

          yield* moveDraft(accountId, key, save.id, save.touched, registry);

          return Saved.Moved({ id: save.id });
        }

        yield* draft({ accountId, key }).drop(registry);

        return Saved.Done();
      }).pipe(AccountEngine.inEngineScope),
  ),
);

/** "Verwerfen", and an edit's "Abbrechen": drops the sheet's draft. */
export const discard = Atom.family((accountId: string) =>
  runtime(accountId).fn<string>()((key, { registry }) =>
    AccountEngine.inEngineScope(draft({ accountId, key }).drop(registry)),
  ),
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

/** The device itself refused a delete. `reason` is the refusal's tag. */
export class NotDeleted extends Schema.TaggedError<NotDeleted, { readonly brand: unique symbol }>()(
  "HomeworkState.NotDeleted",
  { id: Schema.String, reason: Schema.String },
) {}

interface Removal {
  readonly notebook: Notebook.Id;
  readonly id: string;
}

/** Deletes a homework on this device at once; the engine sends it later. */
export const remove = Atom.family((accountId: string) =>
  runtime(accountId).fn<Removal>()((removal, get) => {
    get.set(lastDone(accountId), Option.none());

    return erase(removal);
  }),
);

const erase = ({ notebook, id }: Removal) =>
  Effect.flatMap(SyncClient.Service, (sync) =>
    sync.mutate(Homework.delete, { notebook, id: Homework.Id.make(id) }),
  ).pipe(
    Effect.asVoid,
    Effect.mapError((refused) => NotDeleted.make({ id, reason: refused._tag })),
    holdRefusal("HomeworkState.NotDeleted", id),
    AccountEngine.inEngineScope,
  );

/** A tick or a delete this device refused itself. */
export type LocalRefusal = NotToggled | NotDeleted;

const heldTable = Device.homework_local_refusal;

const heldKey = getTableName(heldTable);

const LocalRefusal = Schema.Union([NotToggled, NotDeleted]);

const isLocalRefusal = Schema.is(LocalRefusal);

const RefusalJson = LocalRefusal.pipe(Schema.toCodecJson, Schema.fromJsonString);

const encodeRefusal = Schema.encodeEffect(RefusalJson);

const decodeHeld = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ refusal: RefusalJson })),
);

// Only the writes below fill the table, so a row that doesn't decode is a defect.
const readHeld = Effect.flatMap(DeviceDatabase.make, (db) =>
  db
    .select({ refusal: heldTable.refusal })
    .from(heldTable)
    .orderBy(sql`rowid`),
).pipe(
  Effect.flatMap(decodeHeld),
  Effect.map((rows): ReadonlyArray<LocalRefusal> => rows.map((row) => row.refusal)),
  Effect.catchTags({ SchemaError: Effect.die }),
);

// A live read like the engine's: the writes below invalidate the table's name, as the engine does
// for its own tables.
const held: SyncQuery.SyncQuery<
  void,
  ReadonlyArray<LocalRefusal>,
  Effect.Error<typeof readHeld>
> = {
  keys: [heldKey],
  run: () => readHeld,
};

/**
 * The ticks and deletes this device refused itself, oldest first, one per homework and kind, until
 * the student retries or dismisses them. Kept in the account's database across a restart. A fn
 * atom keeps only its latest result, so a second tick would otherwise hide the first one's refusal.
 */
export const localRefusals = Atom.family((accountId: string) =>
  SyncQuery.family(runtime(accountId), held)(),
);

/**
 * Writes one refusal's row and has `localRefusals` read again. Each row is written on its own, so
 * refusals that arrive together don't overwrite each other, and in the engine's scope, so a screen
 * that unmounts can't cut the write short.
 */
const writeHeld = <E>(write: Effect.Effect<unknown, E, SqlClient.SqlClient>) =>
  write.pipe(Effect.asVoid, Reactivity.mutation([heldKey]), AccountEngine.inEngineScope);

const holdOne = (refused: LocalRefusal) =>
  writeHeld(
    Effect.gen(function* () {
      const db = yield* DeviceDatabase.make;
      const refusal = yield* refused.pipe(encodeRefusal, Effect.orDie);

      yield* db
        .insert(heldTable)
        .values({ kind: refused._tag, homework: refused.id, refusal })
        .onConflictDoUpdate({ target: [heldTable.kind, heldTable.homework], set: { refusal } });
    }),
  );

const drop = (kinds: ReadonlyArray<LocalRefusal["_tag"]>, id: string) =>
  writeHeld(
    Effect.flatMap(DeviceDatabase.make, (db) =>
      db
        .delete(heldTable)
        .where(and(inArray(heldTable.kind, [...kinds]), eq(heldTable.homework, id))),
    ),
  );

/** "Verwerfen" on a tick or a delete this device refused itself. Cards go side by side. */
export const dismissLocal = Atom.family((accountId: string) =>
  runtime(accountId).fn<LocalRefusal>()((refused) => drop([refused._tag], refused.id), {
    concurrent: true,
  }),
);

/**
 * Holds the change's refusal, or lets an earlier one for the same homework go once it worked. A
 * delete that worked lets its refused tick go too, which could only fail again.
 */
const holdRefusal =
  (kind: LocalRefusal["_tag"], id: string) =>
  <A, E extends LocalRefusal, R>(change: Effect.Effect<A, E, R>) =>
    change.pipe(
      Effect.tapError(holdOne),
      Effect.tap(() =>
        drop(
          kind === "HomeworkState.NotDeleted"
            ? ["HomeworkState.NotDeleted", "HomeworkState.NotToggled"]
            : [kind],
          id,
        ),
      ),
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
    : { ...held, homework: [], refusals: [] };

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
