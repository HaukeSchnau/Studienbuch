/**
 * Hausaufgaben. Homework is encrypted, so its mutators run on the device only: the device's result
 * is final, and the server checks the sealed rows without reading them (ADR 0023). Updates patch
 * the fields they change, so two devices editing different fields both keep their edit (ADR 0020).
 *
 * ```ts
 * mutate(Homework.create, {
 *   notebook,
 *   id: Homework.Id.make(crypto.randomUUID()),
 *   courseId,
 *   title,
 *   dueOn,
 * })
 * ```
 */
import { Attachments, Sync, Tx } from "@stu/sync";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { CivilTime } from "../civil-time/CivilTime.ts";
import { Notebook } from "../notebook/Notebook.ts";
import { Course } from "../school/Course.ts";
import { Text } from "../text/Text.ts";
import { HomeworkDates } from "./HomeworkDates.ts";

export * as Homework from "./Homework.ts";

/**
 * A random UUID (version 4) from the caller, such as `crypto.randomUUID()`. The server sees the
 * ids of encrypted rows, and a UUIDv7 would tell it when the homework was created.
 */
export const Id = Schema.String.check(Schema.isUUID(4)).pipe(Schema.brand("HomeworkId"));

export type Id = typeof Id.Type;

// Lengths count UTF-16 code units, as JavaScript and React Native's `maxLength` do.

export const titleMaxLength = 200;

export const Title = Text.NonBlank.check(Schema.isMaxLength(titleMaxLength));

export type Title = typeof Title.Type;

export const Description = Text.NonBlank.check(Schema.isMaxLength(4000));

export type Description = typeof Description.Type;

/** The most photos one homework holds. The engine itself takes `Attachments.maxPerRow`. */
export const maxPhotos = 4;

/** In the notebook space. Its `attachments` are the photos, in the order they were added. */
export const Row = Sync.table("Homework", {
  class: "encrypted",
  ids: "random",
  fields: {
    courseId: Course.Id,
    title: Title,
    description: Schema.optional(Description),
    dueOn: CivilTime.PlainDate,
    /** The day it was marked done. Absent while it is open. */
    doneOn: Schema.optional(CivilTime.PlainDate),
  },
  attachments: true,
  indexes: ["dueOn", "courseId"],
  writableBy: { notebook: ["owner"] },
  keeps: ["title", "description"],
});

export type Row = Sync.Row<typeof Row>;

/** The homework doesn't exist, as when another device deleted it first. */
export class NotFound extends Schema.TaggedError<NotFound, { readonly brand: unique symbol }>()(
  "Homework.NotFound",
  { id: Id },
) {}

/** It holds `maxPhotos` already, as when another device added one meanwhile. */
export class TooManyPhotos extends Schema.TaggedError<
  TooManyPhotos,
  { readonly brand: unique symbol }
>()("Homework.TooManyPhotos", { id: Id }) {}

const requireExisting = (notebook: Notebook.Id, id: Id) =>
  Effect.flatMap(Tx.Service, (tx) => tx.get(Row, notebook, id)).pipe(
    Effect.flatMap(
      Option.match({ onNone: () => Effect.fail(NotFound.make({ id })), onSome: Effect.succeed }),
    ),
  );

// `create` and `update` take any course. The sheet offers only chosen ones, and checking here again
// would refuse the homework with what the student typed once the server refuses a course choice
// made offline.

export const create = Sync.mutator("homework.create", {
  version: 1,
  args: Schema.Struct({
    notebook: Notebook.Id,
    id: Id,
    courseId: Course.Id,
    title: Title,
    description: Schema.optional(Description),
    dueOn: CivilTime.PlainDate,
  }),
  writes: [Row],
  spaces: (args) => [args.notebook],
  run: Effect.fn("Homework.create")(function* ({ notebook, id, ...row }) {
    const tx = yield* Tx.Service;

    yield* tx.insert(Row, notebook, id, row);
  }),
});

