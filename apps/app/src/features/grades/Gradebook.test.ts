import { describe, expect, it } from "@effect/vitest";
import { CivilTime, type GradeRules, SchoolYear, Subject, Term } from "@stu/core";
import { SubjectMark } from "@stu/domain-ui/subject/SubjectMark";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { Gradebook } from "./Gradebook.ts";

const date = Schema.decodeSync(CivilTime.PlainDate);

const term = (id: string, start: string, end: string, name: string, year = "2026") => ({
  id: Term.Id.make(id),
  row: {
    schoolYearId: SchoolYear.Id.make(year),
    name,
    dates: { start: date(start), end: date(end) },
  },
});

const winter = term("2026-1", "2026-08-01", "2027-01-31", "1. Halbjahr 2026/27");

const summer = term("2026-2", "2027-02-01", "2027-07-31", "2. Halbjahr 2026/27");

const q1 = term("2025-1", "2025-08-01", "2026-01-31", "1. Halbjahr 2025/26", "2025");

const q2 = term("2025-2", "2026-02-01", "2026-07-31", "2. Halbjahr 2025/26", "2025");

const course = (
  id: string,
  name: string,
  shortName: string,
  kind?: Subject.Kind,
): Gradebook.Course => ({
  id,
  subjectId: shortName.toLowerCase(),
  kind: Option.fromUndefinedOr(kind),
  ...SubjectMark.named(id, Option.some({ name, shortName })),
  short: name,
});

const grade = (
  id: string,
  courseId: string,
  kind: GradeRules.Kind,
  value: number,
  on: string,
  termId: string = winter.id,
): Gradebook.Stored => ({
  id,
  courseId,
  termId,
  kind,
  value,
  date: date(on),
  note: undefined,
  endOfTerm: false,
  enteredAt: undefined,
  scale: undefined,
  waiting: false,
});

const exam = (id: string, courseId: string, on: string, start: number) => ({
  id,
  courseId,
  date: date(on),
  start: CivilTime.TimeOfDay.make(start * 3_600_000),
  end: CivilTime.TimeOfDay.make((start + 1.5) * 3_600_000),
  kind: undefined,
});

/** Lena in Jahrgang 11 at a school under Niedersachsen's rules, winter term only. */
const source: Gradebook.Source = {
  settings: { state: "DE-NI", firstGradedLevel: 8 },
  terms: [summer, winter],
  closures: [],
  enrollments: [{ termId: winter.id, gradeLevel: 11, courseIds: ["ma-1", "de-1"] }],
  kept: [],
  carried: [],
  offerings: [],
  lastRead: Option.none(),
  courses: new Map([
    ["ma-1", course("ma-1", "Mathematik", "MA")],
    ["de-1", course("de-1", "Deutsch", "DE")],
    ["ku-1", course("ku-1", "Kunst", "KU")],
  ]),
  grades: [
    grade("a", "ma-1", "Written", 12, "2026-09-18"),
    grade("b", "ma-1", "Oral", 9, "2026-10-21"),
    grade("c", "de-1", "Overall", 11, "2026-11-06"),
    // Kunst left the course choice after its Klausur.
    grade("d", "ku-1", "Written", 13, "2026-10-09"),
  ],
  exams: [
    exam("ma-later", "ma-1", "2026-12-01", 8),
    exam("ma-sooner", "ma-1", "2026-11-19", 10),
    exam("ma-summer", "ma-1", "2027-03-02", 8),
    exam("ku-dropped", "ku-1", "2026-12-03", 8),
  ],
  examSubjects: new Map([["ma", 1]]),
  examResults: new Map(),
};

/** The books in November, or on another day. */
const booksOf = (held: Gradebook.Source, today = "2026-11-16") =>
  Gradebook.terms(held, date(today));

const lines = (book: Gradebook.TermBook) =>
  book.courses.map((each) => `${each.subject} ${each.standing._tag} ${String(each.grades)}`);

