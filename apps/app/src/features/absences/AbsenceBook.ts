import { Absence, CivilTime, type Closure, type School, Term } from "@stu/core";
import type { Board, Done } from "@stu/domain-ui/absence/AbsenceBoard";
import type { MissedDay, OnDay, Week } from "@stu/domain-ui/absence/AbsenceCalendar";
import type { AbsenceLine, SignerLine, Slip } from "@stu/domain-ui/absence/AbsenceSlip";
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
  /** What is still open (`openOf`), as the Übersicht counts it over the school year. */
  readonly open: number;
}

/** One term the student took courses in, with its absences. */
export interface TermAbsences {
  readonly id: string;
  readonly schoolYearId: string;
  readonly name: string;
  readonly dates: CivilTime.DateRange;
  /** The courses the student takes in it, none once the device holds no choice for it. */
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
 * Every term with courses, or with absences filed in it, in the order of the school year. So a term
 * whose courses are gone, as the student removed them in Noten (`courseHistory.remove`), shows as
 * long as something is filed in it.
 */
export const terms = (source: Source): ReadonlyArray<TermAbsences> =>
  source.terms
    .flatMap((term): ReadonlyArray<TermAbsences> => {
      const courseIds = source.enrollments.find((each) => each.termId === term.id)?.courseIds ?? [];

      const absences = Arr.sort(
        source.absences.filter((absence) => absence.termId === term.id),
        newestFirst,
      );

      return courseIds.length === 0 && absences.length === 0
        ? []
        : [
            {
              id: term.id,
              schoolYearId: term.row.schoolYearId,
              name: term.row.name,
              dates: term.row.dates,
              courseIds,
              absences,
              counted: {
                absences: absences.length,
                days: Absence.days(absences),
                lessons: Absence.lessonsOf(absences),
                open: AbsenceText.openCount(openOf(absences, source)),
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

/**
 * What is still open about the absences: the ones someone has to sign, and each missed Klausur that
 * isn't sorted out, signed or not. Every page and count asks here.
 */
const openOf = (
  absences: ReadonlyArray<Stored>,
  source: Pick<Source, "enrollments" | "school" | "ofAge">,
) => ({
  unsigned: absences.filter((absence) => !Absence.excused(absence, rule(absence, source))),
  exams: absences.flatMap((absence) =>
    (absence.exams ?? []).filter(({ settled }) => !settled).map((exam) => ({ absence, exam })),
  ),
});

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
  reason: Absence.statedReason(absence),
  lessons: Absence.lessons(absence),
  courses: absence.courses
    .map(({ courseId }) => nameIn(absence.courses, source)(courseId))
    .sort((a, b) => a.localeCompare(b, "de")),
  signers: signerLines(absence, source),
  excused: Absence.excused(absence, rule(absence, source)),
  waiting: absence.waiting,
});

/**
 * An absence as its large slip, with short subject names and every signature it holds. A teacher's line says
 * their course: a name under a drawing would look as if that person had signed, which nobody checks.
 */
export const largeSlip = (absence: Stored, source: Lines & Desk): Slip => {
  const shown = line(absence, source);
  const brief = nameIn(absence.courses, source, (id) => briefOf(source, id));

  return {
    ...shown,
    brief: absence.courses
      .map(({ courseId }) => briefOf(source, courseId))
      .sort((a, b) => a.localeCompare(b, "de")),
    signers: shown.signers.map((signing) =>
      signing.signer._tag === "Teacher"
        ? {
            ...signing,
            name: brief(signing.signer.courseId),
            teacher: source.teachers.get(signing.signer.courseId),
          }
        : { ...signing, name: SignatureText.short(signing.whose) },
    ),
  };
};

/** An absence as the small slip on the desk, without the signatures nobody needs any more. */
export const slip = (absence: Stored, source: Lines & Desk): Slip => {
  const { signers, ...large } = largeSlip(absence, source);

  return { ...large, signers: signers.filter(({ status }) => status !== "Void") };
};

/** The courses of the absences that still need something, whose teachers the papers name. */
export const openCourses = (source: Source): ReadonlySet<string> => {
  const { unsigned, exams } = openOf(source.absences, source);

  return new Set(
    [...unsigned, ...exams.map(({ absence }) => absence)].flatMap(({ courses }) =>
      courses.map(({ courseId }) => courseId),
    ),
  );
};

const briefOf = (source: Names & Pick<Desk, "looks">, id: string) =>
  source.looks.get(id)?.brief ?? courseName(source, id);

type ExamNames = Names & Pick<Desk, "looks"> & Partial<Pick<Desk, "teachers">>;

/** A Klausur an absence notes as missed, as its sheet. */
const sheetOf = (
  { id }: Stored,
  { courseId, date, kind, settled }: Absence.NotedExam,
  source: ExamNames,
): MissedExam => {
  const subject = courseName(source, courseId);

  return {
    absence: id,
    courseId,
    date,
    name: ExamLine.short(ExamLine.name(kind === undefined ? {} : { kind })),
    subject,
    brief: briefOf(source, courseId),
    mark: source.looks.get(courseId)?.mark ?? SubjectMark.ofCourse(subject),
    teacher: source.teachers?.get(courseId),
    settled,
  };
};

const examsOf = (absence: Stored, source: ExamNames): ReadonlyArray<MissedExam> =>
  (absence.exams ?? []).map((exam) => sheetOf(absence, exam, source));

/** The terms of the school year that holds `today`. */
export const thisYear = (
  books: ReadonlyArray<TermAbsences>,
  today: CivilTime.PlainDate,
): ReadonlyArray<TermAbsences> => {
  const year = Option.map(Term.shown(books, today, undefined), (term) => term.schoolYearId);

  return books.filter((term) => Option.contains(year, term.schoolYearId));
};

const doneOn = (done: Done) => (done.kind === "exam" ? done.exam.date : done.slip.days.start);

/**
 * What the student still has to do, and what is done, over the school year that holds `today`. An
 * earlier year's open absences stay in their own Halbjahr: nobody signs those any more, and they
 * would stand above the new ones for good.
 */
export const board = (source: Source & Desk, today: CivilTime.PlainDate): Board => {
  const absences = thisYear(terms(source), today)
    .flatMap((term) => term.absences)
    .sort((a, b) => newestFirst(b, a));

  const open = openOf(absences, source);

  const done: ReadonlyArray<Done> = [
    ...absences
      .filter((absence) => !open.unsigned.includes(absence))
      .map((absence): Done => ({ kind: "absence", slip: slip(absence, source) })),
    ...absences
      .flatMap((absence) => examsOf(absence, source))
      .flatMap((exam): ReadonlyArray<Done> => (exam.settled ? [{ kind: "exam", exam }] : [])),
  ];

  return {
    exams: Arr.sort(
      open.exams.map(({ absence, exam }) => sheetOf(absence, exam, source)),
      Order.mapInput(CivilTime.order, (exam: MissedExam) => exam.date),
    ),
    unsigned: open.unsigned.map((absence) => slip(absence, source)),
    done: Arr.sort(done, Order.flip(Order.mapInput(CivilTime.order, doneOn))),
  };
};

const sameDay = (a: CivilTime.PlainDate, b: CivilTime.PlainDate) => CivilTime.order(a, b) === 0;

/** What a missed day says, for each absence on it: what was missed, and what is open. */
const missedOn = (
  { date, absences, lessons, inPart }: Absence.MissedDay<Stored>,
  source: Lines & Pick<Desk, "looks">,
): MissedDay => {
  const examsOn = (absence: Stored) =>
    examsOf(absence, source).filter((exam) => sameDay(exam.date, date));

  const each = Arr.map(absences, (absence): OnDay => {
    const { excused, signers } = line(absence, source);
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
    examOpen: absences.flatMap(examsOn).some(({ settled }) => !settled),
    exams: absences.flatMap(examsOn).map(({ name, subject }) => `${name} in ${subject} verpasst`),
  };
};

/** The term's school weeks, each day with what was missed on it. */
export const calendar = (
  term: Pick<TermAbsences, "dates" | "absences">,
  source: Lines & Pick<Desk, "looks">,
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

/** The calendar's missed days. */
export const missedIn = (weeks: ReadonlyArray<Week>) =>
  weeks.flatMap(({ days }) => days).filter(({ missed }) => missed !== undefined);

/** The day the calendar opens on: the last one with something still open, else the last one missed. */
export const opensOn = (weeks: ReadonlyArray<Week>): CivilTime.PlainDate | undefined => {
  const missed = missedIn(weeks);

  return (
    missed.findLast((day) => day.missed?.open === true || day.missed?.examOpen === true) ??
    missed.at(-1)
  )?.date;
};

/** Whether anyone has signed it, also with a signature that no longer counts. */
export const signed = ({
  parentSignature,
  teacherSignatures,
  classTeacherSignature,
}: Pick<Stored, "parentSignature" | "teacherSignatures" | "classTeacherSignature">): boolean =>
  [parentSignature, teacherSignatures, classTeacherSignature].some((each) => each !== undefined);
