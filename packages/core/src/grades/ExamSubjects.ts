/**
 * Prüfungsfächer: the subjects a student takes as P1 and P2 in the Abitur, which count twice in a
 * Schnitt under Block I (`GradeRules.weight`). They are the student's own data, so the table is
 * encrypted, and they name subjects, not courses, so one mark holds for every Halbjahr.
 */
import { Ids, Sync, Tx } from "@stu/sync";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Notebook } from "../notebook/Notebook.ts";
import { Subject } from "../school/Subject.ts";
import type { GradeRules } from "./GradeRules.ts";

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
  },
  writableBy: { notebook: ["owner"] },
});

export type Row = Sync.Row<typeof Row>;

/**
 * Not the notebook's id: a space's rows share one range of ids, and `NotebookProfile` holds that
 * one. A row id per subject would show the server which subjects they are.
 */
export const id = Ids.Id.make("exam-subjects");

/** The marks a student sets here: P1 and P2, the two that count twice. */
export const Marked = Schema.Literals([1, 2]);

export type Marked = typeof Marked.Type;

const fields = { 1: "p1", 2: "p2" } as const;

/**
 * Makes the subject P1 or P2, or neither with `null`. A subject is one Prüfungsfach at most, so it
 * leaves the other mark, and the subject that held the mark before loses it.
 */
export const mark = Sync.mutator("examSubjects.mark", {
  version: 1,
  args: Schema.Struct({
    notebook: Notebook.Id,
    subjectId: Subject.Id,
    examSubject: Schema.NullOr(Marked),
  }),
  writes: [Row],
  spaces: (args) => [args.notebook],
  run: Effect.fn("ExamSubjects.mark")(function* ({ notebook, subjectId, examSubject }) {
    const tx = yield* Tx.Service;
    const existing = yield* tx.get(Row, notebook, id);

    if (Option.isNone(existing) && examSubject === null) return;

    // `Tx.patch` removes a field given as `undefined`.
    const changes: { -readonly [Field in keyof Row]?: Row[Field] } = {};

    for (const field of [fields[1], fields[2]]) {
      if (Option.exists(existing, (row) => row[field] === subjectId)) changes[field] = undefined;
    }

    if (examSubject !== null) changes[fields[examSubject]] = subjectId;

    yield* Option.isNone(existing)
      ? tx.insert(Row, notebook, id, changes)
      : tx.patch(Row, notebook, id, changes);
  }),
});

/** The Prüfungsfach of each subject a row marks. */
export const bySubject = (
  row: Pick<Row, "p1" | "p2"> | undefined,
): ReadonlyMap<string, GradeRules.ExamSubject> =>
  new Map([
    ...(row?.p2 === undefined ? [] : [[row.p2, 2] as const]),
    ...(row?.p1 === undefined ? [] : [[row.p1, 1] as const]),
  ]);
