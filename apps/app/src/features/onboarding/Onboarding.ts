import {
  CivilTime,
  type Course,
  CourseHistory,
  type CourseOffering,
  Enrollment,
  ExamSubjects,
  GradeRules,
  type Notebook,
  type NotebookProfile,
  type School,
  type SchoolClass,
  Subject,
  type Teacher,
  Term,
  TermChange,
} from "@stu/core";
import type { Tx } from "@stu/sync";
import * as Arr from "effect/Array";
import * as Data from "effect/Data";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import type { NextTermPlan } from "../course-history/NextTermPlan.ts";

// The answers of the first start after sign-up, in the Flutter app's order: name, Jahrgang and
// "volljährig", then Klasse and the elective courses. The name and "volljährig" go to the encrypted
// profile (`notebookProfile.update`), Jahrgang, Klasse and courses to the readable course choice
// (`enrollment.set`), whose checks the server runs again.

export * as Onboarding from "./Onboarding.ts";

/** What the device holds of the student's notebook. */
export interface Student {
  readonly id: Notebook.Id;
  readonly schoolName: string;
  readonly profile: {
    readonly displayName?: string | undefined;
    readonly adult?: boolean | undefined;
  };
  /** The latest refused course choice, which the course step shows. */
  readonly refused: Option.Option<Refused>;
  /** The Prüfungsfach of each marked subject (`ExamSubjects.bySubject`). */
  readonly examSubjects: ReadonlyMap<string, GradeRules.ExamSubject>;
}

/** What the change of Halbjahr asks the student (`TermChange`), with what that Halbjahr offers. */
export interface Asked {
  readonly change: Exclude<TermChange.Change, { readonly _tag: "None" }>;
  /** Its `previous` is what goes on of the last choice, which the step starts from. */
  readonly term: TermChoices;
  /** The last Halbjahr's courses, the missing ones among them. */
  readonly last: ReadonlyArray<Course.Id>;
  readonly dates: CivilTime.DateRange;
}

/** What the device holds of the student's notebook and school on one day. */
export interface Snapshot extends Student {
  /** The day's term, when the day is in one, with everything that can be chosen in it. */
  readonly term: Option.Option<TermChoices>;
  readonly asked: Option.Option<Asked>;
  /** The Halbjahr in which a course of theirs is missing, or may be, as its plan is still too short. */
  readonly lacking: CivilTime.DateRange | undefined;
  /** The Halbjahr to come once its courses are chosen, which the edit in Profil doesn't have. */
  readonly ahead: Option.Option<TermChoices>;
  /** The refused choice for the Halbjahr to come, which the Übersicht shows, as no step does. */
  readonly refusedAhead: Option.Option<Refused>;
}

/** The school's rows of every term and the notebook's course choices, which {@link on} reads. */
export interface SchoolRows {
  readonly settings: GradeRules.Settings;
  /** The school has a timetable: the import wrote its Stand (`ImportStatus`). */
  readonly published: boolean;
  readonly terms: ReadonlyArray<Tx.Entry<Term.Row>>;
  readonly classes: TermChoices["classes"];
  readonly offerings: ReadonlyArray<CourseOffering.Row>;
  readonly courses: ReadonlyMap<string, Course.Row>;
  readonly subjects: ReadonlyMap<string, Subject.Row>;
  readonly teachers: ReadonlyMap<string, Teacher.Row>;
  /** One per term at most. */
  readonly enrollments: ReadonlyArray<Enrollment.Row>;
  /** The notebook's history (`CourseHistory`), which {@link steps} starts from. */
  readonly kept: ReadonlyArray<CourseHistory.Kept>;
}

/** A refused course choice, to show and then dismiss. */
export interface Refused {
  /** The term it was for, unless its arguments can't be read. */
  readonly termId: string | undefined;
  readonly clientId: string;
  readonly mutationId: number;
  readonly reason: { readonly _tag: string };
}

/** What a wait is for: the school's first rows (`school`), or the student's own notebook. */
interface Wait {
  readonly school: boolean;
}

/**
 * The device before its first sync or while the notebook's profile is still sealed (`Waiting`),
 * an account no school admitted yet (`NoSchool`), or the notebook with its school's rows.
 */
export type Reading = Data.TaggedEnum<{
  Waiting: Wait;
  NoSchool: {};
  Ready: { readonly snapshot: Snapshot };
}>;

export const Reading = Data.taggedEnum<Reading>();

