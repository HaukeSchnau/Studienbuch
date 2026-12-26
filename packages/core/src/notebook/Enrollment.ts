/**
 * Kurswahl: the courses a student takes in one term, with every required course of their class,
 * which the server keeps current as offerings change. It stays readable, because the server
 * derives course memberships from it, so `enrollment.set` and `enrollment.carry` are the mutators it runs
 * again.
 */
import { Sync, Tx } from "@stu/sync";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { CivilTime } from "../civil-time/CivilTime.ts";
import { Course } from "../school/Course.ts";
import { CourseOffering } from "../school/CourseOffering.ts";
import { ImportStatus } from "../school/ImportStatus.ts";
import { School } from "../school/School.ts";
import { SchoolClass } from "../school/SchoolClass.ts";
import { Term } from "../school/Term.ts";
import { Notebook } from "./Notebook.ts";

export * as Enrollment from "./Enrollment.ts";

/**
 * In the notebook space, one per term under the term's id, so two offline devices that choose
 * courses for one term write the same row, and a notebook reads one class's courses per term.
 */
export const Row = Sync.table("Enrollment", {
  class: "readable",
  fields: {
    termId: Term.Id,
    /** Pins the grading scale for the term, even when the student later repeats a year. */
    gradeLevel: School.GradeLevel,
    classId: Schema.optional(SchoolClass.Id),
    /** Sorted, without duplicates. */
    courseIds: Schema.Array(Course.Id),
  },
  writableBy: { notebook: ["owner"] },
});

export type Row = Sync.Row<typeof Row>;

/** The term isn't one of the notebook's school's, or the server never admitted the notebook. */
export class UnknownTerm extends Schema.TaggedError<
  UnknownTerm,
  { readonly brand: unique symbol }
>()("Enrollment.UnknownTerm", { termId: Term.Id }) {}

/**
 * The term ended before the school's day at its import's last read, so its course choice stays as
 * it was: last term's courses keep their lessons, and no class joins a past term after the fact.
 */
export class TermEnded extends Schema.TaggedError<TermEnded, { readonly brand: unique symbol }>()(
  "Enrollment.TermEnded",
  { termId: Term.Id },
) {}

/**
 * The grade level has classes in the term's school year and none of them was chosen, or the
 * chosen class isn't one of that grade level's.
 */
export class ClassRequired extends Schema.TaggedError<
  ClassRequired,
  { readonly brand: unique symbol }
>()("Enrollment.ClassRequired", {}) {}

/** The course isn't offered in that term to that grade level and class. */
export class CourseNotOffered extends Schema.TaggedError<
  CourseNotOffered,
  { readonly brand: unique symbol }
>()("Enrollment.CourseNotOffered", { courseId: Course.Id }) {}

/** Two chosen courses belong to one elective group, which allows one. */
export class TwoInOneGroup extends Schema.TaggedError<
  TwoInOneGroup,
  { readonly brand: unique symbol }
>()("Enrollment.TwoInOneGroup", { groupKey: Schema.String }) {}

/**
 * An id of the choice has none of the forms {@link isMadeId} admits, as text a modified app sends.
 * It names no id, because the command log keeps a refusal for 90 days.
 */
export class InvalidId extends Schema.TaggedError<InvalidId, { readonly brand: unique symbol }>()(
  "Enrollment.InvalidId",
  {},
) {}

export const Refusal = Schema.Union([
  UnknownTerm,
  TermEnded,
  ClassRequired,
  CourseNotOffered,
  TwoInOneGroup,
  InvalidId,
]);

export type Refusal = typeof Refusal.Type;

/**
 * Whether `classId` answers which class of a grade level: one of `ofGradeLevel`, its classes in the
 * term's school year, or none where it has none. `set` refuses anything else with `ClassRequired`.
 */
