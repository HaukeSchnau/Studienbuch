/**
 * The notebook's own copy of each Kurswahl, encrypted. The server deletes a year's Kurswahlen once
 * it is over (M5.18), and the copy keeps past terms in Noten and the Abitur projection. The app
 * copies the Kurswahlen it holds (`keep`), the student enters an ended term that had none
 * (`record`, `remove`), and readers take `takenBy`.
 */
import { Sync, Tx } from "@stu/sync";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";
import type { CivilTime } from "../civil-time/CivilTime.ts";
import type { Course } from "../school/Course.ts";
import { CourseOffering } from "../school/CourseOffering.ts";
import { Term } from "../school/Term.ts";
import { Enrollment } from "./Enrollment.ts";
import { Notebook } from "./Notebook.ts";

export * as CourseHistory from "./CourseHistory.ts";

/** A Kurswahl as the history keeps it: all of its fields. */
export const Kept = Schema.Struct(Enrollment.Row.fields);

export type Kept = typeof Kept.Type;

/**
 * One row per notebook, with every term's Kurswahl in one list, sorted by term. A row per term
 * would show the server which terms the notebook had after their Kurswahlen went.
 */
export const Row = Sync.table("CourseHistory", {
  class: "encrypted",
  ids: "onePerSpace",
  fields: { enrollments: Schema.Array(Kept) },
  writableBy: { notebook: ["owner"] },
});

export type Row = Sync.Row<typeof Row>;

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

/** The term hasn't ended, so its courses go through `enrollment.set`, which also grants lessons. */
export class TermOpen extends Schema.TaggedError<TermOpen, { readonly brand: unique symbol }>()(
  "CourseHistory.TermOpen",
  { termId: Term.Id },
) {}

/**
 * The notebook holds the term's Kurswahl, which `taken` prefers and `keep` copies over the entry,
 * so the term's courses stay what it chose until the year-end job deleted it.
 */
export class KurswahlHeld extends Schema.TaggedError<
  KurswahlHeld,
  { readonly brand: unique symbol }
>()("CourseHistory.KurswahlHeld", { termId: Term.Id }) {}

/** The choice holds no course, as for a Jahrgang the term offered nothing to. */
export class NoCourses extends Schema.TaggedError<NoCourses, { readonly brand: unique symbol }>()(
  "CourseHistory.NoCourses",
  { termId: Term.Id },
) {}

export const Refusal = Schema.Union([TermOpen, KurswahlHeld, NoCourses]);

export type Refusal = typeof Refusal.Type;

const Args = Schema.Struct({ notebook: Notebook.Id, ...Enrollment.Row.fields });

/**
 * Puts `entry` in the notebook's row in place of the term's earlier one, sorted by term. An equal
 * entry writes nothing.
 */
const put = Effect.fn("CourseHistory.put")(function* (notebook: Notebook.Id, entry: Kept) {
  const tx = yield* Tx.Service;
  const id = Sync.idIn(Row, notebook);
  const existing = yield* tx.get(Row, notebook, id);
  const kept = Option.match(existing, { onNone: () => [], onSome: (row) => row.enrollments });

  if (kept.some((each) => same(each, entry))) return;

  const enrollments = Arr.sort(
    [...kept.filter((each) => each.termId !== entry.termId), copyOf(entry)],
    byTerm,
  );

  yield* Option.isNone(existing)
    ? tx.insert(Row, notebook, id, { enrollments })
    : tx.patch(Row, notebook, id, { enrollments });
});

/**
 * Copies one term's Kurswahl beside the other terms' copies, but only while it is the term's
 * Kurswahl: a replay of an older or deleted choice writes nothing, nor does an equal copy. Copies
 * of two terms from two devices both end in the row, as the second replays on the first's.
 */
export const keep = Sync.mutator("courseHistory.keep", {
  version: 1,
  args: Args,
  writes: [Row],
  spaces: (args) => [args.notebook],
  run: Effect.fn("CourseHistory.keep")(function* ({ notebook, ...enrollment }) {
    const tx = yield* Tx.Service;
    const current = yield* tx.get(Enrollment.Row, notebook, enrollment.termId);

    if (!Option.exists(current, (each) => same(each, enrollment))) return;

    yield* put(notebook, enrollment);
  }),
});

const requireNoKurswahl = Effect.fn("CourseHistory.requireNoKurswahl")(function* (
  notebook: Notebook.Id,
  termId: Term.Id,
) {
  const tx = yield* Tx.Service;

  if (Option.isSome(yield* tx.get(Enrollment.Row, notebook, termId))) {
    return yield* KurswahlHeld.make({ termId });
  }
});

