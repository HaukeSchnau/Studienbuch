import { Absence, CivilTime, type Closure, type School, Term } from "@stu/core";
import type { Board, Done } from "@stu/domain-ui/absence/AbsenceBoard";
import type { MissedDay, OnDay, Week } from "@stu/domain-ui/absence/AbsenceCalendar";
import type { AbsenceLine, SignerLine } from "@stu/domain-ui/absence/AbsenceFacts";
import type { Slip } from "@stu/domain-ui/absence/AbsenceSlip";
import { AbsenceText } from "@stu/domain-ui/absence/AbsenceText";
import type { MissedExam } from "@stu/domain-ui/absence/MissedExamSheet";
import { ExamLine } from "@stu/domain-ui/exam/ExamLine";
import { SignatureText } from "@stu/domain-ui/signature/SignatureText";
import { SubjectMark } from "@stu/domain-ui/subject/SubjectMark";
import type { Tx } from "@stu/sync";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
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

/** What the paper slips show of a course beside its name. */
export interface Look {
  readonly mark: SubjectMark.Mark;
  /** The subject on a narrow line, such as "Mathe". */
  readonly brief: string;
}

/** What the slips need on top of the notebook. */
export interface Desk {
  /** By course. */
  readonly looks: ReadonlyMap<string, Look>;
  /** Each course's teacher as the timetable names them, while the device holds lessons of it. */
  readonly teachers: ReadonlyMap<string, string>;
}

/** A term's absences, counted. */
export interface Counted {
  readonly absences: number;
  /** Each school day once (`Absence.days`). */
  readonly days: number;
  readonly lessons: number;
  /** Absences that still need a signature (`Absence.excused`). */
  readonly open: number;
}