describe("Gradebook.terms", () => {
  it("gives the terms with a course choice, and each course's Stand by subject", () => {
    const books = booksOf(source);

    expect(books.map((each) => each.name)).toEqual(["1. Halbjahr 2026/27"]);
    expect(books.map(lines)).toEqual([
      ["Deutsch Entered 1", "Kunst Estimated 1", "Mathematik Estimated 2"],
    ]);

    // Kunst shows, but only chosen courses count in the Schnitt, until it is chosen again.
    const counts = (enrollments: Gradebook.Source["enrollments"]) =>
      booksOf({ ...source, enrollments }).map((each) =>
        Option.map(each.average, ({ counted, of }) => [counted, of]),
      );

    expect(counts(source.enrollments)).toEqual([Option.some([2, 2])]);
    expect(
      counts([{ termId: winter.id, gradeLevel: 11, courseIds: ["ma-1", "de-1", "ku-1"] }]),
    ).toEqual([Option.some([3, 3])]);
  });

  it("shows a grade on its own scale and leaves it out of the Stand after a Jahrgang change", () => {
    // Points entered in Jahrgang 11, then a mark after the student corrected it to 10.
    const [book] = booksOf({
      ...source,
      enrollments: [{ termId: winter.id, gradeLevel: 10, courseIds: ["ma-1"] }],
      grades: [
        { ...grade("a", "ma-1", "Written", 2, "2026-09-18"), scale: "Points" },
        grade("b", "ma-1", "Written", 12, "2026-09-25"),
        grade("c", "ma-1", "Written", 3, "2026-10-09"),
      ],
    });

    const [math] = book?.courses ?? [];

    expect(math?.entries.map(({ id, otherScale }) => [id, otherScale])).toEqual([
      ["c", undefined],
      ["b", "Points"],
      ["a", "Points"],
    ]);
    expect(Option.map(math?.parts.written ?? Option.none(), BigDecimal.format)).toEqual(
      Option.some("3"),
    );
  });

  it("marks the one that counts among several Mitarbeit grades or Gesamtnoten", () => {
    const marked = (
      grades: ReadonlyArray<Gradebook.Stored>,
      settings: GradeRules.Settings = source.settings,
    ) =>
      booksOf({ ...source, settings, grades }).flatMap((book) =>
        book.courses.flatMap((each) =>
          each.entries.filter(({ counts }) => counts).map(({ id }) => id),
        ),
      );

    const older = grade("older", "ma-1", "Oral", 9, "2026-10-21");
    const latest = grade("latest", "ma-1", "Oral", 12, "2026-11-20");
    const interim = grade("interim", "ma-1", "Overall", 10, "2027-01-22");
    const report = { ...grade("a-report", "ma-1", "Overall", 11, "2027-01-22"), endOfTerm: true };

    expect(marked([latest])).toEqual([]);
    expect(marked([older, latest])).toEqual(["latest"]);
    expect(marked([older, latest, interim])).toEqual(["latest"]);
    expect(marked([interim, report])).toEqual(["a-report"]);

    // Every Klausur counts, and one of another course or on another scale is no rival.
    expect(
      marked([
        grade("a", "ma-1", "Written", 9, "2026-10-21"),
        grade("b", "ma-1", "Written", 12, "2026-11-20"),
        grade("c", "de-1", "Oral", 12, "2026-11-20"),
        latest,
        { ...older, scale: "Marks" },
      ]),
    ).toEqual([]);

    // At a school where only the Klausuren of a subject count, no Mitarbeit does.
    expect(
      marked([older, latest], {
        ...source.settings,
        writtenShareBySubject: [
          { subjectId: Subject.Id.make("ma"), share: { written: 1, other: 0 } },
        ],
      }),
    ).toEqual([]);

    // Without the state's rules no Stand shows that a grade could count in.
    expect(marked([older, latest], { state: "DE-BY" })).toEqual([]);
  });

  it("spans a term's school year over both its halves", () => {
    const [first] = booksOf({ ...source, terms: [q2, summer, winter] });

    expect(first?.year).toEqual({ start: winter.row.dates.start, end: summer.row.dates.end });
  });

  // The Zeugnis comes before the Ferien, not on 31 July.
  it.each([
    ["the Ferien it ends in", "2027-01-20", "2027-02-10", "2027-01-19"],
    ["none after it", "2027-02-01", "2027-02-10", "2027-01-31"],
  ])("ends a term's school days by %s", (_, start, end, last) => {
    const closures = [{ dates: [{ start: date(start), end: date(end) }] }];
    const [first] = booksOf({ ...source, closures });

    expect(first?.lastSchoolDay).toEqual(date(last));
  });

  it("gives each chosen course its exams in the term, in order of time", () => {
    const [book] = booksOf(source);

    expect(book?.courses.map((each) => [each.subject, each.exams.map(({ id }) => id)])).toEqual([
      ["Deutsch", []],
      ["Kunst", []],
      ["Mathematik", ["ma-sooner", "ma-later"]],
    ]);
  });

  it("counts P1 and P2 twice in Jahrgang 12 and 13, and every course once below", () => {
    const average = (gradeLevel: number) => {
      const [book] = booksOf({
        ...source,
        enrollments: [{ termId: winter.id, gradeLevel, courseIds: ["ma-1", "de-1"] }],
      });

      return {
        marks: book?.courses.map((each) => each.examSubject),
        average: Option.map(book?.average ?? Option.none(), (each) =>
          BigDecimal.toNumberUnsafe(each.value),
        ),
      };
    };

    // Mathematik ≈ 10.5 from 12 and 9, Deutsch 11. Kunst was dropped, so it doesn't count.
    expect(average(11)).toEqual({
      marks: [undefined, undefined, undefined],
      average: Option.some(10.75),
    });
    expect(average(12)).toEqual({ marks: [undefined, undefined, 1], average: Option.some(32 / 3) });
  });

  it("weighs a Prüfungsfach by its Fach, which may have another subject in each Jahrgang", () => {
    // P1 is MA1 of Jahrgang 12. In Jahrgang 13 Mathematik is MA23, a subject of the same kind.
    const [book] = booksOf({
      ...source,
      enrollments: [{ termId: winter.id, gradeLevel: 13, courseIds: ["ma-1", "de-1"] }],
      courses: new Map([
        ["ma-1", course("ma-1", "Mathematik", "MA23", "Mathematics")],
        ["ma1-1", course("ma1-1", "Mathematik", "MA1", "Mathematics")],
        ["de-1", course("de-1", "Deutsch", "DE", "German")],
        ["ku-1", course("ku-1", "Kunst", "KU", "Art")],
      ]),
      examSubjects: new Map([["ma1", 1]]),
    });

    // A change of the mark on MA23's page writes to MA1, which holds it.
    expect(book?.courses.map((each) => [each.id, each.examSubject, each.markedSubject])).toEqual([
      ["de-1", undefined, undefined],
      ["ku-1", undefined, undefined],
      ["ma-1", 1, "ma1"],
    ]);
    expect(
      Option.map(book?.average ?? Option.none(), (each) => BigDecimal.toNumberUnsafe(each.value)),
    ).toEqual(Option.some(32 / 3));
  });

  it("leaves the mark off a dropped course of the same subject", () => {
    const [book] = booksOf({
      ...source,
      enrollments: [{ termId: winter.id, gradeLevel: 12, courseIds: ["ma-1", "de-1"] }],
      courses: new Map([...source.courses, ["ma-2", course("ma-2", "Mathematik", "MA")]]),
      grades: [...source.grades, grade("e", "ma-2", "Written", 3, "2026-09-01")],
    });

    expect(book?.courses.map((each) => [each.id, each.examSubject])).toEqual([
      ["de-1", undefined],
      ["ku-1", undefined],
      ["ma-1", 1],
      ["ma-2", undefined],
    ]);
  });

  it("takes a term's history entry without a Kurswahl, which the student may then change", () => {
    const books = booksOf({
      ...source,
      terms: [q1, q2, winter],
      lastRead: Option.some(date("2026-11-16")),
      kept: [
        { termId: q1.id, gradeLevel: 10, courseIds: ["ku-1"] },
        { termId: q2.id, gradeLevel: 10, courseIds: [] },
        // A copy of the Kurswahl the notebook still holds: the Kurswahl wins.
        { termId: winter.id, gradeLevel: 11, courseIds: ["ku-1"] },
      ],
      grades: [...source.grades, grade("q", "ku-1", "Written", 9, "2025-10-01", q1.id)],
    });

    // The removed 2. Halbjahr holds no grade, so it is missing again rather than empty.
    expect(books.map(({ id, editable }) => [id, editable])).toEqual([
      [q1.id, true],
      [winter.id, false],
    ]);
    expect(books.map(lines)[1]).toEqual([
      "Deutsch Entered 1",
      "Kunst Estimated 1",
      "Mathematik Estimated 2",
    ]);
  });

  it("keeps a removed term with a grade, as a term whose courses all were dropped", () => {
    const [book] = booksOf({
      ...source,
      terms: [q1, winter],
      enrollments: [],
      kept: [{ termId: q1.id, gradeLevel: 10, courseIds: [] }],
      grades: [grade("q", "ku-1", "Written", 9, "2025-10-01", q1.id)],
    });

    expect(book?.courses.map(({ id, chosen, grades }) => [id, chosen, grades])).toEqual([
      ["ku-1", false, 1],
    ]);
    expect(book?.average).toEqual(Option.none());
  });

  it("keeps a term's grades when the device holds no course choice for it any more", () => {
    const books = booksOf({
      ...source,
      terms: [q1, q2, winter],
      grades: [grade("q", "ku-1", "Written", 9, "2025-10-01", q1.id)],
    });

    expect(
      books.map(({ id, gradeLevel, courses }) => [
        id,
        gradeLevel,
        courses.map(({ id: courseId, chosen, grades }) => [courseId, chosen, grades]),
      ]),
    ).toEqual([
      [q1.id, 10, [["ku-1", false, 1]]],
      [
        winter.id,
        11,
        [
          ["de-1", true, 0],
          ["ma-1", true, 0],
        ],
      ],
    ]);
  });

  describe("a Halbjahr the student hasn't answered for", () => {
    const summerGrade = grade("s", "de-1", "Written", 14, "2027-02-10", summer.id);
    const last = { termId: summer.id, gradeLevel: 11, courseIds: ["de-1", "ma-1"] };
    const unanswered = { ...source, carried: [last], grades: [...source.grades, summerGrade] };

    it("stands beside the others from its first day, and its courses can't be edited there", () => {
      const ids = (today: string) =>
        booksOf({ ...unanswered, grades: source.grades }, today).map(({ id, editable }) => [
          id,
          editable,
        ]);

      expect(ids("2027-01-31")).toEqual([[winter.id, false]]);
      expect(ids("2027-02-01")).toEqual([
        [winter.id, false],
        [summer.id, false],
      ]);
    });

    it("keeps a grade under its course when the answer drops that course", () => {
      const answered = {
        ...unanswered,
        carried: [],
        enrollments: [
          ...source.enrollments,
          { termId: summer.id, gradeLevel: 11, courseIds: ["ku-1", "ma-1"] },
        ],
      };

      const inSummer = (held: Gradebook.Source) =>
        booksOf(held, "2027-02-10")[1]?.courses.map(({ id, chosen, grades }) => [
          id,
          chosen,
          grades,
        ]);

      expect(inSummer(unanswered)).toEqual([
        ["de-1", true, 1],
        ["ma-1", true, 0],
      ]);
      expect(inSummer(answered)).toEqual([
        ["de-1", false, 1],
        ["ku-1", true, 0],
        ["ma-1", true, 0],
      ]);
    });
  });

  it("shows grades without a Stand at a school whose state core doesn't know", () => {
    const [book] = booksOf({ ...source, settings: { state: "DE-BY" } });

    expect(book === undefined ? [] : lines(book)).toEqual([
      "Deutsch None 1",
      "Kunst None 1",
      "Mathematik None 2",
    ]);
    expect(book?.average).toEqual(Option.none());
  });
});

