/**
 * Prüfungsfächer: the subjects a student takes as P1 to P5 in the Abitur, and the results of their
 * exams. P1 and P2 count twice in a Schnitt under Block I (`GradeRules.weight`), and all five make
 * the Abitur projection. They are the student's own data, so the table is encrypted, and they name
 * subjects, not courses, so one mark holds for every Halbjahr.
 */
import { Sync, Tx } from "@stu/sync";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Notebook } from "../notebook/Notebook.ts";
import { Subject } from "../school/Subject.ts";
import { GradeRules } from "./GradeRules.ts";

export * as ExamSubjects from "./ExamSubjects.ts";

/**
 * One per notebook, so two offline devices write the same row and the second replays its mark on
 * the first's. The server sees that the row exists, as it sees the profile's. A row id per subject
 * would show it which subjects they are.
 */
export const Row = Sync.table("ExamSubjects", {
  class: "encrypted",
  ids: "onePerSpace",
  fields: {
    p1: Schema.optional(Subject.Id),
    p2: Schema.optional(Subject.Id),
    p3: Schema.optional(Subject.Id),
    p4: Schema.optional(Subject.Id),
    p5: Schema.optional(Subject.Id),
    /**
     * Each exam's result by its subject, so a mark that moves leaves the result with the subject
     * the exam was in. One no mark names any more stays and counts again once one does.
     */
    results: Schema.optional(Schema.Record(Subject.Id, Schema.Finite)),
  },
  writableBy: { notebook: ["owner"] },
});

export type Row = Sync.Row<typeof Row>;

const fields = { 1: "p1", 2: "p2", 3: "p3", 4: "p4", 5: "p5" } as const;

/**
 * A subject is one Prüfungsfach at most, so it leaves every other mark among `among`, and the
 * subject that held the mark before loses it. A field given to `Tx.patch` as `undefined` goes.
 */
const assign = Effect.fn("ExamSubjects.assign")(function* (
  notebook: Notebook.Id,
  subjectId: Subject.Id,
  examSubject: GradeRules.ExamSubject | null,
  among: ReadonlyArray<GradeRules.ExamSubject>,
) {
  const tx = yield* Tx.Service;
  const id = Sync.idIn(Row, notebook);
  const existing = yield* tx.get(Row, notebook, id);

  if (Option.isNone(existing) && examSubject === null) return;

  const changes: { -readonly [Field in keyof Row]?: Row[Field] } = {};

  for (const field of among.map((each) => fields[each])) {
    if (Option.exists(existing, (row) => row[field] === subjectId)) changes[field] = undefined;
  }

  if (examSubject !== null) changes[fields[examSubject]] = subjectId;

  yield* Option.isNone(existing)
    ? tx.insert(Row, notebook, id, changes)
    : tx.patch(Row, notebook, id, changes);
});

/** Makes the subject one of P1 to P5, or none with `null`. */
export const choose = Sync.mutator("examSubjects.choose", {
  version: 1,
  args: Schema.Struct({
    notebook: Notebook.Id,
    subjectId: Subject.Id,
    examSubject: Schema.NullOr(GradeRules.ExamSubject),
  }),
  writes: [Row],
  spaces: (args) => [args.notebook],
  run: ({ notebook, subjectId, examSubject }) =>
    assign(notebook, subjectId, examSubject, GradeRules.ExamSubject.literals),
});

/**
 * P1 or P2 only, as the app before `choose` marked them. It stays for the commands that app queued
 * offline, since a mutator's arguments change only with a new version and the engine has no
 * upgrade from one version to the next yet. Like that app, it leaves P3 to P5 alone.
 */
export const mark = Sync.mutator("examSubjects.mark", {
  version: 1,
  args: Schema.Struct({
    notebook: Notebook.Id,
    subjectId: Subject.Id,
    examSubject: Schema.NullOr(Schema.Literals([1, 2])),
  }),
  writes: [Row],
  spaces: (args) => [args.notebook],
  run: ({ notebook, subjectId, examSubject }) => assign(notebook, subjectId, examSubject, [1, 2]),
});

/** The subject isn't one of P1 to P5, as when another device unmarked it first. */
export class NotExamSubject extends Schema.TaggedError<
  NotExamSubject,
  { readonly brand: unique symbol }
>()("ExamSubjects.NotExamSubject", { subjectId: Subject.Id }) {}

/** An exam result is a whole number of points from 0 to 15. */
export class OffScale extends Schema.TaggedError<OffScale, { readonly brand: unique symbol }>()(
  "ExamSubjects.OffScale",
  { points: Schema.Finite },
) {}

