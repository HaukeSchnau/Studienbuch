/**
 * Prüfungsfächer: the subjects a student takes as P1 to P5 in the Abitur. P1 and P2 count twice in
 * a Schnitt under Block I (`GradeRules.weight`), and all five make the Abitur projection. They are
 * the student's own data, so the table is encrypted, and they name subjects, not courses, so one
 * mark holds for every Halbjahr.
 */
import { Ids, Sync, Tx } from "@stu/sync";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Notebook } from "../notebook/Notebook.ts";
import { Subject } from "../school/Subject.ts";
import { GradeRules } from "./GradeRules.ts";

export * as ExamSubjects from "./ExamSubjects.ts";

/**
 * One per notebook under `id`, so two offline devices write the same row and the second replays
 * its mark on the first's. The server sees that the row exists, as it sees the profile's.
 */
export const Row = Sync.table("ExamSubjects", {
  class: "encrypted",
  fields: {
    p1: Schema.optional(Subject.Id),
    p2: Schema.optional(Subject.Id),
    p3: Schema.optional(Subject.Id),
    p4: Schema.optional(Subject.Id),
    p5: Schema.optional(Subject.Id),
  },
  writableBy: { notebook: ["owner"] },
});

export type Row = Sync.Row<typeof Row>;

/**
 * Not the notebook's id: a space's rows share one range of ids, and `NotebookProfile` holds that
 * one. A row id per subject would show the server which subjects they are.
 */
export const id = Ids.Id.make("exam-subjects");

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