describe("Gradebook.missing", () => {
  /** Jahrgang 13 since this school year, the import's last read in its 1. Halbjahr. */
  const thirteenth: Gradebook.Source = {
    ...source,
    terms: [summer, winter, q2, q1],
    enrollments: [{ termId: winter.id, gradeLevel: 13, courseIds: ["ma-1"] }],
    offerings: [
      { termId: q1.id, gradeLevels: [12] },
      { termId: q2.id, gradeLevels: [11, 12] },
      { termId: summer.id, gradeLevels: [13] },
    ],
    lastRead: Option.some(date("2026-11-16")),
  };

  const missing = (changes: Partial<Gradebook.Source>) => {
    const changed = { ...thirteenth, ...changes };

    return Gradebook.missing(changed, booksOf(changed)).map(({ id, gradeLevel, examSubjects }) => [
      id,
      gradeLevel,
      examSubjects,
    ]);
  };

  it("lists the ended Halbjahre without courses in which the student's Jahrgang had some", () => {
    // Last year in Jahrgang 12, which counts for the Abitur. The 2. Halbjahr hasn't ended.
    expect(missing({})).toEqual([
      [q1.id, 12, true],
      [q2.id, 12, true],
    ]);

    // A student in Jahrgang 11 had Jahrgang 10 then, which had no courses.
    expect(
      missing({ enrollments: [{ termId: winter.id, gradeLevel: 11, courseIds: ["ma-1"] }] }),
    ).toEqual([]);
  });

  it("says which of them take grades: Jahrgang 7 had Lernentwicklungsberichte", () => {
    const graded = (gradeLevel: number) => {
      const changed = {
        ...thirteenth,
        enrollments: [{ termId: winter.id, gradeLevel: gradeLevel + 1, courseIds: ["ma-1"] }],
        offerings: [{ termId: q1.id, gradeLevels: [gradeLevel] }],
      };

      return Gradebook.missing(changed, booksOf(changed)).map((each) => each.graded);
    };

    expect(graded(7)).toEqual([false]);
    expect(graded(8)).toEqual([true]);
  });

  it("leaves out a recorded Halbjahr, and lists a removed one again", () => {
    expect(
      missing({
        kept: [
          { termId: q1.id, gradeLevel: 12, courseIds: ["ku-1"] },
          { termId: q2.id, gradeLevel: 12, courseIds: [] },
        ],
      }),
    ).toEqual([[q2.id, 12, true]]);
  });

  it("lists none whose Kurswahl the notebook holds, and none before the import's first Stand", () => {
    expect(
      missing({
        enrollments: [...thirteenth.enrollments, { termId: q1.id, gradeLevel: 12, courseIds: [] }],
      }),
    ).toEqual([[q2.id, 12, true]]);
    expect(missing({ lastRead: Option.none() })).toEqual([]);
  });
});