/** The terms `record` takes: ended ones whose Kurswahl the notebook doesn't hold. */
const past =
  (notebook: Notebook.Id): Enrollment.Terms<TermOpen | KurswahlHeld> =>
  (school, term) =>
    Effect.gen(function* () {
      if (!(yield* Enrollment.ended(school, term.row))) {
        return yield* TermOpen.make({ termId: term.id });
      }

      yield* requireNoKurswahl(notebook, term.id);
    });

const NotRecorded = Schema.Union([
  Enrollment.UnknownTerm,
  TermOpen,
  KurswahlHeld,
  Enrollment.ClassRequired,
  Enrollment.CourseNotOffered,
  Enrollment.TwoInOneGroup,
  Enrollment.InvalidId,
  NoCourses,
]);

/**
 * Enters the courses the student took in an ended term without a Kurswahl, such as a Halbjahr
 * before they used Studienbuch, with `enrollment.set`'s checks (`Enrollment.check`). It replaces
 * the term's earlier entry, so two devices that record one term end with the one that synced last,
 * and two terms from two devices both end in the row.
 */
export const record = Sync.mutator("courseHistory.record", {
  version: 1,
  args: Args,
  error: NotRecorded,
  writes: [Row],
  spaces: (args) => [args.notebook],
  run: Effect.fn("CourseHistory.record")(function* (args) {
    const entry = yield* Enrollment.check(args, past(args.notebook));

    if (entry.courseIds.length === 0) return yield* NoCourses.make({ termId: args.termId });

    yield* put(args.notebook, entry);
  }),
});

/**
 * Notes the courses the app read an ended term with that nobody answered for, as {@link record}, but
 * writes only while the notebook says nothing of the term: no Kurswahl, no entry, and none the student
 * took back ({@link remove}). The app sends it by itself, so a late one never undoes what they did.
 */
export const note = Sync.mutator("courseHistory.note", {
  version: 1,
  args: Args,
  error: NotRecorded,
  writes: [Row],
  spaces: (args) => [args.notebook],
  run: Effect.fn("CourseHistory.note")(function* (args) {
    const said = (yield* choices(args.notebook)).some(({ termId }) => termId === args.termId);

    if (!said) yield* record.run(args);
  }),
});

/**
 * Takes back a recorded term's courses. The entry stays with its Jahrgang and no course: a grade
 * another device files in the term meanwhile seals another row and commits too, and Noten still
 * shows it, under a course the term no longer lists. A term without an entry writes nothing.
 */
export const remove = Sync.mutator("courseHistory.remove", {
  version: 1,
  args: Schema.Struct({ notebook: Notebook.Id, termId: Term.Id }),
  error: KurswahlHeld,
  writes: [Row],
  spaces: (args) => [args.notebook],
  run: Effect.fn("CourseHistory.remove")(function* ({ notebook, termId }) {
    const tx = yield* Tx.Service;

    yield* requireNoKurswahl(notebook, termId);

    const history = yield* tx.get(Row, notebook, Sync.idIn(Row, notebook));

    const entry = Option.flatMap(history, (row) =>
      Arr.findFirst(row.enrollments, (each) => each.termId === termId),
    );

    if (Option.isNone(entry)) return;

    yield* put(notebook, { ...entry.value, courseIds: [] });
  }),
});

/** The Kurswahlen of `enrollments` whose copy in `kept` is missing or differs, for `keep`. */
export const unkept = <A extends Kept>(
  enrollments: ReadonlyArray<A>,
  kept: ReadonlyArray<Kept>,
): ReadonlyArray<A> =>
  enrollments.filter((enrollment) => !kept.some((each) => same(each, enrollment)));

/** Each term's Kurswahl while the notebook holds it, and its copy in `kept` once it is deleted. */
export const taken = <A extends { readonly termId: string }, K extends { readonly termId: string }>(
  enrollments: ReadonlyArray<A>,
  kept: ReadonlyArray<K>,
): ReadonlyArray<A | K> => [
  ...enrollments,
  ...kept.filter((each) => !enrollments.some(({ termId }) => termId === each.termId)),
];

/** What a device holds of the notebook's courses, for {@link takenBy}. */
export interface Held<A, K, C> {
  readonly terms: ReadonlyArray<Tx.Entry<Term.Row>>;
  /** The Kurswahlen, one per term at most. */
  readonly enrollments: ReadonlyArray<A>;
  /** The history's copies and recorded terms. */
  readonly kept: ReadonlyArray<K>;
  /** The rows of the terms without a choice that follow one of {@link taken} (`Enrollment.carried`). */
  readonly carried: ReadonlyArray<C>;
}

/**
 * The courses of each term as Noten, Fehlzeiten and the export read them on `today`: {@link taken},
 * and the last choice for a Halbjahr that has begun without one. Before its first day it would
 * stand there empty, so only the timetable looks ahead. `filed` are the reader's own entries.
 */
