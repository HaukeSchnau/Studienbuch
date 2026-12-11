import { Abitur, CivilTime, Grade, GradeRules, Standing, Subject, type Term } from "@stu/core";
import type { ExamLine } from "@stu/domain-ui/exam/ExamLine";
import type { CourseLine } from "@stu/domain-ui/grade/GradeOverview";
import type { SubjectMark } from "@stu/domain-ui/subject/SubjectMark";
import type { Pickable } from "@stu/domain-ui/calendar/Pickable";
import type { Tx } from "@stu/sync";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";

// The notebook's grades by term and course, with the engine's Stand for each course and the
// Schnitt for each term, as the Noten screens show them.

export * as Gradebook from "./Gradebook.ts";

/** One grade as the device holds it. */
export interface Stored {
  readonly id: string;
  readonly courseId: string;
  readonly termId: string;
  readonly kind: GradeRules.Kind;
  readonly value: number;
  readonly date: CivilTime.PlainDate;
  readonly note: string | undefined;
  /** An `Overall` that is the term's Zeugnisnote. */
  readonly endOfTerm: boolean;
  /** Absent in rows from before grades kept their scale (`Grade.scaleOf`). */
  readonly scale: GradeRules.Graded | undefined;
  /** This device hasn't sent it yet. */
  readonly waiting: boolean;
}

/** A grade in its course's list. */
export interface Entry extends Stored {
  /**
   * The grade's scale when the term's is another, after the student corrected the Jahrgang: the
   * grade shows on its own scale and doesn't count in the term's Stand and Schnitt.
   */
  readonly otherScale: GradeRules.Graded | undefined;
}

/** An enrollment as the device holds it: one term's grade level and courses. */
export interface Chosen {
  readonly termId: string;
  readonly gradeLevel: number;
  readonly courseIds: ReadonlyArray<string>;
}

/** What the Noten screens read from the device. */
export interface Source {
  readonly settings: GradeRules.Settings;
  readonly terms: ReadonlyArray<Tx.Entry<Term.Row>>;
  readonly enrollments: ReadonlyArray<Chosen>;
  /** The school's courses by id, named and marked by their subject, with the subject's id. */
  readonly courses: ReadonlyMap<string, Course>;
  readonly grades: ReadonlyArray<Stored>;
  /** The exams of the courses the notebook ever chose, as the school published them. */
  readonly exams: ReadonlyArray<ExamLine & { readonly courseId: string }>;
  /** The Prüfungsfach of each subject the student marked (`ExamSubjects.bySubject`). */
  readonly examSubjects: ReadonlyMap<string, GradeRules.ExamSubject>;
  /** The Abitur exam results the student entered, by subject (`ExamSubjects.results`). */
  readonly examResults: ReadonlyMap<string, number>;
}

export interface Course {
  readonly id: string;
  readonly subject: string;
  readonly mark: SubjectMark.Mark;
  readonly subjectId: string | undefined;
  /** What its subject counts as in the Abitur (`Subject.kindOf`). */
  readonly kind: Option.Option<Subject.Kind>;
}

/** A course in one term: what its row shows, and its grades newest first. */
export interface CourseBook extends CourseLine {
  readonly entries: ReadonlyArray<Entry>;
  /** In the term's course choice, so a new grade may be entered. A dropped course keeps its grades. */
  readonly chosen: boolean;
  readonly subjectId: string | undefined;
}

/** One term the student chose courses for. */
export interface TermBook {
  readonly id: string;
  readonly name: string;
  readonly dates: CivilTime.DateRange;
  readonly gradeLevel: number;
  /** None at a school whose state core doesn't know: grades show without a Stand. */
  readonly rules: Option.Option<GradeRules.Rules>;
  /** The term's chosen courses, and a dropped one that still has grades, by subject. */
  readonly courses: ReadonlyArray<CourseBook>;
  /** Over the chosen courses: a dropped one shows but doesn't count, as in legacy's Semesterschnitt. */
  readonly average: Option.Option<Standing.Average>;
  /** A Halbjahr of the Qualifikationsphase: Block I weighs its Schnitt, and it counts for the Abitur. */
  readonly examSubjects: boolean;
}

const newestFirst: Order.Order<Stored> = Order.flip(
  Order.combine(
    Order.mapInput(CivilTime.order, (grade: Stored) => grade.date),
    Order.mapInput(Order.String, (grade: Stored) => grade.id),
  ),
);

/** The share a course's estimate mixes by: the school's for its subject, else the state's. */
const shareOf = (rules: GradeRules.Rules, settings: GradeRules.Settings, course: Course) =>
  Option.match(Option.fromNullishOr(course.subjectId), {
    onNone: (): GradeRules.Share => ({ ratio: rules.defaultShare, from: "State" }),
    onSome: (subjectId) => GradeRules.share(rules, settings, Subject.Id.make(subjectId), undefined),
  });

/** Every term with a course choice, in the order of the school year. */
export const terms = (source: Source): ReadonlyArray<TermBook> =>
  source.terms
    .flatMap((term) =>
      Option.toArray(
        Option.map(
          Arr.findFirst(source.enrollments, (enrollment) => enrollment.termId === term.id),
          (enrollment) => book(source, term, enrollment),
        ),
      ),
    )
    .sort((a, b) => CivilTime.order(a.dates.start, b.dates.start));

const byTime: Order.Order<ExamLine> = Order.combine(
  Order.mapInput(CivilTime.order, (exam: ExamLine) => exam.date),
  Order.mapInput(Order.Number, (exam: ExamLine) => exam.start),
);