describe("Gradebook.abitur", () => {
  const books = (gradeLevel: number) =>
    booksOf({
      ...source,
      enrollments: [{ termId: winter.id, gradeLevel, courseIds: ["ma-1", "de-1"] }],
    });

  const marks = new Map<string, GradeRules.ExamSubject>([
    ["ma", 1],
    ["de", 2],
    ["en", 3],
    ["bi", 4],
    ["ge", 5],
  ]);

  it("projects nothing before the Qualifikationsphase", () => {
    expect(Gradebook.abitur(books(11), { ...source, examSubjects: marks })).toEqual(Option.none());
  });

  it("counts the chosen courses by subject, so a dropped one's Stand stays out", () => {
    const projection = Gradebook.abitur(books(12), { ...source, examSubjects: marks });

    expect(Option.map(projection, (each) => each._tag === "Waiting" && each.subjects)).toEqual(
      Option.some([
        { examSubject: 3, subject: "en" },
        { examSubject: 4, subject: "bi" },
        { examSubject: 5, subject: "ge" },
      ]),
    );
  });

  it.each([
    ["before", "2027-01-22T15:00:00.000Z"],
    ["after", "2027-01-22T17:00:00.000Z"],
  ])("counts the Zeugnisnote, not a Zwischenstand entered %s it on the same day", (_, time) => {
    const subjects = ["ma", "de", "en", "bi", "ge", "ku"];
    const courses = new Map(subjects.map((id) => [id, course(id, id, id.toUpperCase())] as const));

    const reports = subjects.map((id) => ({
      ...grade(`report-${id}`, id, "Overall", 11, "2027-01-22"),
      endOfTerm: true,
      enteredAt: DateTime.makeUnsafe("2027-01-22T16:00:00.000Z"),
    }));

    const projection = (zwischenstand: ReadonlyArray<Gradebook.Stored>) =>
      Gradebook.abitur(
        booksOf({
          ...source,
          enrollments: [{ termId: winter.id, gradeLevel: 12, courseIds: subjects }],
          courses,
          grades: [...zwischenstand, ...reports],
        }),
        { courses, examSubjects: marks, examResults: new Map() },
      );

    const alone = projection([]);

    expect(Option.map(alone, (each) => each._tag)).toEqual(Option.some("Projected"));

    // Ids are random, so one sorts before the Zeugnisnote's and one after.
    for (const id of ["a", "z"]) {
      expect(
        projection([
          {
            ...grade(id, "ma", "Overall", 4.5, "2027-01-22"),
            enteredAt: DateTime.makeUnsafe(time),
          },
        ]),
      ).toEqual(alone);
    }
  });

  it("counts the Halbjahre a Jahrgang 13 student recorded in Block I", () => {
    const subjects = ["ma", "de", "en", "bi", "ge", "ku"];
    const ids = (year: string) => subjects.map((each) => `${each}-${year}`);

    const courses = new Map(
      ["25", "26"].flatMap((year) =>
        subjects.map((each) => {
          const id = `${each}-${year}`;

          return [id, course(id, each, each.toUpperCase())] as const;
        }),
      ),
    );

    const zeugnisnoten = (termId: string, year: string, value: number) =>
      ids(year).map((id) => ({
        ...grade(`${termId}-${id}`, id, "Overall", value, "2026-01-20", termId),
        endOfTerm: true,
      }));

    const projection = (
      kept: Gradebook.Source["kept"],
      {
        grades = [...zeugnisnoten(q1.id, "25", 15), ...zeugnisnoten(q2.id, "25", 15)],
        known = courses,
        examSubjects = marks,
      }: {
        readonly grades?: ReadonlyArray<Gradebook.Stored>;
        readonly known?: Gradebook.Source["courses"];
        readonly examSubjects?: Gradebook.Source["examSubjects"];
      } = {},
    ) =>
      Gradebook.abitur(
        booksOf({
          ...source,
          terms: [q1, q2, winter],
          enrollments: [{ termId: winter.id, gradeLevel: 13, courseIds: ids("26") }],
          kept,
          courses: known,
          grades: [...grades, ...zeugnisnoten(winter.id, "26", 6)],
        }),
        { courses: known, examSubjects, examResults: new Map() },
      );

    const projected = (kept: Gradebook.Source["kept"]) =>
      Option.map(projection(kept), (each) =>
        each._tag === "Projected" ? [each.halbjahre, each.blockI.points] : each._tag,
      );

    // Each Prüfungsfach has 15, 15 and 6, which a fourth Halbjahr fills with their mean, 12.
    expect(
      projected([
        { termId: q1.id, gradeLevel: 12, courseIds: ids("25") },
        { termId: q2.id, gradeLevel: 12, courseIds: ids("25") },
      ]),
    ).toEqual(Option.some([3, 480]));
    expect(projected([])).toEqual(Option.some([1, 240]));

    // A Halbjahr whose courses were removed but that keeps a grade is still to come, as if missing:
    // Biologie, taken only since Jahrgang 13, can still get a third of its four results in it.
    const kinds = new Map<string, Subject.Kind>([
      ["ma", "Mathematics"],
      ["de", "German"],
      ["en", "English"],
      ["bi", "Biology"],
      ["ge", "History"],
      ["ku", "Art"],
    ]);

    const known = new Map(
      ["25", "26"].flatMap((year) =>
        subjects.map((each) => {
          const id = `${each}-${year}`;

          return [id, course(id, each, each.toUpperCase(), kinds.get(each))] as const;
        }),
      ),
    );

    const examSubjects = new Map<string, GradeRules.ExamSubject>([
      ["ma", 1],
      ["de", 2],
      ["en", 3],
      ["ge", 4],
      ["ku", 5],
    ]);

    const second = {
      termId: q2.id,
      gradeLevel: 12,
      courseIds: ids("25").filter((id) => id !== "bi-25"),
    };

    const grades = zeugnisnoten(q2.id, "25", 15);

    const science = (kept: Gradebook.Source["kept"], extra: ReadonlyArray<Gradebook.Stored>) =>
      Option.map(projection(kept, { grades: [...grades, ...extra], known, examSubjects }), (each) =>
        each._tag === "Projected"
          ? each.unmet.filter(({ requirement }) => requirement === "Science")
          : [],
      );

    expect(science([second], [])).toEqual(Option.some([{ requirement: "Science", missing: 1 }]));
    expect(
      science(
        [{ termId: q1.id, gradeLevel: 12, courseIds: [] }, second],
        [grade("kept", "ma-25", "Written", 9, "2025-10-01", q1.id)],
      ),
    ).toEqual(Option.some([{ requirement: "Science", missing: 1 }]));
  });

  it("leads to the same Abitur before and after the student confirms the last courses", () => {
    const subjects = ["ma", "de", "en", "bi", "ge", "ku"];
    const last = { termId: summer.id, gradeLevel: 12, courseIds: subjects };

    const held: Gradebook.Source = {
      ...source,
      courses: new Map(subjects.map((id) => [id, course(id, id, id.toUpperCase())] as const)),
      enrollments: [{ ...last, termId: winter.id }],
      grades: [
        ...subjects.map((id) => grade(`w-${id}`, id, "Overall", 9, "2027-01-20")),
        grade("s-ma", "ma", "Overall", 15, "2027-02-10", summer.id),
      ],
    };

    const projection = (changes: Partial<Gradebook.Source>) =>
      Gradebook.abitur(booksOf({ ...held, ...changes }, "2027-02-10"), {
        ...held,
        examSubjects: marks,
      });

    const before = projection({ carried: [last] });

    expect(Option.map(before, (each) => each._tag === "Projected" && each.halbjahre)).toEqual(
      Option.some(2),
    );
    expect(projection({ enrollments: [...held.enrollments, last] })).toEqual(before);
    // The year's Kurswahlen are deleted, and the copy of the winter's is what is left.
    expect(projection({ enrollments: [], kept: held.enrollments, carried: [last] })).toEqual(
      before,
    );
  });

  it("waits for a Prüfungsfach whose course the new Halbjahr doesn't have, until the student chose", () => {
    const kinds = new Map<string, Subject.Kind>([
      ["ma", "Mathematics"],
      ["de", "German"],
      ["en", "English"],
      ["bi", "Biology"],
      ["ge", "History"],
      ["ku", "Art"],
      ["pw", "Politics"],
      ["re", "Religion"],
      ["ch", "Chemistry"],
      ["sf", "Seminar"],
    ]);

    const subjects = [...kinds.keys()];

    const summerWith = (...ids: ReadonlyArray<string>) => ({
      termId: summer.id,
      gradeLevel: 12,
      courseIds: [...subjects.slice(1), ...ids],
    });

    const held: Gradebook.Source = {
      ...source,
      courses: new Map([
        ...[...kinds].map(([id, kind]) => [id, course(id, id, id.toUpperCase(), kind)] as const),
        // Mathematik splits into two groups in February.
        ["ma-a", course("ma-a", "ma", "MA", "Mathematics")] as const,
      ]),
      enrollments: [{ termId: winter.id, gradeLevel: 12, courseIds: subjects }],
      grades: subjects.map((id) => grade(`w-${id}`, id, "Overall", 9, "2027-01-20")),
    };

    const projection = (changes: Partial<Gradebook.Source>, today = "2027-02-10") =>
      Option.map(
        Gradebook.abitur(booksOf({ ...held, ...changes }, today), { ...held, examSubjects: marks }),
        (each) => each._tag === "Projected" && { grade: each.grade, gaps: each.gaps },
      );

    const before = projection({ carried: [summerWith()] }, "2027-01-31");

    expect(before).toEqual(Option.some({ grade: Option.some(expect.anything()), gaps: [] }));
    expect(projection({ carried: [summerWith()] })).toEqual(before);
    expect(projection({ enrollments: [...held.enrollments, summerWith("ma-a")] })).toEqual(before);

    // Whoever answers without Mathematik has dropped it.
    expect(projection({ enrollments: [...held.enrollments, summerWith()] })).toEqual(
      Option.some({
        grade: Option.none(),
        gaps: [{ examSubject: 1, subject: "ma", halbjahre: ["2. Halbjahr 2026/27"] }],
      }),
    );
  });

  it("gives the projection each subject's kind under the subject it counts by", () => {
    const courses = new Map([
      ["ma-1", course("ma-1", "Mathematik", "MA", "Mathematics")],
      ["de-1", course("de-1", "Deutsch", "DE", "German")],
      ["en-1", course("en-1", "Englisch", "EN", "English")],
      ["bi-1", course("bi-1", "Biologie", "BI", "Biology")],
      ["ge-1", course("ge-1", "Geschichte", "GE", "History")],
      ["ku-1", course("ku-1", "Kunst", "KU")],
    ]);

    const twelfth = booksOf({
      ...source,
      courses,
      enrollments: [{ termId: winter.id, gradeLevel: 12, courseIds: [...courses.keys()] }],
      grades: [...courses.keys()].map((id) => grade(id, id, "Overall", 10, "2026-11-06")),
    });

    expect(
      Option.map(
        Gradebook.abitur(twelfth, { ...source, courses, examSubjects: marks }),
        (each) => each._tag === "Projected" && each.unchecked,
      ),
    ).toEqual(Option.some(["ku"]));
  });

  it("takes exam results in Jahrgang 13 only, once its Halbjahr has begun", () => {
    expect(Gradebook.examsWritten(books(12), date("2026-11-16"))).toBe(false);
    expect(Gradebook.examsWritten(books(13), date("2026-07-31"))).toBe(false);
    expect(Gradebook.examsWritten(books(13), date("2026-08-01"))).toBe(true);
  });
});

describe("Gradebook.days", () => {
  it.each([
    {
      rule: "the term so far",
      today: "2026-11-16",
      range: "2026-08-01 2026-11-16",
      first: "2026-11-16",
    },
    {
      rule: "a past term whole",
      today: "2027-03-01",
      range: "2026-08-01 2027-01-31",
      first: "2027-01-31",
    },
    {
      rule: "a term yet to come",
      today: "2026-07-01",
      range: "2026-08-01 2026-08-01",
      first: "2026-08-01",
    },
  ])("$rule", ({ today, range, first }) => {
    const { range: days } = Gradebook.days(winter.row, date(today));

    expect(`${CivilTime.format(days.start)} ${CivilTime.format(days.end)}`).toBe(range);
    expect(CivilTime.format(Gradebook.firstDay(winter.row, date(today)))).toBe(first);
  });
});