export const takenBy = <
  A extends { readonly termId: string },
  K extends { readonly termId: string },
  C extends { readonly termId: string },
>(
  { terms, enrollments, kept, carried }: Held<A, K, C>,
  today: CivilTime.PlainDate,
  filed: ReadonlyArray<{ readonly termId: string }>,
): ReadonlyArray<A | K | C> => {
  const holds = (termId: string) => (each: { readonly termId: string }) => each.termId === termId;

  // The year's end deletes the Kurswahlen, and a copy of the last one carries on into what the student
  // used. An empty Halbjahr may be from before that, so Noten asks for its courses.
  const years = new Set(
    terms.flatMap(({ id, row }) => (enrollments.some(holds(id)) ? [row.schoolYearId] : [])),
  );

  return taken(
    taken(enrollments, kept),
    carried.filter(({ termId }) =>
      terms.some(
        ({ id, row }) =>
          id === termId &&
          Term.hasBegun(row, today) &&
          (years.has(row.schoolYearId) || filed.some(holds(id))),
      ),
    ),
  );
};

/** The notebook's choices: its Kurswahlen, and the copies of those the server deleted. */
const choices = Effect.fn("CourseHistory.choices")(function* (notebook: Notebook.Id) {
  const tx = yield* Tx.Service;
  const enrollments = yield* tx.list(Enrollment.Row, notebook);
  const history = yield* tx.get(Row, notebook, Sync.idIn(Row, notebook));

  return taken(
    enrollments.map(({ row }) => row),
    Option.match(history, { onNone: () => [], onSome: (row) => row.enrollments }),
  );
});

/** The term's row in `Enrollment.carried`, as if it had no choice of its own. */
const carriedInto = Effect.fn("CourseHistory.carriedInto")(function* (
  notebook: Notebook.Id,
  termId: Term.Id,
) {
  const tx = yield* Tx.Service;
  const held = yield* tx.get(Notebook.Row, notebook, notebook);

  if (Option.isNone(held)) return Option.none();

  const others = (yield* choices(notebook)).filter((each) => each.termId !== termId);
  const terms = yield* tx.list(Term.Row, held.value.schoolId);

  const offerings = yield* tx.list(CourseOffering.Row, held.value.schoolId, {
    index: "termId",
    equals: termId,
  });

  return Arr.findFirst(
    Enrollment.carried(
      others,
      terms,
      offerings.map(({ row }) => row),
    ),
    (each) => each.termId === termId,
  );
});

/**
 * The term's Kurswahl in the notebook, its copy once the server deleted it ({@link taken}), or the
 * last one for a Halbjahr without any. The server's `Tx` can't read the history, so only encrypted
 * tables' mutators call it.
 */
export const takenIn = Effect.fn("CourseHistory.takenIn")(function* (
  notebook: Notebook.Id,
  termId: Term.Id,
) {
  const own = Arr.findFirst(yield* choices(notebook), (each) => each.termId === termId);

  return Option.isSome(own) ? own : yield* carriedInto(notebook, termId);
});

/**
 * The choice by which a new entry of the term may name the course, with the Jahrgang the student had it
 * in: the term's own ({@link takenIn}), else last Halbjahr's, as {@link notTaken} explains.
 */
export const admitting = Effect.fn("CourseHistory.admitting")(function* (
  notebook: Notebook.Id,
  termId: Term.Id,
  courseId: Course.Id,
) {
  const holds = ({ courseIds }: Kept) => courseIds.includes(courseId);
  const own = Option.filter(yield* takenIn(notebook, termId), holds);

  return Option.isSome(own) ? own : Option.filter(yield* carriedInto(notebook, termId), holds);
});

/**
 * The first of `courseIds` that a new entry of the term can't name: one the student neither takes in
 * it, as `takes` from {@link takenIn} says, nor took last Halbjahr while it is still offered. An
 * entry made before the student answered replays on the answer once that arrives, and stays when it
 * drops the course.
 */
export const notTaken = Effect.fn("CourseHistory.notTaken")(function* (
  notebook: Notebook.Id,
  termId: Term.Id,
  takes: Option.Option<Kept>,
  courseIds: ReadonlyArray<Course.Id>,
) {
  const outside = (row: Option.Option<Kept>, ids: ReadonlyArray<Course.Id>) =>
    ids.filter((id) => !Option.exists(row, (each) => each.courseIds.includes(id)));

  const others = outside(takes, courseIds);

  // Most entries end here, without reading the term's offerings.
  return others.length === 0
    ? Option.none()
    : Arr.head(outside(yield* carriedInto(notebook, termId), others));
});
