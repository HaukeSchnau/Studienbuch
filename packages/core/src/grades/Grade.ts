/**
 * Noten: the grades a student enters, one row per grade. Grades are encrypted, so their mutators
 * run on the device only: the device's result is final, and the server checks the sealed rows
 * without reading them (ADR 0023). `Standing` turns a course's grades in one term into its Stand.
 *
 * ```ts
 * mutate(Grade.enter, {
 *   notebook,
 *   id: Grade.Id.make(crypto.randomUUID()),
 *   courseId,
 *   termId,
 *   kind: "Written",
 *   value: 12,
 *   scale: "Points",
 *   date,
 *   enteredAt,
 *   replaces: [],
 * })
 * ```
 */
import { Sync, Tx } from "@stu/sync";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { CivilTime } from "../civil-time/CivilTime.ts";
import { CourseHistory } from "../notebook/CourseHistory.ts";
import { Notebook } from "../notebook/Notebook.ts";
import { Course } from "../school/Course.ts";
import { School } from "../school/School.ts";
import { Term } from "../school/Term.ts";
import { Text } from "../text/Text.ts";
import { GradeRules } from "./GradeRules.ts";
import type { Standing } from "./Standing.ts";

export * as Grade from "./Grade.ts";

/**
 * A random UUID (version 4) from the caller, such as `crypto.randomUUID()`. The server sees the
 * ids of encrypted rows, and a UUIDv7 would tell it when the grade was entered.
 */
export const Id = Schema.String.check(Schema.isUUID(4)).pipe(Schema.brand("GradeId"));

export type Id = typeof Id.Type;

/** Counted in UTF-16 code units, as JavaScript and React Native's `maxLength` do. */
export const noteMaxLength = 200;

/** What the student adds, such as the Klausur's topic. */
export const Note = Text.NonBlank.check(Schema.isMaxLength(noteMaxLength));

export type Note = typeof Note.Type;

/**
 * In the notebook space. `value` is on `scale`, the scale of the term's grade level when the grade
 * was entered, which the mutators check with `GradeRules.accepts`; the row itself takes any finite
 * number, so a later scale needs no new table. Each Mitarbeit and Gesamtnote is a row of its own, also
 * two of one day, so the history stays.
 */
export const Row = Sync.table("Grade", {
  class: "encrypted",
  ids: "random",
  fields: {
    courseId: Course.Id,
    termId: Term.Id,
    kind: GradeRules.Kind,
    value: Schema.Finite,
    /** The day the Klausur was written, or the day the teacher announced the grade. */
    date: CivilTime.PlainDate,
    note: Schema.optional(Note),
    /** An `Overall` that is the term's Zeugnisnote, which D84 keeps whole, not a Zwischenstand. */
    endOfTerm: Schema.optional(Schema.Boolean),
    /**
     * When the student entered it, which says which of one day's grades is the later one
     * (`Standing.byTime`). A correction keeps it. Absent in older rows.
     */
    enteredAt: Schema.optional(CivilTime.Instant),
    /** Kept when the student corrects the Jahrgang later. Absent in older rows: see {@link scaleOf}. */
    scale: Schema.optional(GradeRules.Graded),
  },
  indexes: ["termId", "courseId"],
  writableBy: { notebook: ["owner"] },
  keeps: ["note"],
});

export type Row = Sync.Row<typeof Row>;

/** The student doesn't take the course in the term (`CourseHistory.notTaken`). */
export class CourseNotChosen extends Schema.TaggedError<
  CourseNotChosen,
  { readonly brand: unique symbol }
>()("Grade.CourseNotChosen", { courseId: Course.Id, termId: Term.Id }) {}

/**
 * The value isn't on the scale of the term's grade level for its kind, or the term has no grades
 * to enter: a Lernentwicklungsbericht, or a school whose rules this app doesn't know.
 */
