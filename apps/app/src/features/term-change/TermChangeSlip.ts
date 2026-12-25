import type { Course, Enrollment } from "@stu/core";
import { SubjectMark } from "@stu/domain-ui/subject/SubjectMark";
import type { TermSlipProps } from "@stu/domain-ui/term/TermSlip";
import { TermText } from "@stu/domain-ui/term/TermText";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";

import { Onboarding } from "../onboarding/Onboarding.ts";

// What the slip about the new Halbjahr shows of `TermChange`, and the Kurswahl each answer makes.

export * as TermChangeSlip from "./TermChangeSlip.ts";

type Change = Extract<Onboarding.Asked["change"], { readonly _tag: "Same" | "Named" }>;

/** The slip, and what its answers save. */
export interface Slip extends Pick<TermSlipProps, "subjects" | "said" | "more" | "groups"> {
  /** The Kurswahl "Stimmt so" saves. None while the student has to choose between courses. */
  readonly same: Option.Option<Enrollment.Row>;
  /** The Kurswahl with the group `id`. */
  readonly withGroup: (id: string) => Enrollment.Row;
  /** A new course waits for the student's yes, so the slip is yellow. */
  readonly chooses: boolean;
}

const plus = (row: Enrollment.Row, courseIds: ReadonlyArray<Course.Id>): Enrollment.Row => ({
  ...row,
  courseIds: Arr.dedupe([...row.courseIds, ...courseIds]).sort(),
});

/** The slip for what the change asks, or none where the course step asks (`Onboarding.next`). */
export const of = ({ change, term, last }: Pick<Onboarding.Asked, "change" | "term" | "last">) =>
  change._tag === "Choose" ? Option.none() : Option.some(slip(change, term, last));

const slip = (
  change: Change,
  term: Onboarding.TermChoices,
  last: ReadonlyArray<Course.Id>,
): Slip => {
  const { row } = change;
  const names = Onboarding.courseNames(term, last);
  const nameOf = (id: Course.Id) => names.get(id) ?? "Ein Kurs";

  // The last course of a subject and the one that stood for it may both be gone.
  const missing = Arr.dedupeWith(
    change._tag === "Named" ? change.missing : [],
    (a, b) => nameOf(a.courseId) === nameOf(b.courseId),
  );

  const gone = new Set(missing.map(({ courseId }) => nameOf(courseId)));

  const [only, ...others] = missing;
  // With more to say or more courses than fit side by side, "Ändern" shows them all.
  const groups = only !== undefined && others.length === 0 ? only.instead : [];
  const several = missing.some(({ instead }) => instead.length > 1);

  return {
    subjects: Arr.dedupeWith(
      last.flatMap((id) => {
        const subject = term.subjects.get(term.courses.get(id)?.subjectId ?? "");
        const name = nameOf(id);

        return subject === undefined
          ? []
          : [{ name, mark: SubjectMark.ofSubject(subject), missing: gone.has(name) }];
      }),
      (a, b) => a.name === b.name,
    ).sort((a, b) => a.name.localeCompare(b.name, "de")),
    said: TermText.said(
      missing.map(({ courseId, instead }) => ({
        subject: nameOf(courseId),
        instead: instead.length,
      })),
      row.courseIds.length > 0,
    ),
    more: row.courseIds.some((id) => !last.includes(id)) && Option.isNone(term.enrollment),
    groups:
      groups.length === 2
        ? groups.map((id) => ({
            id,
            course: term.courses.get(id)?.name ?? id,
            teachers: Onboarding.teachersOf(
              term,
              term.offerings.find(({ courseId }) => courseId === id)?.teacherIds ?? [],
            ),
          }))
        : [],
    same: several
      ? Option.none()
      : Option.some(
          plus(
            row,
            missing.flatMap(({ instead }) => instead),
          ),
        ),
    withGroup: (id) =>
      plus(
        row,
        groups.filter((each) => each === id),
      ),
    chooses: missing.some(({ instead }) => instead.length > 0),
  };
};
