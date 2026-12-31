import {
  Abitur,
  CivilTime,
  type Closure,
  CourseHistory,
  type CourseOffering,
  Enrollment,
  ExamSubjects,
  Grade,
  GradeRules,
  Standing,
  Subject,
  type Term,
} from "@stu/core";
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
  /** Absent in rows from before grades kept it (`Standing.byTime`). */
  readonly enteredAt: CivilTime.Instant | undefined;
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
  /** The one that counts ({@link countingOfSeveral}), which its row then says. */
  readonly counts: boolean;
}

/** A Kurswahl or a history entry as the device holds it: one term's grade level and courses. */
export interface Chosen {
  readonly termId: string;
  readonly gradeLevel: number;
  readonly courseIds: ReadonlyArray<string>;
}

/** What the Noten screens read from the device. */
export interface Source {
  readonly settings: GradeRules.Settings;
  readonly terms: ReadonlyArray<Tx.Entry<Term.Row>>;
  /** The school's Ferien and Feiertage. */
  readonly closures: ReadonlyArray<Pick<Closure.Row, "dates">>;
  /** The Kurswahlen the notebook holds, one per term at most. */
  readonly enrollments: ReadonlyArray<Chosen>;
  /** The notebook's history: copies of Kurswahlen, and terms the student entered afterwards. */
  readonly kept: ReadonlyArray<Chosen>;
  /** The last Kurswahl for a Halbjahr without one (`Enrollment.carried`). */
  readonly carried: ReadonlyArray<Chosen>;
  /** Which grade levels each term offered courses to, which {@link missing} asks. */
  readonly offerings: ReadonlyArray<Pick<CourseOffering.Row, "termId" | "gradeLevels">>;
  /** The school's day at its import's last read (`Enrollment.lastRead`). */
  readonly lastRead: Option.Option<CivilTime.PlainDate>;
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
  /** The subject as a week's cell names it, such as "Mathe". */
  readonly short: string;
  readonly mark: SubjectMark.Mark;
  readonly subjectId: string | undefined;
  /** What its subject counts as in the Abitur (`Subject.kindOf`). */
  readonly kind: Option.Option<Subject.Kind>;
}

/** A course in one term: what its row shows, and its grades newest first. */
export interface CourseBook extends CourseLine {
  readonly entries: ReadonlyArray<Entry>;
  readonly short: string;
  /** In the term's course choice, so a new grade may be entered. A dropped course keeps its grades. */
  readonly chosen: boolean;
  readonly subjectId: string | undefined;
  /**
   * The subject that holds `examSubject`: the course's own, or another of its Fach
   * (`ExamSubjects.ofFach`). A change of the mark writes to it.
   */
  readonly markedSubject: string | undefined;
}

/** One term the student took courses in. */
export interface TermBook {
  readonly id: string;
  readonly schoolYearId: string;
  readonly name: string;
  readonly dates: CivilTime.DateRange;
  /** Its school year, from the first of the year's terms to the last. */
  readonly year: CivilTime.DateRange;
  /** The last day before Ferien the term ends in, as in summer, when the Zeugnisse are out. */
  readonly lastSchoolDay: CivilTime.PlainDate;
  readonly gradeLevel: number;
  /**
   * It is over and the notebook holds no Kurswahl for it, so the student may change its courses
   * (`courseHistory.record`).
   */
  readonly editable: boolean;
  /** None at a school whose state core doesn't know: grades show without a Stand. */
  readonly rules: Option.Option<GradeRules.Rules>;
  /** The term's chosen courses, and a dropped one that still has grades, by subject. */
  readonly courses: ReadonlyArray<CourseBook>;
  /** Over the chosen courses: a dropped one shows but doesn't count, as in legacy's Semesterschnitt. */
  readonly average: Option.Option<Standing.Average>;
  /** A Halbjahr of the Qualifikationsphase: Block I weighs its Schnitt, and it counts for the Abitur. */
  readonly examSubjects: boolean;
  /**
   * The subjects of the last choice that have no course here, while the student hasn't chosen for the
   * term, such as Mathematik after its course split. The Abitur waits for them.
   */
  readonly undecided: ReadonlyArray<string>;
}

