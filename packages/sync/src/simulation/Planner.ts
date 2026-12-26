/**
 * The simulation's own domain, shaped like M1's and small enough to hold every path the engine
 * has: sealed inserts, patches and deletes, sealed rows under a known id (`Profile`) or keyed ones
 * (`Pin`), a readable command the server runs again and may refuse, a membership rule, spaces only
 * the server writes, and a refusal a replay onto another device's rows can hit (`Full`).
 */
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Attachments } from "../definition/Attachments.ts";
import { Sync } from "../definition/Sync.ts";
import { Tx } from "../transaction/Tx.ts";
import { Leaks } from "./Leaks.ts";

export * as Planner from "./Planner.ts";

export const Notebook = Sync.spaceKind("notebook", { encryption: "sealed", roles: ["owner"] });

export const School = Sync.spaceKind("school", {
  encryption: "none",
  roles: ["reader"],
  writtenBy: "server",
});

export const Course = Sync.spaceKind("course", {
  encryption: "none",
  roles: ["reader"],
  writtenBy: "server",
});

/**
 * Every field of a note holds a `Leaks` marker, which must never reach the server in plaintext: its
 * title, done note and signature one each, and its course, the table's index, the course's
 * `Leaks.sealed` name. Each photo's bytes hold one too.
 */
export const Note = Sync.table("Note", {
  class: "encrypted",
  ids: "random",
  fields: {
    course: Schema.String,
    title: Schema.String,
    done: Schema.optional(Schema.String),
    signed: Schema.optional(Schema.String),
  },
  attachments: true,
  indexes: ["course"],
  writableBy: { notebook: ["owner"] },
  keeps: ["title", "signed"],
});

/**
 * The notebook's profile, as `NotebookProfile` in the app: one per notebook under the notebook's id,
 * so a device writes it without having read it. Its name holds a `Leaks.marker`.
 */
export const Profile = Sync.table("Profile", {
  class: "encrypted",
  ids: "spaceId",
  fields: { name: Schema.String },
  writableBy: { notebook: ["owner"] },
});

/**
 * A course pinned to the notebook's start, one row per course under `pinId`, as a keyed row is: two
 * devices that pin one course write one row, and pinning again after unpinning brings a deleted id
 * back. Its label holds a `Leaks.marker` and its course the course's `Leaks.sealed` name. The id
 * names the course, as a keyed id shows its key.
 */
export const Pin = Sync.table("Pin", {
  class: "encrypted",
  ids: "perKey",
  fields: { course: Schema.String, label: Schema.String },
  writableBy: { notebook: ["owner"] },
});

/** The courses a student chose at their school, one row per notebook with the id `choice`. */
export const Choice = Sync.table("Choice", {
  class: "readable",
  fields: { school: Schema.String, courses: Schema.Array(Schema.String) },
  writableBy: { notebook: ["owner"] },
});

/** A course the school offers, in the school's space, by the course's space id. */
export const Offer = Sync.table("Offer", { class: "readable", fields: { name: Schema.String } });

/** Something the course's members read, so joining and leaving a course shows in its rows. */
export const Topic = Sync.table("Topic", { class: "readable", fields: { title: Schema.String } });

/** The one `Choice` row's id. */
export const choiceId = "choice";

/** The id of `course`'s pin. */
export const pinId = (course: string) => Sync.idFor(Pin, course);

/** A course holds at most this many notes per notebook. */
export const limit = 3;

export class Full extends Schema.TaggedError<Full, { readonly brand: unique symbol }>()(
  "Planner.Full",
  { course: Schema.String },
) {}

export class NotChosen extends Schema.TaggedError<NotChosen, { readonly brand: unique symbol }>()(
  "Planner.NotChosen",
  { course: Schema.String },
) {}

export class NotOffered extends Schema.TaggedError<NotOffered, { readonly brand: unique symbol }>()(
  "Planner.NotOffered",
  { course: Schema.String },
) {}

export const NoteId = Schema.String.pipe(Schema.brand("NoteId"));

const InNotebook = { notebook: Schema.String, id: NoteId };

