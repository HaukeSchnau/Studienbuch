/**
 * The notebook's own copy of each Kurswahl, encrypted like the rest of the notebook. The server
 * deletes a school year's Kurswahlen once the year is over (M5.18), and the copy keeps past terms
 * in Noten and the Abitur projection. The app writes it from the Kurswahlen it holds (`unkept`,
 * `keep`); readers take `taken`.
 */
import { Ids, Sync, Tx } from "@stu/sync";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";
import type { Term } from "../school/Term.ts";
import { Enrollment } from "./Enrollment.ts";
import { Notebook } from "./Notebook.ts";

export * as CourseHistory from "./CourseHistory.ts";

/** A Kurswahl as the history keeps it: all of its fields. */
export const Kept = Schema.Struct(Enrollment.Row.fields);

export type Kept = typeof Kept.Type;

/**
 * One row per notebook under {@link id}, with every term's Kurswahl in one list, sorted by term.
 * A row per term would show the server which terms the notebook had after their Kurswahlen went.
 */
export const Row = Sync.table("CourseHistory", {
  class: "encrypted",
  fields: { enrollments: Schema.Array(Kept) },
  writableBy: { notebook: ["owner"] },
});

export type Row = Sync.Row<typeof Row>;

/**
 * Not the notebook's id, which `NotebookProfile` holds: the server keeps a space's encrypted rows
 * under one set of ids.
 */
export const id = Ids.Id.make("course-history");

/**
 * The copy `keep` stores: the Kurswahl's own fields, its courses sorted once each, and no class
 * key without a class, since a decoded row may carry one as `undefined`.
 */
const copyOf = ({ termId, gradeLevel, classId, courseIds }: Kept): Kept => {
  const copy = { termId, gradeLevel, courseIds: Arr.dedupe(courseIds).sort() };

  return classId === undefined ? copy : { ...copy, classId };
};

const equivalence = Schema.toEquivalence(Kept);

const same = (a: Kept, b: Kept) => equivalence(copyOf(a), copyOf(b));

const byTerm = Order.mapInput(Order.String, (kept: Kept) => kept.termId);

/**
 * Keeps one term's Kurswahl beside the other terms' copies; an equal copy writes nothing. Keeps of
 * two terms from two devices both end in the row, as the second replays on the first's. Once the
 * term's Kurswahl is gone its copy stays, so a device offline since an older choice can't replay it.
 */
export const keep = Sync.mutator("courseHistory.keep", {
  version: 1,
  args: Schema.Struct({ notebook: Notebook.Id, ...Enrollment.Row.fields }),
  writes: [Row],
  spaces: (args) => [args.notebook],
  run: Effect.fn("CourseHistory.keep")(function* ({ notebook, ...enrollment }) {
    const tx = yield* Tx.Service;
    const existing = yield* tx.get(Row, notebook, id);
    const kept = Option.match(existing, { onNone: () => [], onSome: (row) => row.enrollments });

    if (kept.some((each) => same(each, enrollment))) return;

    const current = yield* tx.get(Enrollment.Row, notebook, enrollment.termId);

    if (Option.isNone(current) && kept.some(({ termId }) => termId === enrollment.termId)) return;

    const enrollments = Arr.sort(
      [...kept.filter((each) => each.termId !== enrollment.termId), copyOf(enrollment)],
      byTerm,
    );

    yield* Option.isNone(existing)
      ? tx.insert(Row, notebook, id, { enrollments })
      : tx.patch(Row, notebook, id, { enrollments });
  }),
});

/** The Kurswahlen of `enrollments` whose copy in `kept` is missing or differs, for `keep`. */
export const unkept = <A extends Kept>(
  enrollments: ReadonlyArray<A>,
  kept: ReadonlyArray<Kept>,
): ReadonlyArray<A> =>
  enrollments.filter((enrollment) => !kept.some((each) => same(each, enrollment)));

/**
 * Each term's Kurswahl while the notebook holds it, and its copy in `kept` once the server deleted
 * it: the terms Noten and the Abitur projection count.
 */
export const taken = <A extends { readonly termId: string }>(
  enrollments: ReadonlyArray<A>,
  kept: ReadonlyArray<Kept>,
): ReadonlyArray<A | Kept> => [
  ...enrollments,
  ...kept.filter((each) => !enrollments.some(({ termId }) => termId === each.termId)),
];

/**
 * The term's Kurswahl in the notebook, or its copy once the server deleted it ({@link taken}). The
 * server's `Tx` can't read the history, so only encrypted tables' mutators call it.
 */
export const takenIn = Effect.fn("CourseHistory.takenIn")(function* (
  notebook: Notebook.Id,
  termId: Term.Id,
) {
  const tx = yield* Tx.Service;
  const enrollment = yield* tx.get(Enrollment.Row, notebook, termId);
  const history = yield* tx.get(Row, notebook, id);

  return Arr.findFirst(
    taken(
      Option.toArray(enrollment),
      Option.match(history, { onNone: () => [], onSome: (row) => row.enrollments }),
    ),
    (each) => each.termId === termId,
  );
});