/** The later grade first, as the Stand reads them, so of one day's grades the one that counts leads. */
const newestFirst: Order.Order<Stored> = Order.flip(Standing.byTime);

/** The share a course's estimate mixes by: the school's for its subject, else the state's. */
const shareOf = (rules: GradeRules.Rules, settings: GradeRules.Settings, course: Course) =>
  Option.match(Option.fromNullishOr(course.subjectId), {
    onNone: (): GradeRules.Share => ({ ratio: rules.defaultShare, from: "State" }),
    onSome: (subjectId) => GradeRules.share(rules, settings, Subject.Id.make(subjectId), undefined),
  });

/**
 * The Mitarbeit and the Gesamtnote that count, where the course has several of the kind and the
 * others don't. None for the Klausuren, which all count, and no Mitarbeit where its `share` is 0.
 */
const countingOfSeveral = (
  counted: ReadonlyArray<Standing.Grade>,
  { oral }: Standing.Parts,
  standing: Standing.Result,
  share: GradeRules.Share,
): ReadonlyArray<string> =>
  [
    ...Option.toArray(Option.filter(oral, () => share.ratio.other > 0)),
    ...(standing._tag === "Entered" ? [standing.grade] : []),
  ].flatMap(({ id, kind }) =>
    counted.filter((each) => each.kind === kind).length > 1 ? [id] : [],
  );

const byStart = Order.mapInput(CivilTime.order, (term: Tx.Entry<Term.Row>) => term.row.dates.start);

const holdsKurswahl = (source: Pick<Source, "enrollments">, termId: string) =>
  source.enrollments.some((enrollment) => enrollment.termId === termId);

/**
 * The Jahrgang the student had in the term `id`, by the `known` one of another term: a Jahrgang less
 * for each school year between them. A student who repeated a year had another one.
 */
const levelIn = (
  source: Pick<Source, "terms">,
  id: string,
  known: { readonly termId: string; readonly gradeLevel: number },
): number => {
  const ordered = Arr.sort(source.terms, byStart);
  const years: ReadonlyArray<string> = Arr.dedupe(ordered.map((term) => term.row.schoolYearId));

  const yearOf = (termId: string) =>
    years.indexOf(ordered.find((term) => term.id === termId)?.row.schoolYearId ?? "");

  return known.gradeLevel - (yearOf(known.termId) - yearOf(id));
};

/** The subjects of a choice's courses, by the id the Abitur counts them under. */
const subjectsOf = (
  { courses }: Pick<Source, "courses">,
  choice: Chosen | undefined,
): ReadonlyArray<string> =>
  (choice?.courseIds ?? []).flatMap((id) => {
    const course = courses.get(id);

    return course === undefined ? [] : [subjectOf(course)];
  });

/**
 * Every term with courses by `today` (`CourseHistory.takenBy`), or with grades of a course it no
 * longer lists, in the order of the school year. So a term whose courses are gone shows as long as a
 * grade is filed in it, and one with nothing filed in it is {@link missing}.
 */
export const terms = (source: Source, today: CivilTime.PlainDate): ReadonlyArray<TermBook> => {
  const ordered = Arr.sort(source.terms, byStart);
  const taken = CourseHistory.takenBy(source, today, source.grades);
  const choiceIn = (term: Tx.Entry<Term.Row>) => taken.find((each) => each.termId === term.id);
  const latest = ordered.flatMap((term) => choiceIn(term) ?? []).at(-1);

  const undecidedIn = (term: Tx.Entry<Term.Row>) => {
    if ([...source.enrollments, ...source.kept].some((each) => each.termId === term.id)) return [];

    const last = ordered
      .slice(0, ordered.indexOf(term))
      .flatMap((each) => choiceIn(each) ?? [])
      .at(-1);

    const here = subjectsOf(source, choiceIn(term));

    return subjectsOf(source, last).filter((subject) => !here.includes(subject));
  };

  return ordered.flatMap((term) => {
    const choice =
      choiceIn(term) ??
      (latest === undefined
        ? undefined
        : { termId: term.id, gradeLevel: levelIn(source, term.id, latest), courseIds: [] });

    return choice === undefined ||
      (choice.courseIds.length === 0 && !source.grades.some((each) => each.termId === term.id))
      ? []
      : [{ ...book(source, term, choice), undecided: undecidedIn(term) }];
  });
};