export const add = Sync.mutator("note.add", {
  version: 1,
  args: Schema.Struct({ ...InNotebook, course: Schema.String, title: Schema.String }),
  error: Schema.Union([Full, NotChosen]),
  writes: [Note],
  spaces: (args) => [args.notebook],
  run: Effect.fn("Planner.add")(function* (args) {
    const tx = yield* Tx.Service;
    const choice = yield* tx.get(Choice, args.notebook, choiceId);

    if (choice._tag === "None" || !choice.value.courses.includes(args.course)) {
      return yield* NotChosen.make({ course: args.course });
    }

    const course = Leaks.sealed(args.course);
    const notes = yield* tx.list(Note, args.notebook, { index: "course", equals: course });

    if (notes.length >= limit) return yield* Full.make({ course: args.course });
    yield* tx.insert(Note, args.notebook, args.id, { course, title: args.title });
  }),
});

export const rename = Sync.mutator("note.rename", {
  version: 1,
  args: Schema.Struct({ ...InNotebook, title: Schema.String }),
  writes: [Note],
  spaces: (args) => [args.notebook],
  run: Effect.fn("Planner.rename")(function* (args) {
    yield* (yield* Tx.Service).patch(Note, args.notebook, args.id, { title: args.title });
  }),
});

/** Marks a note done with a note on it, or open again with `null`. */
export const toggle = Sync.mutator("note.toggle", {
  version: 1,
  args: Schema.Struct({ ...InNotebook, done: Schema.NullOr(Schema.String) }),
  writes: [Note],
  spaces: (args) => [args.notebook],
  run: Effect.fn("Planner.toggle")(function* (args) {
    yield* (yield* Tx.Service).patch(Note, args.notebook, args.id, {
      done: args.done ?? undefined,
    });
  }),
});

/** Puts a photo on a note. */
export const attach = Sync.mutator("note.attach", {
  version: 1,
  args: Schema.Struct({ ...InNotebook, photo: Attachments.Ref }),
  writes: [Note],
  spaces: (args) => [args.notebook],
  run: Effect.fn("Planner.attach")(function* (args) {
    const tx = yield* Tx.Service;
    const note = yield* tx.get(Note, args.notebook, args.id);
    const photos = note._tag === "None" ? [] : (note.value.attachments ?? []);

    // As `homework.addPhoto`: a phone restored from a backup may send one again.
    if (photos.some(({ blob }) => blob === args.photo.blob)) return;
    yield* tx.patch(Note, args.notebook, args.id, { attachments: [...photos, args.photo] });
  }),
});

/** Takes a photo off a note. */
export const detach = Sync.mutator("note.detach", {
  version: 1,
  args: Schema.Struct({ ...InNotebook, blob: Schema.String }),
  writes: [Note],
  spaces: (args) => [args.notebook],
  run: Effect.fn("Planner.detach")(function* (args) {
    const tx = yield* Tx.Service;
    const note = yield* tx.get(Note, args.notebook, args.id);
    const photos = note._tag === "None" ? [] : (note.value.attachments ?? []);
    const left = photos.filter(({ blob }) => blob !== args.blob);

    yield* tx.patch(Note, args.notebook, args.id, {
      attachments: left.length === 0 ? undefined : left,
    });
  }),
});

/** Signs a note, as `absence.sign` does: a signature that is there stays, and it writes nothing. */
export const sign = Sync.mutator("note.sign", {
  version: 1,
  args: Schema.Struct({ ...InNotebook, signed: Schema.String }),
  writes: [Note],
  spaces: (args) => [args.notebook],
  run: Effect.fn("Planner.sign")(function* (args) {
    const tx = yield* Tx.Service;
    const note = yield* tx.get(Note, args.notebook, args.id);

    if (note._tag === "Some" && note.value.signed !== undefined) return;
    yield* tx.patch(Note, args.notebook, args.id, { signed: args.signed });
  }),
});

