import { Absence, CivilTime, type School, type Term } from "@stu/core";
import type { AbsenceLine, SignerLine } from "@stu/domain-ui/absence/AbsenceFacts";
import type { Counted } from "@stu/domain-ui/absence/AbsenceSummary";
import type { SignatureText } from "@stu/domain-ui/signature/SignatureText";
import type { Tx } from "@stu/sync";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";

// The notebook's absences by term, as the Fehlzeiten screens and the Übersicht's card show them.

export * as AbsenceBook from "./AbsenceBook.ts";

/** One absence as the device holds it. */
export interface Stored extends Absence.Row {
  readonly id: string;
  /** This device hasn't sent it yet. */
  readonly waiting: boolean;
}

/** What the Fehlzeiten screens read from the device. */
export interface Source {
  readonly terms: ReadonlyArray<Tx.Entry<Term.Row>>;
  readonly enrollments: ReadonlyArray<{
    readonly termId: string;
    readonly courseIds: ReadonlyArray<string>;
    /** The Jahrgang in that term, which decides who signs its absences. */
    readonly gradeLevel: number;
  }>;
  /** The school's rules, empty until the device holds its row. */
  readonly school: Pick<School.Row, "courseTeachersSignFrom">;
  /** The school's courses' names by id, such as "Mathematik". */
  readonly courses: ReadonlyMap<string, string>;
  /** The timetable's names by id, such as "MA-E", for courses that share a subject. */
  readonly codes: ReadonlyMap<string, string>;
  readonly absences: ReadonlyArray<Stored>;
  /** Volljährig, as the student states it: then no parent signs (`Absence.signers`). */
  readonly ofAge: boolean;
}

/** One term the student chose courses for, with its absences. */
export interface TermAbsences {
  readonly id: string;
  readonly name: string;
  readonly dates: CivilTime.DateRange;
  /** The term's course choice. */
  readonly courseIds: ReadonlyArray<string>;
  /** Newest first. */
  readonly absences: ReadonlyArray<Stored>;
  readonly counted: Counted;
}

const newestFirst: Order.Order<Stored> = Order.flip(
  Order.combine(
    Order.mapInput(CivilTime.order, (absence: Stored) => absence.days.start),
    Order.mapInput(Order.String, (absence: Stored) => absence.id),
  ),
);

/**
 * Every term with courses, or with absences filed in it, in the order of the school year. A term
 * whose courses the student removed in Noten (`courseHistory.remove`) and filed nothing in shows
 * no more, as Noten counts it missing again.
 */
export const terms = (source: Source): ReadonlyArray<TermAbsences> =>
  source.terms
    .flatMap((term): ReadonlyArray<TermAbsences> => {
      const enrollment = source.enrollments.find((each) => each.termId === term.id);

      const absences = Arr.sort(
        source.absences.filter((absence) => absence.termId === term.id),
        newestFirst,
      );

      return enrollment === undefined ||
        (enrollment.courseIds.length === 0 && absences.length === 0)
        ? []
        : [
            {
              id: term.id,
              name: term.row.name,
              dates: term.row.dates,
              courseIds: enrollment.courseIds,
              absences,
              counted: {
                absences: absences.length,
                days: Absence.days(absences),
                lessons: absences.reduce((sum, absence) => sum + Absence.lessons(absence), 0),
                open: absences.filter((absence) => !Absence.excused(absence, rule(absence, source)))
                  .length,
              },
            },
          ];
    })
    .sort((a, b) => CivilTime.order(a.dates.start, b.dates.start));

type Names = Pick<Source, "courses" | "codes">;

type Missed = ReadonlyArray<Pick<Absence.Missed, "courseId">>;

const courseName = ({ courses }: Names, id: string) => courses.get(id) ?? "Ein früherer Kurs";

/** The name of one of an absence's courses, with its code when two of them share a subject. */
const nameIn = (missed: Missed, names: Names) => (id: string) => {
  const name = courseName(names, id);
  const code = names.codes.get(id);

  const shared = missed.some(
    (other) => other.courseId !== id && courseName(names, other.courseId) === name,
  );

  return shared && code !== undefined ? `${name} (${code})` : name;
};

/** Who a signer of an absence is, with a teacher's course by name. */
export const whose = (signer: Absence.Signer, missed: Missed, names: Names): SignatureText.Whose =>
  signer._tag === "Parent"
    ? "parent"
    : signer._tag === "ClassTeacher"
      ? "classTeacher"
      : { course: nameIn(missed, names)(signer.courseId) };

type Lines = Names & Pick<Source, "enrollments" | "school" | "ofAge">;

/** Who has to sign the absence, by the Jahrgang the student was in then. */
const rule = (
  absence: Pick<Stored, "termId">,
  { enrollments, school, ofAge }: Pick<Source, "enrollments" | "school" | "ofAge">,
) =>
  Absence.ruleFor(
    school,
    enrollments.find(({ termId }) => termId === absence.termId)?.gradeLevel,
    ofAge,
  );

/** The parent, the class teacher, then the teachers by their course's name. */
const signerLines = (absence: Stored, source: Lines): ReadonlyArray<SignerLine> => {
  const all = Absence.signers(absence, rule(absence, source));

  // Core lists the parent and the class teacher first, and the sort keeps equal names in place.
  const name = ({ whose: of }: SignerLine) =>
    of === "parent" || of === "classTeacher" ? "" : of.course;

  return all
    .map((signing) => ({
      ...signing,
      whose: whose(signing.signer, absence.courses, source),
      due: Absence.due(signing, all),
    }))
    .sort((a, b) => name(a).localeCompare(name(b), "de"));
};

/** An absence as the list shows it, its courses by name in the order of the alphabet. */
export const line = (absence: Stored, source: Lines): AbsenceLine => ({
  id: absence.id,
  days: absence.days,
  reason: absence.reason,
  lessons: Absence.lessons(absence),
  courses: absence.courses
    .map(({ courseId }) => nameIn(absence.courses, source)(courseId))
    .sort((a, b) => a.localeCompare(b, "de")),
  signers: signerLines(absence, source),
  excused: Absence.excused(absence, rule(absence, source)),
  waiting: absence.waiting,
});

/** Whether anyone has signed it, also with a signature that no longer counts. */
export const signed = ({
  parentSignature,
  teacherSignatures,
  classTeacherSignature,
}: Pick<Stored, "parentSignature" | "teacherSignatures" | "classTeacherSignature">): boolean =>
  [parentSignature, teacherSignatures, classTeacherSignature].some((each) => each !== undefined);