/** An ended term without courses, in which the student's Jahrgang had some: "Kurse eintragen". */
export interface Missing {
  readonly id: string;
  readonly name: string;
  readonly dates: CivilTime.DateRange;
  /** The Jahrgang the student had then ({@link levelIn}, by the latest book). */
  readonly gradeLevel: number;
  /** A Halbjahr of the Qualifikationsphase, which the Abitur card asks for. */
  readonly examSubjects: boolean;
  /** The Halbjahr takes grades: not one with Lernentwicklungsberichte or without known rules. */
  readonly graded: boolean;
}

/**
 * The ended terms (`Enrollment.endedBy`, so none that `courseHistory.record` refuses as open)
 * without a Kurswahl or a book among `books`, in which the Jahrgang the student had then had
 * offerings. None before the student chose courses for some term.
 */
export const missing = (source: Source, books: ReadonlyArray<TermBook>): ReadonlyArray<Missing> =>
  Option.match(Arr.last(books), {
    onNone: () => [],
    onSome: (latest) =>
      Arr.sort(source.terms, byStart).flatMap((term): ReadonlyArray<Missing> => {
        const gradeLevel = levelIn(source, term.id, { ...latest, termId: latest.id });

        const skipped =
          books.some((each) => each.id === term.id) ||
          holdsKurswahl(source, term.id) ||
          !Enrollment.endedBy(term.row, source.lastRead) ||
          !source.offerings.some(
            (each) => each.termId === term.id && each.gradeLevels.includes(gradeLevel),
          );

        const rules = GradeRules.forTerm(source.settings, gradeLevel);

        return skipped
          ? []
          : [
              {
                id: term.id,
                name: term.row.name,
                dates: term.row.dates,
                gradeLevel,
                examSubjects: GradeRules.countsExamSubjects(rules),
                graded: Option.isSome(Grade.termScale(rules)),
              },
            ];
      }),
  });

/** The subject a course counts under in the Abitur: its own, else the course. */
const subjectOf = (course: Pick<Course, "id" | "subjectId">) => course.subjectId ?? course.id;

/** Each subject's kind, by the subject a course counts under. */
const kindsOf = (courses: Source["courses"]): ReadonlyMap<string, Subject.Kind> =>
  new Map(
    [...courses.values()].flatMap((course) =>
      Option.toArray(Option.map(course.kind, (kind) => [subjectOf(course), kind] as const)),
    ),
  );

const byTime: Order.Order<ExamLine> = Order.combine(
  Order.mapInput(CivilTime.order, (exam: ExamLine) => exam.date),
  Order.mapInput(Order.Number, (exam: ExamLine) => exam.start),
);

const lastSchoolDay = (
  closures: Source["closures"],
  end: CivilTime.PlainDate,
): CivilTime.PlainDate =>
  Arr.findFirst(
    closures.flatMap(({ dates }) => dates),
    (range) => CivilTime.contains(range, end),
  ).pipe(
    Option.match({
      onNone: () => end,
      onSome: ({ start }) => CivilTime.addDays(start, -1),
    }),
  );

/** Whether none of the term's courses has a grade, on whatever scale. */
export const isUngraded = ({ courses }: Pick<TermBook, "courses">) =>
  courses.every(({ grades }) => grades === 0);

/** The dates of `term`'s school year, as far as the school published its terms. */
const yearOf = (
  terms: Source["terms"],
  { row: { schoolYearId, dates } }: Tx.Entry<Term.Row>,
): CivilTime.DateRange =>
  terms
    .filter(({ row }) => row.schoolYearId === schoolYearId)
    .reduce(
      ({ start, end }, { row }) => ({
        start: CivilTime.order(row.dates.start, start) < 0 ? row.dates.start : start,
        end: CivilTime.order(row.dates.end, end) > 0 ? row.dates.end : end,
      }),
      dates,
    );