export const remove = Sync.mutator("note.remove", {
  version: 1,
  args: Schema.Struct(InNotebook),
  writes: [Note],
  spaces: (args) => [args.notebook],
  run: Effect.fn("Planner.remove")(function* (args) {
    yield* (yield* Tx.Service).remove(Note, args.notebook, args.id);
  }),
});

/** Sets the profile's name, as `notebookProfile.set` does: it creates the row or changes it. */
export const name = Sync.mutator("profile.set", {
  version: 1,
  args: Schema.Struct({ notebook: Schema.String, name: Schema.String }),
  writes: [Profile],
  spaces: (args) => [args.notebook],
  run: Effect.fn("Planner.name")(function* (args) {
    const tx = yield* Tx.Service;
    const id = Sync.idIn(Profile, args.notebook);
    const existing = yield* tx.get(Profile, args.notebook, id);

    yield* existing._tag === "None"
      ? tx.insert(Profile, args.notebook, id, { name: args.name })
      : tx.patch(Profile, args.notebook, id, { name: args.name });
  }),
});

const OfCourse = { notebook: Schema.String, course: Schema.String };

/** Pins a course. A device that pins it after another did meets that row, `Tx.RowExists`. */
export const pin = Sync.mutator("pin.add", {
  version: 1,
  args: Schema.Struct({ ...OfCourse, label: Schema.String }),
  writes: [Pin],
  spaces: (args) => [args.notebook],
  run: Effect.fn("Planner.pin")(function* (args) {
    yield* (yield* Tx.Service).insert(Pin, args.notebook, pinId(args.course), {
      course: Leaks.sealed(args.course),
      label: args.label,
    });
  }),
});

export const unpin = Sync.mutator("pin.remove", {
  version: 1,
  args: Schema.Struct(OfCourse),
  writes: [Pin],
  spaces: (args) => [args.notebook],
  run: Effect.fn("Planner.unpin")(function* (args) {
    yield* (yield* Tx.Service).remove(Pin, args.notebook, pinId(args.course));
  }),
});

/**
 * Pins a course under the notebook's id, which the profile holds, as a single-row table might. The
 * server keeps one row per id for all encrypted tables of a space, so this pin would replace the
 * profile there.
 */
export const misplace = Sync.mutator("pin.misplace", {
  version: 1,
  args: Schema.Struct({ ...OfCourse, label: Schema.String }),
  writes: [Pin],
  spaces: (args) => [args.notebook],
  run: Effect.fn("Planner.misplace")(function* (args) {
    // The clash this step stands for: the id comes from no scheme, as an old or broken client's might.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see above
    yield* (yield* Tx.Service).put(Pin, args.notebook, args.notebook as Sync.IdOf<typeof Pin>, {
      course: Leaks.sealed(args.course),
      label: args.label,
    });
  }),
});

/** Chooses courses the school offers, as `enrollment.set` does: the server runs it again. */
export const choose = Sync.mutator("choice.set", {
  version: 1,
  args: Schema.Struct({
    notebook: Schema.String,
    school: Schema.String,
    courses: Schema.Array(Schema.String),
  }),
  error: NotOffered,
  writes: [Choice],
  spaces: (args) => [args.notebook],
  run: Effect.fn("Planner.choose")(function* (args) {
    const tx = yield* Tx.Service;

    for (const course of args.courses) {
      if ((yield* tx.get(Offer, args.school, course))._tag === "None") {
        return yield* NotOffered.make({ course });
      }
    }

    yield* tx.put(Choice, args.notebook, choiceId, { school: args.school, courses: args.courses });
  }),
});

/** A notebook's owner reads the courses its `Choice` names. */
export const courses = Sync.membershipRule({
  kind: Course,
  role: "reader",
  from: Choice,
  spaces: (rows) => rows.flatMap(({ row }) => row.courses),
});

export const schema = Sync.schema({
  version: 1,
  spaceKinds: [Notebook, School, Course],
  tables: [Note, Profile, Pin, Choice, Offer, Topic],
  mutators: [add, rename, toggle, attach, detach, sign, remove, name, pin, unpin, misplace, choose],
  membership: [courses],
});
