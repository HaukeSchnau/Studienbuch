import type { Course as CoreCourse } from "@stu/core";
import * as Option from "effect/Option";

import { Onboarding } from "./Onboarding.ts";

// Choosing courses the way students think of them: first the subject, then their course in it. The
// first start, Profil's edit, a past term and a new Halbjahr all choose this way.

export * as SubjectChoice from "./SubjectChoice.ts";

/** A course on offer, with the elective group that says what else it rules out. */
export interface Course extends Onboarding.Elective {
  readonly group: Onboarding.ElectiveGroup;
}

/** A subject with its courses on offer, shown as one sticker (`Onboarding.bySubject`). */
export type Subject = Onboarding.BySubject<Course>;

/** An elective group of several courses, such as "Kunst oder Musik": one choice among its subjects. */
export interface Group {
  readonly key: string;
  readonly label: string;
  readonly required: boolean;
  readonly subjects: ReadonlyArray<Subject>;
}

export interface Choices {
  readonly groups: ReadonlyArray<Group>;
  /** The subjects whose courses are each a choice of their own. */
  readonly own: ReadonlyArray<Subject>;
}

const coursesOf = (group: Onboarding.ElectiveGroup): ReadonlyArray<Course> =>
  group.electives.map((elective) => ({ ...elective, group }));

/** What the elective groups offer, by subject. */
export const of = (groups: ReadonlyArray<Onboarding.ElectiveGroup>): Choices => ({
  groups: groups.flatMap((group) =>
    group.electives.length > 1
      ? [
          {
            key: group.key,
            label: Onboarding.groupLabel(group),
            required: group.required,
            subjects: Onboarding.bySubject(coursesOf(group)),
          },
        ]
      : [],
  ),
  own: Onboarding.bySubject(
    groups.flatMap((group) => (group.electives.length === 1 ? coursesOf(group) : [])),
  ),
});

/** The subject's courses the student takes: none, one, or for a few students two. */
export const taken = (subject: Subject, chosen: ReadonlySet<string>): ReadonlyArray<Course> =>
  subject.courses.filter((course) => chosen.has(course.courseId));

const subjectsOf = ({ own, groups }: Choices): ReadonlyArray<Subject> => [
  ...own,
  ...groups.flatMap((group) => group.subjects),
];

/** How many subjects the student takes. */
export const count = (choices: Choices, chosen: ReadonlySet<string>): number =>
  subjectsOf(choices).filter((subject) => taken(subject, chosen).length > 0).length;

/** The groups that must be answered and aren't yet, by name (`Enrollment.unanswered`). */
export const open = ({ groups }: Choices, chosen: ReadonlySet<string>): ReadonlyArray<string> =>
  groups.flatMap(({ label, required, subjects }) =>
    required && subjects.every((subject) => taken(subject, chosen).length === 0) ? [label] : [],
  );

/** What the button that ends the step says of the choice. */
export interface Progress {
  /** What the button waits for, all of it, or `undefined` once it can be pressed. */
  readonly waitsFor: string | undefined;
  /** Beside the button: what to choose next, else how many subjects are taken. */
  readonly beside: string | undefined;
}

/**
 * How far the choice is. `before` is what the step asks for before the courses and still lacks, such
 * as "Klasse". An empty plan saved by mistake is hard to notice later, so it holds the button too. With
 * `rest`, courses nobody has to choose, the plan isn't empty, and a student may take none of the others.
 */
export const progress = (
  choices: Choices,
  chosen: ReadonlySet<string>,
  {
    before,
    rest,
    instead = [],
  }: {
    readonly before: ReadonlyArray<string>;
    readonly rest: boolean;
    /** Subjects to name until a new course is chosen. The student may leave one, so nothing waits. */
    readonly instead?: ReadonlyArray<Onboarding.Instead>;
  },
): Progress => {
  const lacks = [...before, ...open(choices, chosen)];

  if (lacks[0] !== undefined) {
    return {
      waitsFor: `Noch zu wählen: ${lacks.join("; ")}`,
      beside: `Noch zu wählen: ${lacks[0]}`,
    };
  }

  const many = count(choices, chosen);
  const none = "Noch kein Fach";
  const gone = instead.find(({ courseIds }) => !courseIds.some((id) => chosen.has(id)));

  if (many > 0 && gone !== undefined) {
    return { waitsFor: undefined, beside: `Noch zu wählen: ${gone.subject}` };
  }

  if (many > 0) {
    return { waitsFor: undefined, beside: many === 1 ? "1 Fach" : `${String(many)} Fächer` };
  }

  return rest || subjectsOf(choices).length === 0
    ? { waitsFor: undefined, beside: undefined }
    : { waitsFor: none, beside: none };
};