export const classFits = (
  ofGradeLevel: ReadonlyArray<{ readonly id: string }>,
  classId: SchoolClass.Id | undefined,
): boolean =>
  classId === undefined ? ofGradeLevel.length === 0 : ofGradeLevel.some(({ id }) => id === classId);

/** An elective group open to a chooser: its courses, of which they take at most one. */
export interface Group {
  readonly key: string;
  /** The chooser must take one of its courses, as one of its offerings says. */
  readonly required: boolean;
  /** In the offerings' order. */
  readonly courseIds: ReadonlyArray<Course.Id>;
}

/** Every group the offerings open to `chooser`, in the order they first appear. */
const openGroups = (
  offerings: ReadonlyArray<CourseOffering.Row>,
  chooser: CourseOffering.Chooser,
): ReadonlyArray<Group> => {
  const byKey = new Map<string, { required: boolean; courseIds: Array<Course.Id> }>();

  for (const offering of offerings) {
    if (offering.groupKey === undefined || !CourseOffering.isFor(offering, chooser)) continue;

    const group = byKey.get(offering.groupKey) ?? { required: false, courseIds: [] };

    group.required ||= offering.choiceRequired === true;
    group.courseIds.push(offering.courseId);
    byKey.set(offering.groupKey, group);
  }

  return [...byKey].map(([key, group]) => ({ key, ...group }));
};

/** A required group with one course open to the chooser leaves nothing to choose. */
const isChoice = (group: Group) => !group.required || group.courseIds.length > 1;

/**
 * The elective groups the term's `offerings` open to `chooser`, in the order they first appear. A
 * required group with one course open to them isn't a choice: {@link courses} takes that course.
 */
export const groups = (
  offerings: ReadonlyArray<CourseOffering.Row>,
  chooser: CourseOffering.Chooser,
): ReadonlyArray<Group> => openGroups(offerings, chooser).filter(isChoice);

/**
 * The course list `set` accepts for `chooser` out of `wanted`: every required course the term's
 * `offerings` open to it, the one course of a required group that opens only that one, and of
 * each other group the first wanted course, in the offerings' order. Sorted, as `set` keeps it.
 */
export const courses = (
  offerings: ReadonlyArray<CourseOffering.Row>,
  chooser: CourseOffering.Chooser,
  wanted: ReadonlySet<Course.Id>,
): ReadonlyArray<Course.Id> => {
  const required = offerings.flatMap((offering) =>
    offering.groupKey === undefined && CourseOffering.isFor(offering, chooser)
      ? [offering.courseId]
      : [],
  );

  const elective = openGroups(offerings, chooser).flatMap((group) =>
    isChoice(group) ? group.courseIds.filter((id) => wanted.has(id)).slice(0, 1) : group.courseIds,
  );

  return Arr.dedupe([...required, ...elective]).sort();
};

/**
 * The row as the term's `offerings` make it now: the required courses they open to its class, and
 * of its other courses those still offered to it, one per group. `set` writes rows this way, and
 * the server applies it to every enrollment of a school whose offerings a publish changed.
 */
export const asOffered = (row: Row, offerings: ReadonlyArray<CourseOffering.Row>): Row => ({
  ...row,
  courseIds: courses(offerings, row, new Set(row.courseIds)),
});

/**
 * The required groups open to `chooser` of which `chosen` holds no course, by key. The course step
 * waits for them. `set` accepts a choice that leaves one out, because the app one release back
 * doesn't ask for them and would show its refusal only as "Nicht übernommen" without a reason.
 */
export const unanswered = (
  offerings: ReadonlyArray<CourseOffering.Row>,
  chooser: CourseOffering.Chooser,
  chosen: ReadonlySet<Course.Id>,
): ReadonlyArray<string> =>
  groups(offerings, chooser).flatMap((group) =>
    group.required && !group.courseIds.some((id) => chosen.has(id)) ? [group.key] : [],
  );

/**
 * The school's day at its import's last read, which {@link ended} compares a term's end with. The
 * school's rows are the one clock the device and the server read alike and no device sets: a date
 * argument would be the device's own claim. None before an import published a Stand.
 */