/** What the device holds, read in one go: a {@link Reading} for every day. */
export type Held = Data.TaggedEnum<{
  Waiting: Wait;
  NoSchool: {};
  Ready: {
    readonly student: Student;
    readonly school: SchoolRows;
    /** The notebook's first rows are still arriving, so one it lacks may come yet. */
    readonly arriving: boolean;
  };
}>;

export const Held = Data.taggedEnum<Held>();

/**
 * The reading on `today`, with the term that holds it and what the change of Halbjahr asks by the
 * lessons `ahead`. Today comes from the clock rather than the read, so a screen left open across a
 * term's end shows the new term from the school's midnight.
 */
export const on = (held: Held, today: CivilTime.PlainDate, ahead: NextTermPlan.Held): Reading => {
  if (held._tag !== "Ready") return held;

  const { school, student } = held;
  const change = TermChange.on({ ...school, plan: ahead.plan }, today);
  const about = askedOn(school, student, change);
  // A course whose lessons are still on their way looks like one that ended. Nothing is asked yet.
  const asked = ahead.arriving ? Option.none() : about;

  // The step of a Halbjahr that begins with a new choice starts from what goes on (`Asked`).
  const term = Option.map(termOn(school, student, today), (each) =>
    Option.match(asked, {
      onNone: () => each,
      onSome: ({ term: begun }) => (begun.id === each.id ? begun : each),
    }),
  );

  const chosen = Option.flatMap(
    Arr.findFirst(
      school.terms,
      ({ id, row }) =>
        !Term.hasBegun(row, today) && school.enrollments.some(({ termId }) => termId === id),
    ),
    ({ id }) => termChoices(school, student, id, school.enrollments),
  );

  // The course step asks about today's Halbjahr, so a refusal for the one to come shows elsewhere.
  const isLater = ({ termId }: Refused) =>
    termId !== undefined &&
    school.terms.some(({ id, row }) => id === termId && !Term.hasBegun(row, today));

  const ready = Reading.Ready({
    snapshot: {
      ...student,
      refused: Option.filter(student.refused, (each) => !isLater(each)),
      term,
      asked,
      lacking:
        change._tag === "None"
          ? change.tooShort
          : Option.getOrUndefined(Option.filter(about, (each) => each.change._tag !== "Same"))
              ?.dates,
      ahead: chosen,
      refusedAhead: Option.filter(student.refused, isLater),
    },
  });

  // A name or course choice the notebook's later pages hold would be asked for again.
  return held.arriving && next(ready) !== "done" ? Reading.Waiting({ school: false }) : ready;
};

const askedOn = (
  school: SchoolRows,
  student: Student,
  change: TermChange.Change,
): Option.Option<Asked> => {
  if (change._tag === "None") return Option.none();

  return Option.all({
    term: termChoices(school, student, change.termId, school.enrollments),
    dates: Option.map(
      Arr.findFirst(school.terms, ({ id }) => id === change.termId),
      ({ row }) => row.dates,
    ),
  }).pipe(
    Option.map(({ term, dates }) => ({
      change,
      dates,
      last: Option.match(term.previous, {
        onNone: (): ReadonlyArray<Course.Id> => [],
        onSome: ({ courseIds }) => courseIds,
      }),
      term: { ...term, previous: Option.some(change.row) },
    })),
  );
};

/** What can be chosen in `term`, starting from `enrollment`, else `previous`. */
const choicesIn = (
  school: SchoolRows,
  { examSubjects }: Student,
  term: Tx.Entry<Term.Row>,
  enrollment: Option.Option<Enrollment.Row>,
  previous: Option.Option<Enrollment.Row>,
): TermChoices => ({
  id: Term.Id.make(term.id),
  name: term.row.name,
  classes: school.classes.filter((each) => each.schoolYearId === term.row.schoolYearId),
  offerings: school.offerings.filter((each) => each.termId === term.id),
  courses: school.courses,
  subjects: school.subjects,
  teachers: school.teachers,
  settings: school.settings,
  published: school.published,
  examSubjects,
  enrollment,
  previous,
});

const termOn = (
  school: SchoolRows,
  student: Student,
  today: CivilTime.PlainDate,
): Option.Option<TermChoices> =>
  Option.map(Term.containing(school.terms, today), (term) => {
    const choiceIn = (termId: string) =>
      Arr.findFirst(school.enrollments, (each) => each.termId === termId);

    return choicesIn(
      school,
      student,
      term,
      choiceIn(term.id),
      Option.flatMap(Term.previous(school.terms, term), (before) => choiceIn(before.id)),
    );
  });

