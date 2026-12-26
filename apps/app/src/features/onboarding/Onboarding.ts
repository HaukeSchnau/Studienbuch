import {
  type CivilTime,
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
} from "@stu/core";
import type { Tx } from "@stu/sync";
import * as Arr from "effect/Array";
import * as Data from "effect/Data";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";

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

/** What the device holds of the student's notebook and school on one day. */
export interface Snapshot extends Student {
  /** The day's term, when the day is in one, with everything that can be chosen in it. */
  readonly term: Option.Option<TermChoices>;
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
  /** The notebook's history (`CourseHistory`), which {@link past} starts from. */
  readonly kept: ReadonlyArray<CourseHistory.Kept>;
}

/** A refused course choice, to show and then dismiss. */
export interface Refused {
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
 * The reading on `today`, with the term that holds it. Today comes from the clock rather than the
 * read, so a screen left open across a term's end shows the new term from the school's midnight.
 */
export const on = (held: Held, today: CivilTime.PlainDate): Reading => {
  if (held._tag !== "Ready") return held;

  const ready = Reading.Ready({
    snapshot: { ...held.student, term: termOn(held.school, held.student, today) },
  });

  // A name or course choice the notebook's later pages hold would be asked for again.
  return held.arriving && next(ready) !== "done" ? Reading.Waiting({ school: false }) : ready;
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
 * The steps for an ended term without a Kurswahl, as Noten's "Kurse eintragen" and "Kurse ändern"
 * open them: from the courses recorded for it, else from its school year's other term's, as a new
 * Halbjahr starts from the last one. `None` for a term the school doesn't have.
 */
export const past = (held: Held, termId: string): Option.Option<Snapshot> => {
  if (held._tag !== "Ready") return Option.none();

  const { school, student } = held;

  const taken = CourseHistory.taken(school.enrollments, school.kept).filter(
    (each) => each.courseIds.length > 0,
  );

  const choiceIn = (id: string) => Arr.findFirst(taken, (each) => each.termId === id);

  return Option.map(
    Arr.findFirst(school.terms, (each) => each.id === termId),
    (term) => ({
      ...student,
      term: Option.some(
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
      ),
    }),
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

/** Whether the reading's day is in the term `termId`. */
export const inTerm = (reading: Reading, termId: string) =>
  Option.contains(termOf(reading), termId);

/** Where the first start stands: "done" lets the student into the app. */
export type Step = "waiting" | "who" | "courses" | "done";

/**
 * The step the student is on. The name comes first. Then a course choice for today's term is
 * required whenever the term offers courses to some grade, and one the server refused, or this
 * device after its steps had gone, brings the course step back.
 */
export const next = (reading: Reading): Step => {
  if (reading._tag === "Waiting") return "waiting";

  if (reading._tag === "NoSchool") return "done";

  const { profile, term, refused } = reading.snapshot;

  if (profile.displayName === undefined) return "who";

  if (Option.isSome(refused)) return "courses";

  return Option.exists(
    term,
    (choices) => gradeLevels(choices).length > 0 && Option.isNone(choices.enrollment),
  )
    ? "courses"
    : "done";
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

/** The grade levels the term offers courses to or has classes in, lowest first. */
export const gradeLevels = (term: TermChoices): ReadonlyArray<School.GradeLevel> =>
  Arr.dedupe([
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
        .map((courseId) => {
          const course = term.courses.get(courseId);

          return {
            courseId,
            course: course?.name ?? courseId,
            subject: Option.fromNullishOr(term.subjects.get(course?.subjectId ?? "")),
            teachers: (teacherIds.get(courseId) ?? [])
              .flatMap((id) => {
                const teacher = term.teachers.get(id);

                return teacher === undefined ? [] : [teacher.displayName ?? teacher.shortName];
              })
              .sort((a, b) => a.localeCompare(b, "de")),
            examSubject: Option.fromNullishOr(fixed.get(courseId)),
          };
        })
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