export const lastRead = (
  school: Pick<School.Row, "timeZone"> | undefined,
  status: Option.Option<Pick<ImportStatus.Row, "observedAt">>,
): Option.Option<CivilTime.PlainDate> =>
  Option.map(status, ({ observedAt }) => School.today(school, DateTime.toEpochMillis(observedAt)));

/**
 * Whether `term` ended before the {@link lastRead} day. Without one, as at the dev shortcut's
 * schools, every term stays open.
 */
export const endedBy = (
  term: Pick<Term.Row, "dates">,
  day: Option.Option<CivilTime.PlainDate>,
): boolean => Option.exists(day, (each) => CivilTime.order(term.dates.end, each) < 0);

/** Whether `term` ended before the school's {@link lastRead} day, as `set` and `record` read it. */
export const ended = Effect.fn("Enrollment.ended")(function* (school: School.Id, term: Term.Row) {
  const tx = yield* Tx.Service;
  const status = yield* tx.get(ImportStatus.Row, school, school);
  const row = yield* tx.get(School.Row, school, school);

  return endedBy(term, lastRead(Option.getOrUndefined(row), status));
});

const Args = Schema.Struct({
  notebook: Notebook.Id,
  termId: Term.Id,
  gradeLevel: School.GradeLevel,
  classId: Schema.optional(SchoolClass.Id),
  courseIds: Schema.Array(Course.Id),
});

/**
 * Whether `id` has the form of every id the import and the server give a notebook and a school's
 * rows: a UUID, or a slug such as `2026-1` or `2026-11.2`, its dot from IGS's class names. It
 * stops text with a space, a capital or another sign, not a word spelled as a slug. `Args` can't
 * check it: its schema is the committed snapshot's.
 */
const isMadeId = Schema.is(Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9.-]{0,63}$/u)));

const idsOf = (args: typeof Args.Type) => [
  args.notebook,
  args.termId,
  ...(args.classId === undefined ? [] : [args.classId]),
  ...args.courseIds,
];

/**
 * Which terms a choice may name, asked once the notebook's school and the term are known: refusing
 * the term fails with `E`. {@link open} and {@link any} are the engine's; `courseHistory.record`
 * asks for an ended term without a Kurswahl.
 */
export type Terms<E> = (
  school: School.Id,
  term: Tx.Entry<Term.Row, Term.Id>,
) => Effect.Effect<void, E | Tx.Error, Tx.Service>;

/** Terms that haven't ended, as on every device. */
export const open: Terms<TermEnded> = Effect.fn("Enrollment.open")(function* (school, term) {
  if (yield* ended(school, term.row)) return yield* TermEnded.make({ termId: term.id });
});

/** Ended terms too, which only the server's own history writes, such as the demo's last year. */
export const any: Terms<never> = () => Effect.void;

/**
 * The row a choice of one term's courses makes, or why it can't: with the class's required courses
 * added ({@link asOffered}), so an empty list leaves every elective. It checks the ids' form, the
 * term, `terms`, the class, each course's offering and the elective groups, in that order, for
 * `set`, the demo seed and `courseHistory.record` alike.
 */