/** Changes the fields it is given and keeps the others. */
export const update = Sync.mutator("homework.update", {
  version: 1,
  args: Schema.Struct({
    notebook: Notebook.Id,
    id: Id,
    courseId: Schema.optional(Course.Id),
    title: Schema.optional(Title),
    /**
     * `null` removes the description. Not `Schema.optional`, whose JSON codec would send an
     * `undefined` as `null` too.
     */
    description: Description.pipe(Schema.NullOr, Schema.optionalKey),
    dueOn: Schema.optional(CivilTime.PlainDate),
  }),
  error: NotFound,
  writes: [Row],
  spaces: (args) => [args.notebook],
  run: Effect.fn("Homework.update")(function* (args) {
    yield* requireExisting(args.notebook, args.id);

    // `Tx.patch` removes a field given as `undefined`, so only given fields get a key.
    const changes: { -readonly [Field in keyof Row]?: Row[Field] } = {};

    if (args.courseId !== undefined) changes.courseId = args.courseId;

    if (args.title !== undefined) changes.title = args.title;

    if (args.description !== undefined) changes.description = args.description ?? undefined;

    if (args.dueOn !== undefined) changes.dueOn = args.dueOn;

    const tx = yield* Tx.Service;

    yield* tx.patch(Row, args.notebook, args.id, changes);
  }),
});

/** Marks the homework done on `doneOn`, or open again when `doneOn` is absent. */
export const setDone = Sync.mutator("homework.setDone", {
  version: 1,
  args: Schema.Struct({
    notebook: Notebook.Id,
    id: Id,
    doneOn: Schema.optional(CivilTime.PlainDate),
  }),
  error: NotFound,
  writes: [Row],
  spaces: (args) => [args.notebook],
  run: Effect.fn("Homework.setDone")(function* ({ notebook, id, doneOn }) {
    yield* requireExisting(notebook, id);
    const tx = yield* Tx.Service;

    yield* tx.patch(Row, notebook, id, { doneOn });
  }),
});

/**
 * Puts a photo at the end of the homework's. A command of its own beside `create`, so the homework
 * syncs before its photo is uploaded, and a photo the server refuses doesn't take it along.
 */
export const addPhoto = Sync.mutator("homework.addPhoto", {
  version: 1,
  args: Schema.Struct({ notebook: Notebook.Id, id: Id, photo: Attachments.Ref }),
  error: Schema.Union([NotFound, TooManyPhotos]),
  writes: [Row],
  spaces: (args) => [args.notebook],
  run: Effect.fn("Homework.addPhoto")(function* ({ notebook, id, photo }) {
    const { attachments = [] } = yield* requireExisting(notebook, id);

    if (attachments.some(({ blob }) => blob === photo.blob)) return;

    if (attachments.length >= maxPhotos) return yield* TooManyPhotos.make({ id });
    const tx = yield* Tx.Service;

    yield* tx.patch(Row, notebook, id, { attachments: [...attachments, photo] });
  }),
});

/** Removing a photo that is already gone, or whose homework is, succeeds, so a replay is harmless. */
export const removePhoto = Sync.mutator("homework.removePhoto", {
  version: 1,
  args: Schema.Struct({ notebook: Notebook.Id, id: Id, blob: Attachments.Ref.fields.blob }),
  writes: [Row],
  spaces: (args) => [args.notebook],
  run: Effect.fn("Homework.removePhoto")(function* ({ notebook, id, blob }) {
    const tx = yield* Tx.Service;
    const stored = yield* tx.get(Row, notebook, id);

    const { attachments = [] } = Option.getOrElse(stored, (): Partial<Row> => ({}));
    const left = attachments.filter((each) => each.blob !== blob);

    if (left.length === attachments.length) return;

    yield* tx.patch(Row, notebook, id, { attachments: left.length === 0 ? undefined : left });
  }),
});

/** Deleting homework that is already gone succeeds, so a replay is harmless. */
const remove = Sync.mutator("homework.delete", {
  version: 1,
  args: Schema.Struct({ notebook: Notebook.Id, id: Id }),
  writes: [Row],
  spaces: (args) => [args.notebook],
  run: Effect.fn("Homework.delete")(function* ({ notebook, id }) {
    const tx = yield* Tx.Service;

    yield* tx.remove(Row, notebook, id);
  }),
});

export { remove as delete };

// The display rules live in HomeworkDates, which the landing page loads without Sync and Schema.

export type Listed = HomeworkDates.Listed;

export const order = HomeworkDates.order;

export const isOverdue = HomeworkDates.isOverdue;

export const isDimmed = HomeworkDates.isDimmed;

export const isInReach = HomeworkDates.isInReach;

export const dueDates = HomeworkDates.dueDates;