/**
 * The steps for one term, whichever day it is: an ended one without a Kurswahl, as Noten's "Kurse
 * eintragen" and "Kurse ändern" open them, or the one to come (`TermChangeScreen`). From its own courses,
 * else from its school year's other term's. `None` for a term the school doesn't have.
 */
export const steps = (held: Held, termId: string): Option.Option<Snapshot> => {
  if (held._tag !== "Ready") return Option.none();

  const { school, student } = held;

  const taken = CourseHistory.taken(school.enrollments, school.kept).filter(
    (each) => each.courseIds.length > 0,
  );

  return Option.map(termChoices(school, student, termId, taken), (term) => ({
    ...student,
    refused: Option.filter(student.refused, (each) => each.termId === termId),
    term: Option.some(term),
    asked: Option.none(),
    lacking: undefined,
    ahead: Option.none(),
    refusedAhead: Option.none(),
  }));
};

/** What can be chosen in the term `termId`, from its choice of `chosen`, else its school year's other. */
const termChoices = (
  school: SchoolRows,
  student: Student,
  termId: string,
  chosen: ReadonlyArray<Enrollment.Row>,
): Option.Option<TermChoices> => {
  const choiceIn = (id: string) => Arr.findFirst(chosen, (each) => each.termId === id);

  return Option.map(
    Arr.findFirst(school.terms, (each) => each.id === termId),
    (term) =>
      choicesIn(
        school,
        student,
        term,
        choiceIn(term.id),
        Arr.findFirst(
          school.terms.filter(
            (each) => each.row.schoolYearId === term.row.schoolYearId && each.id !== term.id,
          ),
          (each) => Option.isSome(choiceIn(each.id)),
        ).pipe(Option.flatMap((each) => choiceIn(each.id))),
      ),
  );
};

/**
 * The name the home greets with: `None` only while the first reading loads. A reading that failed
 * greets without a name, as the onboarding gate lets the student in then.
 */
export const greeting = (reading: AsyncResult.AsyncResult<Reading, unknown>) =>
  AsyncResult.isInitial(reading)
    ? Option.none()
    : reading.pipe(
        AsyncResult.value,
        Option.flatMap((now) =>
          now._tag === "Ready"
            ? Option.fromNullishOr(now.snapshot.profile.displayName)
            : Option.none(),
        ),
        Option.some,
      );

/**
 * The answers to write: both for a notebook without a profile, else only those that changed. An
 * answer the notebook holds, written again, could undo a change made on another device meanwhile.
 * A profile without "volljährig" reads as "Nein", as the first step shows it.
 */
export const profileChange = (
  profile: Snapshot["profile"],
  displayName: NotebookProfile.DisplayName,
  adult: boolean,
) => {
  const first = profile.displayName === undefined;

  const changes: { -readonly [Field in keyof NotebookProfile.Row]?: NotebookProfile.Row[Field] } =
    {};

  if (first || displayName !== profile.displayName) changes.displayName = displayName;

  if (first || adult !== (profile.adult ?? false)) changes.adult = adult;

  return Object.keys(changes).length === 0 ? Option.none() : Option.some(changes);
};

/**
 * The course choice to write, unless the term holds it already, as when an edit in Profil changed
 * only the name: written again, it could undo a change made on another device meanwhile.
 */
export const choiceChange = <C extends Omit<Enrollment.Row, "termId">>(
  term: TermChoices,
  choice: C,
): Option.Option<C> =>
  Option.exists(
    term.enrollment,
    (stored) =>
      stored.gradeLevel === choice.gradeLevel &&
      stored.classId === choice.classId &&
      stored.courseIds.join() === choice.courseIds.join(),
  )
    ? Option.none()
    : Option.some(choice);

/** The id of the term the reading's day is in. */
export const termOf = (reading: Reading): Option.Option<Term.Id> =>
  reading._tag === "Ready" ? Option.map(reading.snapshot.term, (term) => term.id) : Option.none();

/** What the change of Halbjahr asks about the term `termId`, if it does. */
export const askedAbout = (
  reading: AsyncResult.AsyncResult<Reading, unknown>,
  termId: string,
): Option.Option<Asked> =>
  reading.pipe(
    AsyncResult.value,
    Option.flatMap((now) => (now._tag === "Ready" ? now.snapshot.asked : Option.none())),
    Option.filter(({ term }) => term.id === termId),
  );

