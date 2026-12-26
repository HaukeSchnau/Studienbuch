import { CourseHistory, ExamSubjects, Grade } from "@stu/core";
import { GradeText } from "@stu/domain-ui/grade/GradeText";
import type { Outbox } from "@stu/sync/client";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { RefusedEntries } from "../refusals/RefusedEntries.ts";
import { Gradebook } from "./Gradebook.ts";

// What a refused grade change was, in one line for its card, built from the command's stored
// arguments and what the device still holds (sync.md, "Refusals stay visible").

export * as GradeRefused from "./GradeRefused.ts";

// The fields a line names, from any of the grade mutators. Each is optional, so an argument shape
// from an older or newer app still gives a line. The mutators' JSON codec stores an absent field
// as `null`, so this reads them with the same codec.
const decodeArgs = Schema.decodeUnknownOption(
  Schema.toCodecJson(
    Schema.Struct({
      id: Schema.optional(Schema.String),
      courseId: Schema.optional(Schema.String),
      subjectId: Schema.optional(Schema.String),
      termId: Schema.optional(Schema.String),
      value: Schema.optional(Schema.Finite),
      points: Schema.optional(Schema.Finite),
      note: Schema.optional(Schema.String),
    }),
  ),
);

const verbs: ReadonlyMap<string, string> = new Map([
  [Grade.enter.name, "Neue Note"],
  [Grade.add.name, "Neue Note"],
  [Grade.record.name, "Neue Note"],
  [Grade.update.name, "Geändert"],
  [Grade.delete.name, "Gelöscht"],
]);

const argsOf = (rejected: Pick<Outbox.Rejected, "args">) =>
  Option.getOrElse(decodeArgs(rejected.args), () => ({
    id: undefined,
    courseId: undefined,
    subjectId: undefined,
    termId: undefined,
    value: undefined,
    points: undefined,
    note: undefined,
  }));

/** The grades a line reads: those the device holds, and one whose creation was refused. */
type Named = ReadonlyArray<Pick<Gradebook.Stored, "id" | "courseId" | "value">>;

/** `grades` with a refused new grade, for the changes that hang on it. */
export const withCreated = (
  grades: Named,
  created: Pick<Outbox.Rejected, "args"> | undefined,
): Named => {
  if (created === undefined) return grades;
  const { id, courseId, value } = argsOf(created);

  return id === undefined || courseId === undefined || value === undefined
    ? grades
    : [...grades, { id, courseId, value }];
};

/** The note the change's line leaves out: "Verwerfen" drops the only copy. */
export const kept = (rejected: Pick<Outbox.Rejected, "args">): string | undefined =>
  argsOf(rejected).note;

/** Whether a refused grade is of the course, so its note says why the course isn't here. */
export const isOfCourse = (rejected: Pick<Outbox.Rejected, "args">, courseId: string): boolean =>
  argsOf(rejected).courseId === courseId;

/** Whether a retry can work: an edit needs its grade, and one deleted elsewhere never comes back. */
export const canRetry = (
  rejected: Pick<Outbox.Rejected, "name" | "args">,
  held: Pick<Gradebook.Source, "grades">,
): boolean => {
  const { id } = argsOf(rejected);

  return rejected.name !== Grade.update.name || held.grades.some((each) => each.id === id);
};

/** "Prüfungsfach: Mathematik", "Prüfungsfach: ein Fach". */
const examSubject = (subjectId: string | undefined, held: Pick<Gradebook.Source, "courses">) =>
  `Prüfungsfach: ${Gradebook.subjectName(held.courses, subjectId) ?? "ein Fach"}`;

/** A past term's courses, entered or removed in Noten. */
const terms: ReadonlyMap<string, string> = new Map([
  [CourseHistory.record.name, "Kurse eingetragen"],
  [CourseHistory.remove.name, "Halbjahr entfernt"],
]);

/**
 * "Neue Note: Mathematik, 12", "Gelöscht: eine Note in Deutsch", "Prüfungsfach: Mathematik",
 * "Prüfungsergebnis: Mathematik, 11", "Kurse eingetragen: 1. Halbjahr 2025/26", "Eine Änderung".
 */
export const change = (
  rejected: Pick<Outbox.Rejected, "name" | "args">,
  held: Pick<Gradebook.Source, "courses" | "terms"> & { readonly grades: Named },
): string => {
  const verb = verbs.get(rejected.name);
  const args = argsOf(rejected);

  const ofTerm = terms.get(rejected.name);

  if (ofTerm !== undefined) {
    const name = held.terms.find((each) => each.id === args.termId)?.row.name;

    return `${ofTerm}: ${name ?? "ein Halbjahr"}`;
  }

  if (rejected.name === ExamSubjects.choose.name || rejected.name === ExamSubjects.mark.name) {
    return examSubject(args.subjectId, held);
  }

  if (rejected.name === ExamSubjects.enterResult.name) {
    const name = Gradebook.subjectName(held.courses, args.subjectId) ?? "ein Fach";

    return args.points === undefined
      ? `Prüfungsergebnis gelöscht: ${name}`
      : `Prüfungsergebnis: ${name}, ${GradeText.value(args.points)}`;
  }

  if (verb === undefined) return "Eine Änderung";

  const grade = held.grades.find((each) => each.id === args.id);
  const courseId = args.courseId ?? grade?.courseId;
  const value = args.value ?? grade?.value;
  const subject = courseId === undefined ? undefined : held.courses.get(courseId)?.subject;

  // Of a grade deleted elsewhere only the value typed here is left, without its course.
  const what =
    value === undefined
      ? subject === undefined
        ? "eine Note"
        : `eine Note in ${subject}`
      : `${subject ?? "eine Note"}, ${GradeText.value(value)}`;

  return `${verb}: ${what}`;
};

/** What the cards of the grades, and the PDF, say of their refused changes. */
export const words = ({
  courses,
  terms: halves,
  grades,
}: Pick<Gradebook.Source, "courses" | "terms" | "grades">): RefusedEntries.Words => ({
  change: (rejected, created) =>
    change(rejected, { courses, terms: halves, grades: withCreated(grades, created) }),
  kept,
  holds: (id) => grades.some((each) => each.id === id),
});