export const check = Effect.fn("Enrollment.check")(function* <E>(
  args: typeof Args.Type,
  terms: Terms<E>,
) {
  if (!idsOf(args).every(isMadeId)) return yield* InvalidId.make();

  const tx = yield* Tx.Service;

  const notebook = yield* tx.get(Notebook.Row, args.notebook, args.notebook);

  if (Option.isNone(notebook)) return yield* UnknownTerm.make({ termId: args.termId });

  const school = notebook.value.schoolId;
  const term = yield* tx.get(Term.Row, school, args.termId);

  if (Option.isNone(term)) return yield* UnknownTerm.make({ termId: args.termId });

  yield* terms(school, { id: args.termId, row: term.value });

  const classes = yield* tx.list(SchoolClass.Row, school, {
    index: "schoolYearId",
    equals: term.value.schoolYearId,
  });

  const ofGradeLevel = classes.filter(({ row }) => row.gradeLevel === args.gradeLevel);

  if (!classFits(ofGradeLevel, args.classId)) return yield* ClassRequired.make();

  const offerings = yield* tx.list(CourseOffering.Row, school, {
    index: "termId",
    equals: args.termId,
  });

  const offered = new Map<string, CourseOffering.Row>(
    offerings
      .filter(({ row }) => CourseOffering.isFor(row, args))
      .map(({ row }) => [row.courseId, row]),
  );

  const courseIds = Arr.dedupe(args.courseIds).sort();
  const groups = new Set<string>();

  for (const courseId of courseIds) {
    const offering = offered.get(courseId);

    if (offering === undefined) return yield* CourseNotOffered.make({ courseId });

    const { groupKey } = offering;

    if (groupKey !== undefined) {
      if (groups.has(groupKey)) return yield* TwoInOneGroup.make({ groupKey });

      groups.add(groupKey);
    }
  }

  return asOffered(
    { termId: args.termId, gradeLevel: args.gradeLevel, classId: args.classId, courseIds },
    offerings.map((entry) => entry.row),
  );
});

/** Chooses one term's courses ({@link check}), replacing the term's earlier choice. */
export const choose = Effect.fn("Enrollment.choose")(function* <E>(
  args: typeof Args.Type,
  terms: Terms<E>,
) {
  const tx = yield* Tx.Service;
  const row = yield* check(args, terms);
  const existing = yield* tx.get(Row, args.notebook, args.termId);

  yield* Option.isNone(existing)
    ? tx.insert(Row, args.notebook, args.termId, row)
    : tx.patch(Row, args.notebook, args.termId, row);
});

/** {@link choose} as a device's command, for a term that hasn't ended. */
export const set = Sync.mutator("enrollment.set", {
  version: 1,
  args: Args,
  error: Refusal,
  writes: [Row],
  // A malformed notebook id names no space, so `check` refuses it as `InvalidId` before the
  // engine's membership check could repeat it in `Sync.NotMember`.
  spaces: (args) => (isMadeId(args.notebook) ? [args.notebook] : []),
  run: (args) => choose(args, open),
});

/**
 * Saves the courses the app went on with in a term nobody answered for, as {@link set}, but writes only
 * while the term has no choice. The app sends it by itself, and it may wait on a device for days: an
 * answer the student gave elsewhere meanwhile stays.
 */
export const carry = Sync.mutator("enrollment.carry", {
  version: 1,
  args: Args,
  error: Refusal,
  writes: [Row],
  spaces: (args) => (isMadeId(args.notebook) ? [args.notebook] : []),
  run: Effect.fn("Enrollment.carry")(function* (args) {
    const tx = yield* Tx.Service;

    // `choose` refuses an id of another form.
    const answered =
      idsOf(args).every(isMadeId) && Option.isSome(yield* tx.get(Row, args.notebook, args.termId));

    if (!answered) yield* choose(args, open);
  }),
});

const choiceIn = (enrollments: ReadonlyArray<Row>, term: Tx.Entry<Term.Row>) =>
  Arr.findFirst(enrollments, ({ termId }) => termId === term.id);

/** The last choice made before `term` in its school year. */
export const before = (
  enrollments: ReadonlyArray<Row>,
  terms: ReadonlyArray<Tx.Entry<Term.Row>>,
  term: Tx.Entry<Term.Row>,
): Option.Option<Row> =>
  Option.flatMap(
    Term.previous(
      terms.filter((each) => Option.isSome(choiceIn(enrollments, each))),
      term,
    ),
    (last) => choiceIn(enrollments, last),
  );

/**
 * The terms without a course choice that follow one in their school year, each with the last choice
 * made before it. A new school year follows none: old choices end with the year they were made for,
 * and the student may have left.
 */