/** Whether the slip on the Übersicht asks about the new Halbjahr, not the course step. */
export const asksOnSlip = (reading: AsyncResult.AsyncResult<Reading, unknown>): boolean =>
  reading.pipe(
    AsyncResult.value,
    Option.exists(
      (now) =>
        now._tag === "Ready" &&
        Option.exists(now.snapshot.asked, ({ change }) => change._tag !== "Choose"),
    ),
  );

/** The Halbjahr that waits for the course step because none of the last courses is offered in it. */
export const unchosen = (
  reading: AsyncResult.AsyncResult<Reading, unknown>,
): Option.Option<CivilTime.DateRange> =>
  reading.pipe(
    AsyncResult.value,
    Option.flatMap((now) => (now._tag === "Ready" ? now.snapshot.asked : Option.none())),
    Option.filter(({ change }) => change._tag === "Choose"),
    Option.map(({ dates }) => dates),
  );

/** {@link Snapshot}'s `lacking`, for `Timetable.Plan`'s. */
export const lacking = (
  reading: AsyncResult.AsyncResult<Reading, unknown>,
): CivilTime.DateRange | undefined =>
  reading.pipe(
    AsyncResult.value,
    Option.map((now) => (now._tag === "Ready" ? now.snapshot.lacking : undefined)),
    Option.getOrUndefined,
  );

/** When this device first showed the slip that says what the app saves, and for which Halbjahr. */
export interface Shown {
  readonly termId?: string;
  readonly on?: CivilTime.PlainDate;
}

/**
 * What the device notes about the slip it shows on `today`, where that differs from `shown`. A slip that
 * names a course takes the day back, so that the app never saves what it didn't say for two weeks.
 */
export const noted = (
  { asked }: Pick<Snapshot, "asked">,
  shown: Shown,
  today: CivilTime.PlainDate,
): Option.Option<Shown> =>
  Option.flatMap(asked, ({ change }) => {
    const next = change._tag === "Same" ? { termId: change.termId, on: today } : {};

    return next.termId === shown.termId ? Option.none() : Option.some(next);
  });

/**
 * The Kurswahl the app saves for a student who saw the slip and didn't answer for two school weeks
 * (`TermChange.savesOn`), by a pull on `pulledOn`: an older one may have missed an answer.
 */
export const unanswered = (
  { asked }: Pick<Snapshot, "asked">,
  plan: NextTermPlan.Held["plan"],
  shown: Shown,
  pulledOn: CivilTime.PlainDate,
): Option.Option<Enrollment.Row> =>
  Option.gen(function* () {
    const { change, dates } = yield* asked;

    if (change._tag !== "Same" || shown.termId !== change.termId || shown.on === undefined) {
      return yield* Option.none();
    }

    const from = yield* TermChange.savesOn(plan, dates, shown.on);

    return CivilTime.order(from, pulledOn) <= 0 ? change.row : yield* Option.none();
  });

/**
 * The Halbjahre without courses of their own that are read with those of `termId`
 * (`Enrollment.carried`), so that a correction of `termId` would change them too.
 */
export const readWith = (
  { enrollments, kept, terms, offerings }: SchoolRows,
  termId: string,
): ReadonlyArray<Enrollment.Row> => {
  const taken = CourseHistory.taken(enrollments, kept);
  const following = Enrollment.following(taken, terms);

  return Enrollment.carried(taken, terms, offerings).filter((row) =>
    following.some(({ term, last }) => term.id === row.termId && last.termId === termId),
  );
};

/** The Halbjahre that ended without an answer (`Enrollment.carriedToEnd`) and have no entry yet. */
export const ended = (
  held: Held,
  { arriving, lastRead }: NextTermPlan.Held,
): ReadonlyArray<Enrollment.Row> =>
  held._tag !== "Ready" || held.arriving || arriving
    ? []
    : Enrollment.carriedToEnd(
        held.school.enrollments,
        held.school.terms,
        held.school.offerings,
        lastRead,
      ).filter(
        ({ termId, courseIds }) =>
          courseIds.length > 0 && !held.school.kept.some((each) => each.termId === termId),
      );

/**
 * The name each course shows with that is open to the student or among `others`, as its sticker in the
 * course step says it: the subject's, with its letters where two of them share one (`bySubject`).
 */
export const courseNames = (
  term: TermChoices,
  others: ReadonlyArray<Course.Id>,
): ReadonlyMap<string, string> => {
  const open = Option.match(earlier(term), {
    onNone: () => [],
    onSome: (row) => Enrollment.groups(term.offerings, { ...row, termId: term.id }),
  });

  const ids = Arr.dedupe([...others, ...open.flatMap(({ courseIds }) => courseIds)]);

  return new Map(
    bySubject(ids.map((id) => electiveOf(term, id))).flatMap(({ name, courses }) =>
      courses.map(({ courseId }) => [courseId, name] as const),
    ),
  );
};