const book = (
  source: Source,
  term: Tx.Entry<Term.Row>,
  enrollment: Chosen,
): Omit<TermBook, "undecided"> => {
  const rules = GradeRules.forTerm(source.settings, enrollment.gradeLevel);
  const today = Grade.termScale(rules);
  const blockI = GradeRules.countsExamSubjects(rules);
  const kinds = kindsOf(source.courses);
  const ofTerm = source.grades.filter((grade) => grade.termId === term.id);
  const ids = Arr.dedupe([...enrollment.courseIds, ...ofTerm.map((grade) => grade.courseId)]);

  const courses = ids
    .flatMap((id) => Option.toArray(Option.fromNullishOr(source.courses.get(id))))
    .map((course): CourseBook => {
      const entries = Arr.sort(
        ofTerm.filter((grade) => grade.courseId === course.id),
        newestFirst,
      ).map((grade) => {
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

      const parts = Standing.parts(counted);

      const share = Option.map(rules, (each) => shareOf(each, source.settings, course));

      const standing = Option.match(share, {
        onNone: () => Standing.Result.None(),
        onSome: (each) => Standing.ofCourse(counted, each),
      });

      const counting =
        Option.isSome(today) && Option.isSome(share)
          ? countingOfSeveral(counted, parts, standing, share.value)
          : [];

      const chosen = enrollment.courseIds.includes(course.id);

      // A course dropped mid-term may share the chosen one's Fach, and keeps its weight.
      const marked =
        blockI && chosen
          ? Option.getOrUndefined(
              ExamSubjects.ofFach(source.examSubjects, kinds, subjectOf(course)),
            )
          : undefined;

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
        short: course.short,
        mark: course.mark,
        grades: entries.length,
        entries: entries.map((entry) => ({ ...entry, counts: counting.includes(entry.id) })),
        chosen,
        exams,
        subjectId: course.subjectId,
        examSubject: marked?.examSubject,
        markedSubject: marked?.subject,
        parts,
        standing,
      };
    })
    .sort((a, b) => a.subject.localeCompare(b.subject, "de"));

  return {
    id: term.id,
    schoolYearId: term.row.schoolYearId,
    name: term.row.name,
    dates: term.row.dates,
    year: yearOf(source.terms, term),
    lastSchoolDay: lastSchoolDay(source.closures, term.row.dates.end),
    gradeLevel: enrollment.gradeLevel,
    editable: !holdsKurswahl(source, term.id) && Enrollment.endedBy(term.row, source.lastRead),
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
  // A term whose courses were all removed but that keeps a grade is still missing, not taken.
  const qualifying = books.filter(
    (book) => book.examSubjects && book.courses.some(({ chosen }) => chosen),
  );

  return qualifying.length === 0
    ? Option.none()
    : Option.some(
        Abitur.project({
          halbjahre: qualifying.map((book) => ({
            name: book.name,
            schoolYear: book.schoolYearId,
            gradeLevel: book.gradeLevel,
            chosen: [
              ...book.courses.flatMap((course) => (course.chosen ? [subjectOf(course)] : [])),
              ...book.undecided,
            ],
            results: new Map(
              book.courses.flatMap((course) =>
                course.chosen
                  ? Option.toArray(
                      Option.map(Standing.value(course.standing), (value) => [
                        subjectOf(course),
                        { value, estimated: !zeugnisnote(course) },
                      ]),
                    )
                  : [],
              ),
            ),
          })),
          examSubjects,
          results: examResults,
          kinds: kindsOf(courses),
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

/** The name of a subject the student has a course in, for a Prüfungsfach. */
export const subjectName = (
  courses: Source["courses"],
  subjectId: string | undefined,
): string | undefined =>
  [...courses.values()].find((each) => each.subjectId === subjectId)?.subject;