export class OffScale extends Schema.TaggedError<OffScale, { readonly brand: unique symbol }>()(
  "Grade.OffScale",
  { kind: GradeRules.Kind, value: Schema.Finite },
) {}

/** The grade doesn't exist, as when another device deleted it first. */
export class NotFound extends Schema.TaggedError<NotFound, { readonly brand: unique symbol }>()(
  "Grade.NotFound",
  { id: Id },
) {}

export const Refusal = Schema.Union([CourseNotChosen, OffScale, NotFound]);

export type Refusal = typeof Refusal.Type;

/**
 * The rules for the notebook's term: its school's settings and the grade level its course choice
 * pins, as `takes` from `CourseHistory.admitting` has it. None without one, or at a school whose state
 * core doesn't know.
 */
const rulesFor = Effect.fn("Grade.rulesFor")(function* (
  notebook: Notebook.Id,
  takes: Option.Option<CourseHistory.Kept>,
) {
  const tx = yield* Tx.Service;
  const owner = yield* tx.get(Notebook.Row, notebook, notebook);

  if (Option.isNone(takes) || Option.isNone(owner)) return Option.none<GradeRules.Rules>();

  const { schoolId } = owner.value;
  const school = yield* tx.get(School.Row, schoolId, schoolId);

  return GradeRules.forTerm(
    Option.getOrElse(school, () => ({})),
    takes.value.gradeLevel,
  );
});

/** The scale the term's rules enter grades on. None for a Lernentwicklungsbericht. */
export const termScale = (
  rules: Option.Option<GradeRules.Rules>,
): Option.Option<GradeRules.Graded> =>
  Option.flatMap(rules, ({ scale }) => (scale === "Report" ? Option.none() : Option.some(scale)));

/**
 * The scale a grade's value is on: its own, or for a row from before grades kept one, the only
 * scale that takes its value, such as Points for a 0 or a 12. A value both take is on `today`'s,
 * the term's scale now, as the device can't tell which grade level the term had back then.
 */
export const scaleOf = (
  grade: Pick<Row, "kind" | "value" | "endOfTerm" | "scale">,
  today: Option.Option<GradeRules.Graded>,
): Option.Option<GradeRules.Graded> => {
  if (grade.scale !== undefined) return Option.some(grade.scale);

  const fits = GradeRules.Graded.literals.filter((scale) =>
    GradeRules.accepts(scale, grade.kind, grade.value, grade.endOfTerm),
  );

  return fits.length === 1 ? Arr.head(fits) : today;
};

/** `scale` when it takes the grade's value for its kind (`GradeRules.accepts`). */
const requireOnScale = Effect.fnUntraced(function* (
  scale: Option.Option<GradeRules.Graded>,
  { kind, value, endOfTerm }: Pick<Row, "kind" | "value" | "endOfTerm">,
) {
  const fit = Option.getOrUndefined(
    Option.filter(scale, (each) => GradeRules.accepts(each, kind, value, endOfTerm)),
  );

  if (fit === undefined) return yield* OffScale.make({ kind, value });

  return fit;
});

const requireExisting = (notebook: Notebook.Id, id: Id) =>
  Effect.flatMap(Tx.Service, (tx) => tx.get(Row, notebook, id)).pipe(
    Effect.flatMap(
      Option.match({ onNone: () => Effect.fail(NotFound.make({ id })), onSome: Effect.succeed }),
    ),
  );

/**
 * Whether two grades are of one day and kind, so the student may replace one by the other. A
 * Zwischenstand and a Zeugnisnote are two kinds.
 */
export const alike = (
  one: Pick<Row, "kind" | "date" | "endOfTerm">,
  other: Pick<Row, "kind" | "date" | "endOfTerm">,
) =>
  one.kind === other.kind &&
  (one.endOfTerm === true) === (other.endOfTerm === true) &&
  CivilTime.order(one.date, other.date) === 0;