const electiveOf = (term: TermChoices, courseId: Course.Id): Elective => {
  const course = term.courses.get(courseId);

  return {
    courseId,
    course: course?.name ?? courseId,
    subject: Option.fromNullishOr(term.subjects.get(course?.subjectId ?? "")),
    teachers: [],
    examSubject: Option.none(),
  };
};

/** The names of an offering's teachers, as students know them. */
export const teachersOf = (term: TermChoices, ids: ReadonlyArray<Teacher.Id>) =>
  ids
    .flatMap((id) => {
      const teacher = term.teachers.get(id);

      return teacher === undefined ? [] : [teacher.displayName ?? teacher.shortName];
    })
    .sort((a, b) => a.localeCompare(b, "de"));

/** A missing subject and the new courses that may stand for its old one. */
export interface Instead {
  readonly subject: string;
  readonly courseIds: ReadonlyArray<string>;
}

/** The missing subjects that have new courses, by name (`TermChange`). */
export const instead = (asked: Snapshot["asked"]): ReadonlyArray<Instead> =>
  Option.match(asked, {
    onNone: () => [],
    onSome: ({ change, term, last }) => {
      if (change._tag !== "Named") return [];

      const names = courseNames(term, last);

      return change.missing.flatMap(({ courseId, instead: courseIds }) =>
        courseIds.length === 0 ? [] : [{ subject: names.get(courseId) ?? "", courseIds }],
      );
    },
  });

/** Whether the reading's day is in the term `termId`. */
export const inTerm = (reading: Reading, termId: string) =>
  Option.contains(termOf(reading), termId);

/** Where the first start stands: "done" lets the student into the app. */
export type Step = "waiting" | "who" | "courses" | "done";

/**
 * The step the student is on. The name comes first. Then a course choice for today's term is
 * required whenever the term offers courses to some grade, unless the last one goes on into it
 * (`TermChange`), and one the server refused, or this device after its steps had gone, brings the
 * course step back. So does one from before its Jahrgang had a course ({@link neverAsked}).
 */
export const next = (reading: Reading): Step => {
  if (reading._tag === "Waiting") return "waiting";

  if (reading._tag === "NoSchool") return "done";

  const { profile, term, refused, asked } = reading.snapshot;

  if (profile.displayName === undefined) return "who";

  if (Option.isSome(refused)) return "courses";

  return Option.exists(term, (choices) =>
    Option.match(choices.enrollment, {
      onNone: () =>
        gradeLevels(choices).length > 0 &&
        (Option.isNone(choices.previous) ||
          Option.exists(
            asked,
            (each) => each.change._tag === "Choose" && each.term.id === choices.id,
          )),
      onSome: (chosen) => neverAsked(choices, chosen),
    }),
  )
    ? "courses"
    : "done";
};

/**
 * Whether a Kurswahl was saved while its Jahrgang had no course yet, and by now has one to choose. It
 * keeps the Jahrgang and class, by which the server adds the required courses, so it holds those or
 * none. Nobody leaves it so on purpose: the course step waits for each group with a choice that must be
 * made, and for a subject where none is required.
 */
const neverAsked = (term: TermChoices, chosen: Enrollment.Row) => {
  const of = chooser(term, chosen.gradeLevel, Option.fromNullishOr(chosen.classId));

  if (chosen.courseIds.length === 0) return electiveGroups(term, of).length > 0;

  const added = new Set(Enrollment.courses(term.offerings, of, new Set()));

  return chosen.courseIds.every((id) => added.has(id)) && missing(term, chosen).length > 0;
};

/**
 * Whether the first start asks about a Notfallkarte before the name (D39). A student with a name,
 * as at a term's change, has passed it, and so has one who declined it or made a card on this
 * device. Whether the account holds a card already is the server's to say, so the step asks it.
 */
export const asksForCard = (snapshot: Snapshot, passed: boolean) =>
  snapshot.profile.displayName === undefined && !passed;

/** The answers of the course step, which hold for one Jahrgang. */
export interface LevelAnswers {
  readonly classId: string | null;
  readonly chosen: ReadonlyArray<string> | null;
}

/**
 * The dial turned `from` a Jahrgang, answered with `now`, `to` another, which it may only pass on its
 * way: `given` keeps each one's answers, so turned back to it they are there again.
 */