const book = (source: Source, term: Tx.Entry<Term.Row>, enrollment: Chosen): TermBook => {
  const rules = GradeRules.forTerm(source.settings, enrollment.gradeLevel);
  const today = Grade.termScale(rules);
  const blockI = GradeRules.countsExamSubjects(rules);
  const ofTerm = source.grades.filter((grade) => grade.termId === term.id);
  const ids = Arr.dedupe([...enrollment.courseIds, ...ofTerm.map((grade) => grade.courseId)]);

  const courses = ids
    .flatMap((id) => Option.toArray(Option.fromNullishOr(source.courses.get(id))))
    .map((course): CourseBook => {
      const entries = Arr.sort(
        ofTerm.filter((grade) => grade.courseId === course.id),
        newestFirst,
      ).map((grade): Entry => {
        const own = Grade.scaleOf(grade, today);

        return {
          ...grade,
          otherScale: Option.getOrUndefined(
            Option.filter(own, (each) => !Option.contains(today, each)),
          ),
        };
      });

      const counted = entries
        .filter((entry) => entry.otherScale === undefined)
        .map((entry) => Grade.counted(entry.id, entry));

      const chosen = enrollment.courseIds.includes(course.id);

      const exams = chosen
        ? Arr.sort(
            source.exams.filter(
              (exam) =>
                exam.courseId === course.id && CivilTime.contains(term.row.dates, exam.date),
            ),
            byTime,
          )
        : [];

      return {
        id: course.id,
        subject: course.subject,
        mark: course.mark,
        grades: entries.length,
        entries,
        chosen,
        exams,
        subjectId: course.subjectId,
        // A course dropped mid-term may share the chosen one's subject, and keeps its weight.
        examSubject: blockI && chosen ? source.examSubjects.get(course.subjectId ?? "") : undefined,
        parts: Standing.parts(counted),
        standing: Option.match(rules, {
          onNone: () => Standing.Result.None(),
          onSome: (each) => Standing.ofCourse(counted, shareOf(each, source.settings, course)),
        }),
      };
    })
    .sort((a, b) => a.subject.localeCompare(b.subject, "de"));

  return {
    id: term.id,
    name: term.row.name,
    dates: term.row.dates,
    gradeLevel: enrollment.gradeLevel,
    rules,
    courses,
    average: Option.flatMap(rules, (each) =>
      Standing.average(
        each,
        courses
          .filter(({ chosen }) => chosen)
          .map(({ standing, examSubject }) => ({ standing, examSubject })),
      ),
    ),
    examSubjects: blockI,
  };
};

/**
 * Where the Qualifikationsphase leads (`Abitur.project`): each of its terms' chosen courses and
 * their Stände, by subject. A Stand is final once it is the term's Zeugnisnote. None before the
 * student chose courses for one.
 */
export const abitur = (
  books: ReadonlyArray<TermBook>,
  { examSubjects, examResults, courses }: Pick<Source, "examSubjects" | "examResults" | "courses">,
): Option.Option<Abitur.Projection> => {
  const qualifying = books.filter((book) => book.examSubjects);

  return qualifying.length === 0
    ? Option.none()
    : Option.some(
        Abitur.project({
          halbjahre: qualifying.map((book) => ({
            gradeLevel: book.gradeLevel,
            chosen: book.courses.flatMap((course) =>
              course.chosen ? [course.subjectId ?? course.id] : [],
            ),
            results: new Map(
              book.courses.flatMap((course) =>
                course.chosen
                  ? Option.toArray(
                      Option.map(Standing.value(course.standing), (value) => [
                        course.subjectId ?? course.id,
                        { value, estimated: !zeugnisnote(course) },
                      ]),
                    )
                  : [],
              ),
            ),
          })),
          examSubjects,
          results: examResults,
          kinds: new Map(
            [...courses.values()].flatMap((course) =>
              Option.toArray(
                Option.map(course.kind, (kind) => [course.subjectId ?? course.id, kind] as const),
              ),
            ),
          ),
        }),
      );
};

/** The Abitur's exams are written in Jahrgang 13, so its Halbjahre take their results. */
export const examsWritten = (books: ReadonlyArray<TermBook>, today: CivilTime.PlainDate) =>
  books.some(
    (book) =>
      book.examSubjects && book.gradeLevel === 13 && CivilTime.order(book.dates.start, today) <= 0,
  );

const zeugnisnote = ({ standing, entries }: CourseBook) =>
  standing._tag === "Entered" &&
  entries.some((entry) => entry.id === standing.grade.id && entry.endOfTerm);

/**
 * The scale grades are entered on in the term. None for a Lernentwicklungsbericht, and at a school
 * whose rules core doesn't know.
 */
export const scale = (term: TermBook) => Grade.termScale(term.rules);

/**
 * The dates a grade of the term may have: from the term's start to today, or to its end once it is
 * over, and an edited grade's own date.
 */
export const days = (
  term: Pick<TermBook, "dates">,
  today: CivilTime.PlainDate,
  kept?: CivilTime.PlainDate,
): Pickable.Days => {
  const { start, end } = term.dates;
  const last = CivilTime.order(today, end) < 0 ? today : end;

  return { range: { start, end: CivilTime.order(last, start) < 0 ? start : last }, kept };
};

/** Today, or the nearest day of the term's `days` to it, which a new grade starts from. */
export const firstDay = (term: Pick<TermBook, "dates">, today: CivilTime.PlainDate) => {
  const { range } = days(term, today);

  return CivilTime.order(today, range.start) < 0
    ? range.start
    : CivilTime.order(today, range.end) > 0
      ? range.end
      : today;
};