export const Refusal = Schema.Union([NotExamSubject, OffScale]);

export type Refusal = typeof Refusal.Type;

/**
 * Enters the Abitur exam result of a Prüfungsfach, or removes it with `null`. A result can go
 * also after the subject lost its mark, so none stays that the student can't reach.
 */
export const enterResult = Sync.mutator("examSubjects.enterResult", {
  version: 1,
  args: Schema.Struct({
    notebook: Notebook.Id,
    subjectId: Subject.Id,
    points: Schema.NullOr(Schema.Finite),
  }),
  error: Refusal,
  writes: [Row],
  spaces: (args) => [args.notebook],
  run: Effect.fn("ExamSubjects.enterResult")(function* ({ notebook, subjectId, points }) {
    const tx = yield* Tx.Service;
    const id = Sync.idIn(Row, notebook);
    const existing = yield* tx.get(Row, notebook, id);
    const { [subjectId]: _, ...others } = Option.getOrUndefined(existing)?.results ?? {};

    if (points === null) {
      if (Option.exists(existing, (row) => row.results?.[subjectId] !== undefined)) {
        yield* tx.patch(Row, notebook, id, { results: others });
      }

      return;
    }

    // An exam takes whole points, as a Klausur does.
    if (!GradeRules.accepts("Points", "Written", points)) return yield* OffScale.make({ points });

    if (!Option.exists(existing, (row) => bySubject(row).has(subjectId))) {
      return yield* NotExamSubject.make({ subjectId });
    }

    yield* tx.patch(Row, notebook, id, { results: { ...others, [subjectId]: points } });
  }),
});

/**
 * The Prüfungsfach of each subject a row marks. The app before P3 to P5 keeps them when it marks
 * P1 or P2, so a subject can hold two marks; its lowest counts, and the other stays open.
 */
export const bySubject = (
  row: Partial<Row> | undefined,
): ReadonlyMap<string, GradeRules.ExamSubject> => {
  const marks = new Map<string, GradeRules.ExamSubject>();

  for (const examSubject of GradeRules.ExamSubject.literals) {
    const subject = row?.[fields[examSubject]];

    if (subject !== undefined && !marks.has(subject)) marks.set(subject, examSubject);
  }

  return marks;
};

/**
 * The Prüfungsfach of a subject's Fach, and the subject that holds it, which a change of the mark
 * writes to: the subject itself, else one of its kind. A school may teach one Fach as another
 * subject in each Jahrgang, as IGS Lilienthal has MA1 and MA23.
 */
export const ofFach = (
  marks: ReadonlyMap<string, GradeRules.ExamSubject>,
  kinds: ReadonlyMap<string, Subject.Kind>,
  subject: string,
): Option.Option<{ readonly subject: string; readonly examSubject: GradeRules.ExamSubject }> =>
  Option.fromUndefinedOr(marks.get(subject)).pipe(
    Option.map((mark) => [subject, mark] as const),
    Option.orElse(() =>
      Option.fromUndefinedOr(kinds.get(subject)).pipe(
        Option.flatMap((kind) => Arr.findFirst(marks, ([other]) => kinds.get(other) === kind)),
      ),
    ),
    Option.map(([holder, examSubject]) => ({ subject: holder, examSubject })),
  );

/** The exam results a row holds, by subject. */
export const results = (row: Partial<Row> | undefined): ReadonlyMap<string, number> =>
  new Map(Object.entries(row?.results ?? {}));

/**
 * The courses among `courses` that a term's Kurswahl keeps, each with its Prüfungsfach: those of a
 * marked subject's Fach ({@link ofFach}), in a term whose Prüfungsfächer count. A student changes
 * a Prüfungsfach on Noten, where it is marked, so the Kurswahl can't drop one unseen.
 */
export const fixed = (
  marks: ReadonlyMap<string, GradeRules.ExamSubject>,
  kinds: ReadonlyMap<string, Subject.Kind>,
  rules: Option.Option<GradeRules.Rules>,
  courses: ReadonlyArray<{ readonly id: string; readonly subjectId?: string | undefined }>,
): ReadonlyMap<string, GradeRules.ExamSubject> =>
  new Map(
    GradeRules.countsExamSubjects(rules)
      ? courses.flatMap(({ id, subjectId }) =>
          Option.fromUndefinedOr(subjectId).pipe(
            Option.flatMap((subject) => ofFach(marks, kinds, subject)),
            Option.map(({ examSubject }) => [id, examSubject] as const),
            Option.toArray,
          ),
        )
      : [],
  );