export const turned = (
  given: ReadonlyMap<number, LevelAnswers>,
  from: Option.Option<number>,
  now: LevelAnswers,
  to: number,
) => {
  const all = Option.match(from, {
    onNone: () => given,
    onSome: (level) => new Map([...given, [level, now] as const]),
  });

  return { given: all, answers: all.get(to) ?? { classId: null, chosen: null } };
};

export interface TermChoices {
  readonly id: Term.Id;
  /** Such as "1. Halbjahr 2025/26". */
  readonly name: string;
  readonly classes: ReadonlyArray<{ readonly id: SchoolClass.Id } & SchoolClass.Row>;
  readonly offerings: ReadonlyArray<CourseOffering.Row>;
  readonly courses: ReadonlyMap<string, Course.Row>;
  readonly subjects: ReadonlyMap<string, Subject.Row>;
  readonly teachers: ReadonlyMap<string, Teacher.Row>;
  readonly settings: GradeRules.Settings;
  /** `SchoolRows.published` */
  readonly published: boolean;
  /** The Prüfungsfach of each marked subject, which {@link electiveGroups} keeps chosen. */
  readonly examSubjects: ReadonlyMap<string, GradeRules.ExamSubject>;
  /** The choice made for this term already, as admission with a code's grade level makes it. */
  readonly enrollment: Option.Option<Enrollment.Row>;
  /** The choice of the term before it in its school year (`Term.previous`). */
  readonly previous: Option.Option<Enrollment.Row>;
}

/**
 * The choice the course step starts from: the term's own, or at a term's change last term's, whose
 * grade level and class still hold within the school year.
 */
export const earlier = (term: TermChoices): Option.Option<Enrollment.Row> =>
  Option.orElse(term.enrollment, () => term.previous);

/** Whether the term has no choice yet but the one before it has: the step asks for the new term. */
export const isChange = (term: TermChoices) =>
  Option.isNone(term.enrollment) && Option.isSome(term.previous);

/**
 * The grade levels the term offers courses to or has classes in, lowest first. None before the school
 * offers a course: a choice made then would stay empty.
 */
export const gradeLevels = (term: TermChoices): ReadonlyArray<School.GradeLevel> =>
  term.offerings.length === 0
    ? []
    : Arr.dedupe([
        ...term.offerings.flatMap((offering) => offering.gradeLevels),
        ...term.classes.map((each) => each.gradeLevel),
      ]).sort((a, b) => a - b);

/** The classes of a grade level, by name. `enrollment.set` requires one when there are any. */
export const classesOf = (term: TermChoices, gradeLevel: School.GradeLevel) =>
  term.classes
    .filter((each) => each.gradeLevel === gradeLevel)
    .sort((a, b) => a.name.localeCompare(b.name, "de", { numeric: true }));

/**
 * Who chooses in the term: the grade level, and the class answered for it if that is one of its
 * classes. A class answered for another grade level, such as the earlier choice's, doesn't count.
 * A grade level with one class takes that one unasked, as legacy did.
 */
export const chooser = (
  term: TermChoices,
  gradeLevel: School.GradeLevel,
  classId: Option.Option<SchoolClass.Id>,
): CourseOffering.Chooser => {
  const classes = classesOf(term, gradeLevel);
  const answered = Option.filter(classId, (id) => classes.some((each) => each.id === id));
  const only = classes.length === 1 ? Option.fromNullishOr(classes[0]?.id) : Option.none();

  return {
    termId: term.id,
    gradeLevel,
    classId: Option.getOrUndefined(Option.orElse(answered, () => only)),
  };
};

/**
 * The required elective groups a course choice leaves open, by name, as after a term change made
 * offline before the term's courses arrived: the class came along, the electives couldn't.
 */
export const missing = (term: TermChoices, enrollment: Enrollment.Row): ReadonlyArray<string> => {
  const of = chooser(term, enrollment.gradeLevel, Option.fromNullishOr(enrollment.classId));
  const open = new Set(Enrollment.unanswered(term.offerings, of, new Set(enrollment.courseIds)));

  return electiveGroups(term, of)
    .filter((group) => open.has(group.key))
    .map(groupLabel);
};

/** Whether the chooser's class is answered, as `enrollment.set` requires. */
export const classAnswered = (term: TermChoices, chooser: CourseOffering.Chooser) =>
  Enrollment.classFits(classesOf(term, chooser.gradeLevel), chooser.classId);