const entered = {
  notebook: Notebook.Id,
  id: Id,
  courseId: Course.Id,
  termId: Term.Id,
  kind: GradeRules.Kind,
  value: Schema.Finite,
  date: CivilTime.PlainDate,
  note: Schema.optional(Note),
  endOfTerm: Schema.optional(Schema.Boolean),
};

const Entered = Schema.Struct({
  ...entered,
  enteredAt: Schema.optional(CivilTime.Instant),
  scale: Schema.optional(GradeRules.Graded),
});

/** Inserts the grade on the scale it names, else on the term's, or refuses it, and answers its row. */
const insert = Effect.fn("Grade.insert")(function* ({
  notebook,
  id,
  endOfTerm,
  scale: typed,
  ...fields
}: typeof Entered.Type) {
  // Only a Gesamtnote can be the Zeugnisnote.
  const row = fields.kind === "Overall" && endOfTerm === true ? { ...fields, endOfTerm } : fields;
  const tx = yield* Tx.Service;
  const takes = yield* CourseHistory.admitting(notebook, row.termId, row.courseId);

  if (Option.isNone(takes)) {
    return yield* CourseNotChosen.make({ courseId: row.courseId, termId: row.termId });
  }

  const on = typed === undefined ? termScale(yield* rulesFor(notebook, takes)) : Option.some(typed);
  const scale = yield* requireOnScale(on, row);

  yield* tx.insert(Row, notebook, id, { ...row, scale });

  return { ...row, scale };
});

const added = {
  ...entered,
  enteredAt: CivilTime.Instant,
  replaces: Schema.Array(Id),
};

/**
 * Inserts the grade beside any the course has. Of the ids in `replaces`, which the student chose to
 * replace, it deletes those that still are the course's grades of that day, kind ({@link alike}) and
 * scale: another device may have changed one, or the Jahrgang, since.
 */
const insertReplacing = Effect.fn("Grade.insertReplacing")(function* ({
  replaces,
  ...grade
}: typeof Entered.Type & { readonly replaces: ReadonlyArray<Id> }) {
  const tx = yield* Tx.Service;

  const inserted = yield* insert(grade);

  yield* Effect.forEach(
    replaces,
    Effect.fnUntraced(function* (id) {
      const entry = yield* tx.get(Row, grade.notebook, id);

      const still = Option.exists(
        entry,
        (each) =>
          each.courseId === inserted.courseId &&
          each.termId === inserted.termId &&
          alike(each, inserted) &&
          Option.contains(scaleOf(each, Option.some(inserted.scale)), inserted.scale),
      );

      if (still && id !== grade.id) yield* tx.remove(Row, grade.notebook, id);
    }),
    { concurrency: 1, discard: true },
  );
});

/**
 * Adds a grade on the `scale` it was typed on. The command may wait on a device while another one corrects
 * the Jahrgang, and 2 points must not become the mark 2: it stays what it was, as a grade does that was
 * sent before the correction, and doesn't count in the Jahrgang's Schnitt.
 */
export const enter = Sync.mutator("grade.enter", {
  version: 1,
  args: Schema.Struct({ ...added, scale: GradeRules.Graded }),
  error: Schema.Union([CourseNotChosen, OffScale]),
  writes: [Row],
  spaces: (args) => [args.notebook],
  run: (args) => insertReplacing(args),
});

/**
 * Adds a grade as the app before {@link enter} did, on the scale the term has when it runs. It stays for
 * the commands that app queued offline, as {@link record} does.
 */
export const add = Sync.mutator("grade.add", {
  version: 1,
  args: Schema.Struct(added),
  error: Schema.Union([CourseNotChosen, OffScale]),
  writes: [Row],
  spaces: (args) => [args.notebook],
  run: (args) => insertReplacing(args),
});

/**
 * Adds a grade as the app before {@link add} did. It stays for the commands that app queued offline,
 * since the engine can't upgrade a queued command yet. That app deleted the course's Mitarbeit or
 * Gesamtnote of the same day without telling the student. This one deletes nothing, so a grade whose
 * deletion still waits is back after the update.
 */