export const following = (
  enrollments: ReadonlyArray<Row>,
  terms: ReadonlyArray<Tx.Entry<Term.Row>>,
): ReadonlyArray<{ readonly term: Tx.Entry<Term.Row>; readonly last: Row }> =>
  terms.flatMap((term) =>
    Option.isSome(choiceIn(enrollments, term))
      ? []
      : Option.toArray(Option.map(before(enrollments, terms, term), (last) => ({ term, last }))),
  );

/**
 * The rows to read {@link following} terms with beside the chosen ones, so a new Halbjahr shows its
 * plan before the student has answered: the last choice as the term's `offerings` make it. Nothing
 * writes them (ADR 0061). A term gets none when it offers none of the last courses, or while the
 * device doesn't hold its offerings.
 */
export const carried = (
  enrollments: ReadonlyArray<Row>,
  terms: ReadonlyArray<Tx.Entry<Term.Row>>,
  offerings: ReadonlyArray<CourseOffering.Row>,
): ReadonlyArray<Row> =>
  following(enrollments, terms).flatMap(({ term, last }) => {
    const row = asOffered({ ...last, termId: Term.Id.make(term.id) }, offerings);

    return row.courseIds.some((id) => last.courseIds.includes(id)) ? [row] : [];
  });

/**
 * Whether a {@link carried} row holds a course that isn't among the `last` ones, such as project days of
 * the whole Jahrgang. The device gets its lessons only once the student has answered (`courseMembership`).
 */
export const hasMore = (
  { courseIds }: Pick<Row, "courseIds">,
  last: ReadonlyArray<Course.Id>,
): boolean => courseIds.some((id) => !last.includes(id));

/**
 * The rows of the Halbjahre that were over by the import's `lastRead` without an answer, as the app showed
 * them ({@link carried}), for `courseHistory.record`: their grades would leave the Schnitt once the year's
 * Kurswahlen are deleted. By then no lesson tells a course that ended from one that went on, so all stay.
 */
export const carriedToEnd = (
  enrollments: ReadonlyArray<Row>,
  terms: ReadonlyArray<Tx.Entry<Term.Row>>,
  offerings: ReadonlyArray<CourseOffering.Row>,
  lastRead: Option.Option<CivilTime.PlainDate>,
): ReadonlyArray<Row> =>
  carried(enrollments, terms, offerings).filter(({ termId }) =>
    terms.some((term) => term.id === termId && endedBy(term.row, lastRead)),
  );

/**
 * The courses a student takes on a date: those chosen for the term it falls in, or none while that
 * term has no course choice yet. Outside every term, as before the school's terms arrived, every
 * chosen course.
 */
export const chosenOn = <C extends string>(
  enrollments: ReadonlyArray<{ readonly termId: string; readonly courseIds: ReadonlyArray<C> }>,
  terms: ReadonlyArray<Tx.Entry<Term.Row>>,
  date: CivilTime.PlainDate,
): ReadonlyArray<C> =>
  Option.match(Term.containing(terms, date), {
    onNone: () => Arr.dedupe(enrollments.flatMap((enrollment) => enrollment.courseIds)),
    onSome: (term) =>
      Option.match(
        Arr.findFirst(enrollments, (enrollment) => enrollment.termId === term.id),
        { onNone: () => [], onSome: (enrollment) => enrollment.courseIds },
      ),
  });

/**
 * The members of a notebook read the Course space of every course its enrollments list. The server
 * applies the difference in every write of an enrollment, by a command or a publish, so a course
 * chosen offline shows once the push and the next pull went through. Past terms count too, so last
 * term's courses keep their lessons; the school year's end will take old choices back (M5.18).
 */
export const courseMembership = Sync.membershipRule({
  kind: Course.Space,
  role: "reader",
  from: Row,
  spaces: (entries) => entries.flatMap(({ row }) => row.courseIds),
});