/**
 * What the course step would save, and the plan's subjects, where it has nothing to show: at most one
 * class, no elective and no Prüfungsfach to miss. The first start then ends on the step before. `None`
 * where it asks something.
 */
export const unasked = (term: TermChoices, gradeLevel: School.GradeLevel) => {
  const of = chooser(term, gradeLevel, Option.none());
  const none = new Set<Course.Id>();

  return classAnswered(term, of) &&
    electiveGroups(term, of).length === 0 &&
    leftOut(term, of, none).length === 0
    ? Option.some({
        choice: choiceChange(term, {
          termId: term.id,
          gradeLevel,
          classId: of.classId,
          courseIds: Enrollment.courses(term.offerings, of, none),
        }),
        subjects: planSubjects(term, of, none),
      })
    : Option.none();
};

/** One course the student may choose or leave. */
export interface Elective {
  readonly courseId: Course.Id;
  readonly course: string;
  readonly subject: Option.Option<Subject.Row>;
  /** Who teaches it regularly, by the name students know. Empty while no lesson says so. */
  readonly teachers: ReadonlyArray<string>;
  /** The Prüfungsfach the course stands for, in a term where they count (`ExamSubjects.fixed`). */
  readonly examSubject: Option.Option<GradeRules.ExamSubject>;
}

/** An elective group of `Enrollment.groups`. */
export interface ElectiveGroup {
  readonly key: string;
  readonly required: boolean;
  readonly electives: ReadonlyArray<Elective>;
}

/** The elective's title: its subject without a number, or the course where the school named none. */
export const label = (elective: Elective) =>
  Option.match(elective.subject, {
    onNone: () => elective.course,
    onSome: (subject) => Subject.sharedName([subject]),
  });

/** Electives of one subject, under the one name the subject shows with. */
export interface BySubject<E extends Elective> {
  readonly key: string;
  readonly name: string;
  readonly courses: ReadonlyArray<E>;
}

/**
 * The electives by subject, in the order of their names. The school's subjects count by their letters
 * (`Subject.letters`), so MA1 and MA23 are one. Two with one name, as Sport and Sporttheorie have at
 * IGS Lilienthal, show their letters too. A course without a subject stands alone, because nothing says
 * which others it belongs with.
 */
