import { Absence, CivilTime, type Term } from "@stu/core";
import type { AbsenceLine } from "@stu/domain-ui/absence/AbsenceFacts";
import type { Counted } from "@stu/domain-ui/absence/AbsenceSummary";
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
  }>;
  /** The school's courses' names by id, such as "Mathematik". */
  readonly courses: ReadonlyMap<string, string>;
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
                open: absences.filter((absence) => !Absence.excused(absence, source.ofAge)).length,
              },
            },
          ];
    })
    .sort((a, b) => CivilTime.order(a.dates.start, b.dates.start));

/** An absence as the list shows it, its courses by name in the order of the alphabet. */
export const line = (
  absence: Stored,
  { courses, ofAge }: Pick<Source, "courses" | "ofAge">,
): AbsenceLine => ({
  id: absence.id,
  days: absence.days,
  reason: absence.reason,
  lessons: Absence.lessons(absence),
  courses: absence.courses
    .map(({ courseId }) => courses.get(courseId) ?? "Ein früherer Kurs")
    .sort((a, b) => a.localeCompare(b, "de")),
  signers: Absence.signers(absence, ofAge),
  excused: Absence.excused(absence, ofAge),
  waiting: absence.waiting,
});

/** Whether anyone has signed it, also with a signature that no longer counts. */
export const signed = (absence: Pick<Stored, "parentSignature" | "teacherSignature">): boolean =>
  absence.parentSignature !== undefined || absence.teacherSignature !== undefined;