/** One term the student chose courses for, with its absences. */
export interface TermAbsences {
  readonly id: string;
  readonly schoolYearId: string;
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
              schoolYearId: term.row.schoolYearId,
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
const nameIn =
  (missed: Missed, names: Names, nameOf = (id: string) => courseName(names, id)) =>
  (id: string) => {
    const name = nameOf(id);
    const code = names.codes.get(id);
    const shared = missed.some(({ courseId }) => courseId !== id && nameOf(courseId) === name);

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

/** An absence as its slip: with short subject names, and the teachers by their own names. */
export const slip = (absence: Stored, source: Lines & Desk): Slip => {
  const shown = line(absence, source);

  const needed = shown.signers.filter(({ status }) => status !== "Void");

  const named = needed.map((signing) => {
    if (signing.signer._tag !== "Teacher") {
      return { ...signing, name: SignatureText.short(signing.whose) };
    }

    const { courseId } = signing.signer;
    const teacher = source.teachers.get(courseId);

    return { ...signing, teacher, name: teacher ?? briefOf(source, courseId) };
  });

  return {
    ...shown,
    brief: absence.courses
      .map(({ courseId }) => briefOf(source, courseId))
      .sort((a, b) => a.localeCompare(b, "de")),
    // Someone who teaches two of the courses signs for each, and two courses can share a subject.
    signers: named.map((each) => {
      if (
        each.signer._tag !== "Teacher" ||
        named.filter(({ name }) => name === each.name).length === 1
      ) {
        return each;
      }

      const { courseId } = each.signer;
      const course = nameIn(absence.courses, source, (id) => briefOf(source, id))(courseId);

      return {
        ...each,
        name:
          "teacher" in each && each.teacher !== undefined ? `${each.teacher}, ${course}` : course,
      };
    }),
  };
};

/** The courses of the absences that still need something, whose teachers the papers name. */
export const openCourses = (source: Source): ReadonlySet<string> =>
  new Set(
    source.absences
      .filter(
        (absence) =>
          !Absence.excused(absence, rule(absence, source)) ||
          absence.exams?.some(({ settled }) => !settled) === true,
      )
      .flatMap(({ courses }) => courses.map(({ courseId }) => courseId)),
  );

const briefOf = (source: Names & Desk, id: string) =>
  source.looks.get(id)?.brief ?? courseName(source, id);

/** The Klausuren an absence notes as missed. */
const examsOf = (absence: Stored, source: Names & Desk): ReadonlyArray<MissedExam> =>
  (absence.exams ?? []).map(({ courseId, date, kind, settled }) => {
    const subject = courseName(source, courseId);

    return {
      absence: absence.id,
      courseId,
      date,
      name: ExamLine.short(ExamLine.name(kind === undefined ? {} : { kind })),
      subject,
      brief: briefOf(source, courseId),
      mark: source.looks.get(courseId)?.mark ?? SubjectMark.ofCourse(subject),
      teacher: source.teachers.get(courseId),
      settled,
    };
  });

const doneOn = (done: Done) => (done.kind === "exam" ? done.exam.date : done.slip.days.start);

/**
 * What the student still has to do, and what is done, over the school year that holds `today`. An
 * earlier year's open absences stay in their own Halbjahr: nobody signs those any more, and they
 * would stand above the new ones for good.
 */
export const board = (source: Source & Desk, today: CivilTime.PlainDate): Board => {
  const books = terms(source);
  const year = Option.map(Term.shown(books, today, undefined), (term) => term.schoolYearId);

  const absences = books
    .filter((term) => Option.contains(year, term.schoolYearId))
    .flatMap((term) => term.absences)
    .sort((a, b) => newestFirst(b, a));

  const slips = absences.map((absence) => slip(absence, source));

  const exams = Arr.sort(
    absences.flatMap((absence) => examsOf(absence, source)),
    Order.mapInput(CivilTime.order, (exam: MissedExam) => exam.date),
  );

  const done: ReadonlyArray<Done> = [
    ...slips.flatMap((each): ReadonlyArray<Done> =>
      each.excused ? [{ kind: "absence", slip: each }] : [],
    ),
    ...exams.flatMap((exam): ReadonlyArray<Done> => (exam.settled ? [{ kind: "exam", exam }] : [])),
  ];

  return {
    exams: exams.filter((exam) => !exam.settled),
    unsigned: slips.filter((each) => !each.excused),
    done: Arr.sort(done, Order.flip(Order.mapInput(CivilTime.order, doneOn))),
  };
};

const sameDay = (a: CivilTime.PlainDate, b: CivilTime.PlainDate) => CivilTime.order(a, b) === 0;

/** What a missed day says, for each absence on it: what was missed, and what is open. */
const missedOn = (
  { date, absences, lessons, inPart }: Absence.MissedDay<Stored>,
  source: Lines & Desk,
): MissedDay => {
  const examsOn = (absence: Stored) =>
    examsOf(absence, source).filter((exam) => sameDay(exam.date, date));

  const each = Arr.map(absences, (absence): OnDay => {
    const { excused, signers } = slip(absence, source);
    const missed = examsOn(absence).map(({ name, brief }) => `${name} in ${brief} verpasst`);

    const courses = absence.courses
      .filter((course) => course.lessons.some((day) => sameDay(day, date)))
      .map(({ courseId }) => briefOf(source, courseId))
      .sort((a, b) => a.localeCompare(b, "de"));

    const lacking = signers.filter(({ status }) => status === "Missing" || status === "Again");
    const open = excused ? ["Entschuldigt", ...missed].join(", ") : AbsenceText.missing(lacking);

    return {
      absence: absence.id,
      open: !excused,
      text: [
        // The whole day needs no courses.
        inPart || absences.length > 1
          ? `${courses.join(", ")}.`
          : `${AbsenceText.lessons(lessons)}.`,
        excused ? `${open}.` : open,
        ...(excused || missed.length === 0 ? [] : [`${missed.join(", ")}.`]),
      ].join(" "),
    };
  });

  return {
    absences: each,
    lessons,
    inPart,
    open: each.some(({ open }) => open),
    exams: absences.flatMap(examsOn).map(({ name, subject }) => `${name} in ${subject} verpasst`),
  };
};

/** The term's school weeks, each day with what was missed on it. */
export const calendar = (
  term: Pick<TermAbsences, "dates" | "absences">,
  source: Lines & Desk,
  closures: ReadonlyArray<Pick<Closure.Row, "dates">>,
  today: CivilTime.PlainDate,
): ReadonlyArray<Week> => {
  const missed = Absence.missedDays(term.absences);

  const mondayOf = (day: CivilTime.PlainDate) =>
    CivilTime.addDays(day, 1 - CivilTime.dayOfWeek(day));

  const first = mondayOf(term.dates.start);
  const weeks = Math.floor(CivilTime.daysUntil(first, term.dates.end) / 7) + 1;

  const all = Arr.makeBy(weeks, (week) => {
    const monday = CivilTime.addDays(first, 7 * week);

    return {
      monday,
      days: Arr.makeBy(5, (weekday) => {
        const date = CivilTime.addDays(monday, weekday);

        return {
          date,
          school:
            CivilTime.contains(term.dates, date) &&
            !closures.some(({ dates }) => dates.some((range) => CivilTime.contains(range, date))),
          ahead: CivilTime.order(date, today) > 0,
          missed: Option.getOrUndefined(
            Option.map(
              Arr.findFirst(missed, (each) => sameDay(each.date, date)),
              (each) => missedOn(each, source),
            ),
          ),
        };
      }),
    };
  });

  // A term that begins or ends on a weekend has no school day in that week.
  return all.filter(({ days }) => days.some(({ date }) => CivilTime.contains(term.dates, date)));
};

/** Whether anyone has signed it, also with a signature that no longer counts. */
export const signed = ({
  parentSignature,
  teacherSignatures,
  classTeacherSignature,
}: Pick<Stored, "parentSignature" | "teacherSignatures" | "classTeacherSignature">): boolean =>
  [parentSignature, teacherSignatures, classTeacherSignature].some((each) => each !== undefined);