export const bySubject = <E extends Elective>(
  electives: ReadonlyArray<E>,
): ReadonlyArray<BySubject<E>> => {
  const lettersOf = ({ subject }: Elective) =>
    Option.getOrUndefined(Option.map(subject, Subject.letters));

  const subjects = Object.values(
    Arr.groupBy(electives, (each) => lettersOf(each) ?? `course ${each.courseId}`),
  ).map((courses) => ({
    letters: lettersOf(courses[0]),
    name:
      Subject.sharedName(courses.flatMap(({ subject }) => Option.toArray(subject))) ||
      courses[0].course,
    courses: [...courses].sort((a, b) => a.course.localeCompare(b.course, "de", { numeric: true })),
  }));

  return subjects
    .map(({ letters, name, courses }) => ({
      key: letters ?? `course ${courses[0]?.courseId ?? ""}`,
      name:
        letters !== undefined && subjects.filter((each) => each.name === name).length > 1
          ? `${name} (${letters.toUpperCase()})`
          : name,
      courses,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "de") || a.key.localeCompare(b.key, "de"));
};

/** A group's name as one choice between its subjects, such as "Kunst oder Musik". */
export const groupLabel = (group: Pick<ElectiveGroup, "electives">) => {
  const labels = bySubject(group.electives).map(({ name }) => name);
  const last = labels.pop() ?? "";

  return labels.length === 0 ? last : `${labels.join(", ")} oder ${last}`;
};

/**
 * The elective groups open to `chooser`, by name, each course with the Prüfungsfach it stands for
 * in the chooser's Jahrgang. Required courses never show.
 */
export const electiveGroups = (
  term: TermChoices,
  chooser: CourseOffering.Chooser,
): ReadonlyArray<ElectiveGroup> => {
  const groups = Enrollment.groups(term.offerings, chooser);

  const teacherIds = new Map(
    term.offerings.map((offering) => [offering.courseId, offering.teacherIds ?? []]),
  );

  const fixed = ExamSubjects.fixed(
    term.examSubjects,
    Subject.kinds(term.subjects),
    GradeRules.forTerm(term.settings, chooser.gradeLevel),
    groups.flatMap(({ courseIds }) =>
      courseIds.map((id) => ({ id, subjectId: term.courses.get(id)?.subjectId })),
    ),
  );

  return groups
    .map(({ key, required, courseIds }) => ({
      key,
      required,
      electives: courseIds
        .map((courseId) => ({
          ...electiveOf(term, courseId),
          teachers: teachersOf(term, teacherIds.get(courseId) ?? []),
          examSubject: Option.fromNullishOr(fixed.get(courseId)),
        }))
        .sort((a, b) => label(a).localeCompare(label(b), "de")),
    }))
    .sort((a, b) => groupLabel(a).localeCompare(groupLabel(b), "de"));
};

/** The whole plan's subjects, each once: those of the electives first, then the required courses'. */
export const planSubjects = (
  term: TermChoices,
  chooser: CourseOffering.Chooser,
  chosen: ReadonlySet<Course.Id>,
) => {
  const courses = Enrollment.courses(term.offerings, chooser, chosen);
  const electives = courses.filter((id) => chosen.has(id));

  return Arr.dedupe(
    [...electives, ...courses].flatMap((id) => term.courses.get(id)?.subjectId ?? []),
  ).flatMap((id) => term.subjects.get(id) ?? []);
};

/**
 * The chosen course of a Prüfungsfach in the group, if any. No other subject of the group replaces it:
 * the student changes a Prüfungsfach on Noten, not here (`SubjectChoice`).
 */
export const kept = (chosen: ReadonlySet<string>, group: ElectiveGroup): Option.Option<Elective> =>
  Arr.findFirst(
    group.electives,
    (each) => Option.isSome(each.examSubject) && chosen.has(each.courseId),
  );

/** A Prüfungsfach the choice holds no course of, and whether a free tile can add one. */
export interface LeftOut {
  readonly examSubject: GradeRules.ExamSubject;
  readonly subject: string;
  readonly addable: boolean;
}

/**
 * The Prüfungsfächer the whole choice, required courses included, holds no course of, in a term
 * where they count, as after a Kurswahl made before they were marked or a change of class. The
 * step shows them; adding one back is the student's to do.
 */
export const leftOut = (
  term: TermChoices,
  chooser: CourseOffering.Chooser,
  chosen: ReadonlySet<Course.Id>,
): ReadonlyArray<LeftOut> => {
  const rules = GradeRules.forTerm(term.settings, chooser.gradeLevel);

  if (!GradeRules.countsExamSubjects(rules)) return [];

  const held = new Set(
    ExamSubjects.fixed(
      term.examSubjects,
      Subject.kinds(term.subjects),
      rules,
      Enrollment.courses(term.offerings, chooser, chosen).map((id) => ({
        id,
        subjectId: term.courses.get(id)?.subjectId,
      })),
    ).values(),
  );

  const groups = electiveGroups(term, chooser);
  const free = groups.filter((group) => Option.isNone(kept(chosen, group)));

  // Under the name its sticker shows, where it has one.
  const shown = new Map(
    bySubject(groups.flatMap((group) => group.electives)).map(({ key, name }) => [key, name]),
  );

  return [...term.examSubjects]
    .filter(([, examSubject]) => !held.has(examSubject))
    .sort(([, a], [, b]) => a - b)
    .map(([subjectId, examSubject]) => ({
      examSubject,
      subject: Option.match(Option.fromNullishOr(term.subjects.get(subjectId)), {
        onNone: () => "Ein Fach",
        onSome: (subject) => shown.get(Subject.letters(subject)) ?? Subject.sharedName([subject]),
      }),
      addable: free.some((group) =>
        group.electives.some((each) => Option.contains(each.examSubject, examSubject)),
      ),
    }));
};

/**
 * Of `wanted`, the electives the tiles show as chosen: those `set` would keep, one per group, so
 * the tiles, their locks and notes, and Fertig all read one choice, also after the school's
 * offerings changed under a draft.
 */
export const tiles = (
  term: TermChoices,
  chooser: CourseOffering.Chooser,
  wanted: ReadonlySet<Course.Id>,
): ReadonlySet<Course.Id> => {
  const open = new Set(
    electiveGroups(term, chooser).flatMap((group) => group.electives.map((each) => each.courseId)),
  );

  return new Set(Enrollment.courses(term.offerings, chooser, wanted).filter((id) => open.has(id)));
};

/** The electives of the {@link earlier} choice the term still offers, as the tiles start. */
export const startingChoice = (
  term: TermChoices,
  chooser: CourseOffering.Chooser,
): ReadonlySet<Course.Id> =>
  tiles(
    term,
    chooser,
    new Set(Option.match(earlier(term), { onNone: () => [], onSome: (each) => each.courseIds })),
  );