/** Whether the subject can hold two courses: each is a choice of its own, so none rules out another. */
export const holdsTwo = (subject: Subject) =>
  subject.courses.length > 1 && subject.courses.every(({ group }) => group.electives.length === 1);

type Chosen = ReadonlySet<CoreCourse.Id>;

/**
 * `next`, unless it drops a Prüfungsfach or leaves a group open that must be answered. The student
 * changes a Prüfungsfach on Noten, so the choice can't drop one unseen, though another course may
 * stand for it, of the same subject or as Sporttheorie beside Sport.
 */
const allowed = (
  choices: Choices,
  chosen: Chosen,
  next: Chosen,
  subject: Subject,
): Option.Option<Chosen> => {
  const marks = (ids: Chosen) =>
    new Set(
      subjectsOf(choices).flatMap(({ courses }) =>
        courses.flatMap(({ courseId, examSubject }) =>
          ids.has(courseId) ? Option.toArray(examSubject) : [],
        ),
      ),
    );

  const left = marks(next);
  const drops = [...marks(chosen)].some((marked) => !left.has(marked));

  const opens = subject.courses.some(
    ({ group }) =>
      group.required &&
      group.electives.some((each) => chosen.has(each.courseId)) &&
      !group.electives.some((each) => next.has(each.courseId)),
  );

  return drops || opens ? Option.none() : Option.some(next);
};

const without = (chosen: Chosen, courses: ReadonlyArray<Onboarding.Elective>) => {
  const gone = new Set(courses.map(({ courseId }) => courseId));

  return new Set([...chosen].filter((id) => !gone.has(id)));
};

/** The choice with `course` for its subject and its group. `None` where it has to stay as it is. */
export const take = (
  choices: Choices,
  chosen: Chosen,
  subject: Subject,
  course: Course,
): Option.Option<Chosen> =>
  allowed(
    choices,
    chosen,
    without(chosen, [...subject.courses, ...course.group.electives]).add(course.courseId),
    subject,
  );

/** The choice with `course` ticked or unticked beside the subject's others, for two courses at once. */
export const toggle = (
  choices: Choices,
  chosen: Chosen,
  subject: Subject,
  course: Course,
): Option.Option<Chosen> =>
  allowed(
    choices,
    chosen,
    chosen.has(course.courseId)
      ? without(chosen, [course])
      : without(chosen, course.group.electives).add(course.courseId),
    subject,
  );

/** The choice without the subject. `None` where it has to stay. */
export const leave = (choices: Choices, chosen: Chosen, subject: Subject): Option.Option<Chosen> =>
  allowed(choices, chosen, without(chosen, subject.courses), subject);

/**
 * Whether none of the subject's courses can be taken, as beside a chosen Prüfungsfach of its group. One
 * that is taken and can't be left isn't barred: the press that took it keeps the focus.
 */
export const isBarred = (choices: Choices, chosen: Chosen, subject: Subject): boolean =>
  taken(subject, chosen).length === 0 &&
  subject.courses.every((course) => Option.isNone(take(choices, chosen, subject, course)));

/**
 * The course's own subject, where the courses under one sticker are of differently named ones, such as
 * "Katholische Religion" under "RE".
 */
export const ownSubject = (subject: Subject, course: Course): Option.Option<string> =>
  subject.courses.some((each) => Onboarding.label(each) !== Onboarding.label(course))
    ? Option.some(Onboarding.label(course))
    : Option.none();