export const record = Sync.mutator("grade.record", {
  version: 1,
  args: Schema.Struct(entered),
  error: Schema.Union([CourseNotChosen, OffScale]),
  writes: [Row],
  spaces: (args) => [args.notebook],
  run: (args) => Effect.asVoid(insert(args)),
});

/**
 * Changes the fields it is given and keeps the others. The course, the term and the scale stay, so
 * a grade of a course the student dropped, or of a Jahrgang they corrected since, can still be
 * corrected. The value is checked against the kind and the end-of-term mark the grade has after
 * the change, on the grade's scale (`scaleOf`), which a row without one keeps from then on.
 */
export const update = Sync.mutator("grade.update", {
  version: 1,
  args: Schema.Struct({
    notebook: Notebook.Id,
    id: Id,
    kind: Schema.optional(GradeRules.Kind),
    value: Schema.optional(Schema.Finite),
    date: Schema.optional(CivilTime.PlainDate),
    /**
     * `null` removes the note. Not `Schema.optional`, whose JSON codec would send an `undefined`
     * as `null` too.
     */
    note: Note.pipe(Schema.NullOr, Schema.optionalKey),
    endOfTerm: Schema.optional(Schema.Boolean),
  }),
  error: Schema.Union([OffScale, NotFound]),
  writes: [Row],
  spaces: (args) => [args.notebook],
  run: Effect.fn("Grade.update")(function* (args) {
    const current = yield* requireExisting(args.notebook, args.id);

    // `Tx.patch` removes a field given as `undefined`, so only given fields get a key.
    const changes: { -readonly [Field in keyof Row]?: Row[Field] } = {};

    if (args.kind !== undefined) changes.kind = args.kind;

    if (args.value !== undefined) changes.value = args.value;

    if (args.date !== undefined) changes.date = args.date;

    if (args.note !== undefined) changes.note = args.note ?? undefined;

    if (args.endOfTerm !== undefined) changes.endOfTerm = args.endOfTerm;

    // Only a Gesamtnote keeps the mark, also when another device's change of kind came first.
    const marked = current.endOfTerm !== undefined || changes.endOfTerm !== undefined;

    if ((changes.kind ?? current.kind) !== "Overall" && marked) changes.endOfTerm = undefined;

    if (
      changes.kind !== undefined ||
      changes.value !== undefined ||
      changes.endOfTerm !== undefined
    ) {
      const takes = yield* CourseHistory.takenIn(args.notebook, current.termId);
      const scale = scaleOf(current, termScale(yield* rulesFor(args.notebook, takes)));

      changes.scale = yield* requireOnScale(scale, {
        kind: changes.kind ?? current.kind,
        value: changes.value ?? current.value,
        endOfTerm: changes.endOfTerm ?? current.endOfTerm,
      });
    }

    const tx = yield* Tx.Service;

    yield* tx.patch(Row, args.notebook, args.id, changes);
  }),
});

/** Deleting a grade that is already gone succeeds, so a replay is harmless. */
const remove = Sync.mutator("grade.delete", {
  version: 1,
  args: Schema.Struct({ notebook: Notebook.Id, id: Id }),
  writes: [Row],
  spaces: (args) => [args.notebook],
  run: Effect.fn("Grade.delete")(function* ({ notebook, id }) {
    const tx = yield* Tx.Service;

    yield* tx.remove(Row, notebook, id);
  }),
});

export { remove as delete };

/**
 * A row as `Standing` counts it. Grades have no signatures yet (M4.3), so every grade the student
 * entered is confirmed.
 */
export const counted = (
  id: string,
  row: Pick<Row, "kind" | "value" | "date" | "enteredAt" | "endOfTerm">,
): Standing.Grade => ({
  id,
  kind: row.kind,
  value: row.value,
  date: row.date,
  enteredAt: row.enteredAt,
  endOfTerm: row.endOfTerm,
  confirmed: true,
});
