/**
 * The Abitur grades lead to under Niedersachsen's AVO-GOBAK (§ 15, Anlagen 2 and 3) until the 2030
 * reform: P1 to P5's twenty results, P1 and P2 twice, and the best 12 to 16 others that meet
 * Anlage 3. A Halbjahr to come counts with the results' mean so far, and Block II estimates each
 * exam the same way until the student enters its result.
 */
import * as Arr from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Data from "effect/Data";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import { Subject } from "../school/Subject.ts";
import { GradeRules } from "./GradeRules.ts";

export * as Abitur from "./Abitur.ts";

/** A course's Stand at the end of, or so far in, one Halbjahr of the Qualifikationsphase. */
export interface Result {
  readonly value: BigDecimal.BigDecimal;
  /** Not yet the Halbjahr's Zeugnisnote: an ≈ estimate or a Zwischenstand. */
  readonly estimated: boolean;
}

/**
 * One Halbjahr's results by subject. A course without a subject stands under its own id, so it
 * can't be a Prüfungsfach.
 */
export type Halbjahr = ReadonlyMap<string, Result>;

export interface Input {
  /** The Halbjahre of the Qualifikationsphase the student chose courses for, oldest first. */
  readonly halbjahre: ReadonlyArray<{
    /** As the student knows it: "1. Halbjahr 2025/26". */
    readonly name: string;
    /** The id of the school year it is in, by which a repeated Jahrgang's attempts are told apart. */
    readonly schoolYear: string;
    readonly gradeLevel: number;
    readonly results: Halbjahr;
    /** Every subject chosen, with a Stand or still without one. */
    readonly chosen: ReadonlyArray<string>;
  }>;
  /** The Prüfungsfach of each marked subject (`ExamSubjects.bySubject`). */
  readonly examSubjects: ReadonlyMap<string, GradeRules.ExamSubject>;
  /** The exam results the student entered, by subject (`ExamSubjects.results`). */
  readonly results: ReadonlyMap<string, number>;
  /**
   * Each subject's kind (`Subject.kindOf`). Subjects of one kind count as one Fach, and a subject
   * without one meets no obligation.
   */
  readonly kinds: ReadonlyMap<string, Subject.Kind>;
}

/**
 * One of the five exams: the result entered, or until then the subject's mean so far, which is
 * none while the subject has no Stand.
 */
export interface Exam {
  readonly examSubject: GradeRules.ExamSubject;
  readonly subject: string;
  readonly points: Option.Option<BigDecimal.BigDecimal>;
  readonly estimated: boolean;
}

/** A rule of § 15 Abs. 2 and 3 the projected results break, so the Abitur would fail. */
export type Shortfall =
  /** A result of 0 points. */
  | "ZeroPoints"
  /** More results under 5 points than {@link belowFiveAllowed}. */
  | "BelowFive"
  /** Fewer than 9 of P1 to P3's twelve results at 5 points or more. */
  | "FirstThreeBelowFive"
  /** Block I under 200. */
  | "BlockI"
  /** Fewer than three exams at 5 points or more. */
  | "ExamsBelowFive"
  /** Block II under 100. */
  | "BlockII"
  /** Anlage 3 asks more than 36 results of these Prüfungsfächer. */
  | "MoreThan36";

/** The Schwerpunkt that P1 and P2, its Schwerpunktfächer, make (VO-GO § 10 Abs. 2, § 11 Abs. 3). */
export type Schwerpunkt = "Languages" | "Arts" | "SocialSciences" | "Sciences" | "Sport";

/** A row of Anlage 3: results the selection must hold besides P1 to P5's. */
export type Requirement =
  | "German"
  | "Language"
  | "SecondLanguage"
  | "Arts"
  | "SecondArts"
  | "Politics"
  | "History"
  | "Religion"
  | "Mathematics"
  | "Science"
  | "SecondScience"
  | "Seminar"
  | "Further";

/** What the selection takes for granted because Studienbuch can't know it, which makes it ≈. */
export type Assumption =
  /** The Facharbeit's Halbjahr is among the Seminarfach's counted ones (Anlage 3 footnote 7). */
  | "Facharbeit"
  /** Sport's counted Halbjahre span two Sportarten, one an Individualsportart (§ 15 Abs. 8). */
  | "Sportarten"
  /** No foreign language of which fewer than two count had to be begun in Jahrgang 11 (footnote 2). */
  | "NewLanguage";

/** A Prüfungsfach, by the names of the Halbjahre whose courses leave it out. */
export interface Gap {
  readonly examSubject: GradeRules.ExamSubject;
  readonly subject: string;
  readonly halbjahre: ReadonlyArray<string>;
}

export type Projection = Data.TaggedEnum<{
  /** P1 to P5 aren't all marked, so nothing can be counted yet. */
  Unmarked: {
    readonly missing: ReadonlyArray<GradeRules.ExamSubject>;
    /** The marked Prüfungsfächer's exams, whose results stay in reach while one mark changes. */
    readonly exams: ReadonlyArray<Exam>;
  };
  /**
   * Marked, but these Prüfungsfächer, or chosen subjects Anlage 3 needs (`required`), have no
   * result yet, and with `others` no other course has one either.
   */
  Waiting: {
    readonly subjects: ReadonlyArray<{
      readonly examSubject: GradeRules.ExamSubject;
      readonly subject: string;
    }>;
    readonly required: ReadonlyArray<string>;
    readonly others: boolean;
    /** P1 to P5's exams, in that order, whose results can be entered already. */
    readonly exams: ReadonlyArray<Exam>;
    /** As `Projected`'s: these fail the Abitur whatever Stand comes. */
    readonly gaps: ReadonlyArray<Gap>;
  };
  Projected: {
    /** 40 × P ÷ S over the counted results, rounded; estimated while one is an ≈ Stand or to come. */
    readonly blockI: { readonly points: number; readonly estimated: boolean };
    /** 4 × the five exams, rounded; estimated while one exam is. */
    readonly blockII: { readonly points: number; readonly estimated: boolean };
    /** P1 to P5's exams, in that order. */
    readonly exams: ReadonlyArray<Exam>;
    readonly total: number;
    /** The Durchschnittsnote in tenths, 23 for 2,3. None when the Abitur would fail. */
    readonly grade: Option.Option<number>;
    readonly shortfalls: ReadonlyArray<Shortfall>;
    /**
     * Anlage 3's rows the subjects can't meet, by the Halbjahre missing, so the Abitur would fail.
     * Empty while `unchecked` isn't.
     */
    readonly unmet: ReadonlyArray<{ readonly requirement: Requirement; readonly missing: number }>;
    /**
     * Prüfungsfächer whose four results can't all exist, by the names of the Halbjahre whose
     * courses leave them out, so the Abitur would fail.
     */
    readonly gaps: ReadonlyArray<Gap>;
    /** The results Block I counts: 32, or up to 36 where more raise it (§ 15 Abs. 3 Satz 3). */
    readonly counted: number;
    /** The Halbjahre with a result, of the four that count. */
    readonly halbjahre: number;
    /** The Schwerpunkt whose rows were checked; none when P1 and P2 make none. */
    readonly schwerpunkt: Option.Option<Schwerpunkt>;
    /** The subjects with a result and no kind, which leave Anlage 3 checked only in part. */
    readonly unchecked: ReadonlyArray<string>;
    readonly assumptions: ReadonlyArray<Assumption>;
  };
}>;

export const Projection = Data.taggedEnum<Projection>();

const qualifying = 4;

/** The fewest and most results besides P1 to P5's (§ 15 Abs. 3 Satz 1 and 3). */
const others = { fewest: 12, most: 16 } as const;

/** Every count of results a mean divides by, 1 to 12, divides it, so sums stay exact. */
const common = 27_720;

const decimal = (value: number) => BigDecimal.fromNumberUnsafe(value);

const five = decimal(5);

const mean = (values: Arr.NonEmptyReadonlyArray<BigDecimal.BigDecimal>) =>
  BigDecimal.divideUnsafe(BigDecimal.sumAll(values), decimal(values.length));

/** "Nach dem üblichen mathematischen Verfahren" (Anlage 2). */
const round = (value: BigDecimal.BigDecimal) =>
  BigDecimal.toNumberUnsafe(BigDecimal.round(value, { scale: 0, mode: "half-from-zero" }));

/** `count` results: `results` first, and their mean for each one still to come. */
const filled = (results: Arr.NonEmptyReadonlyArray<Result>, count: number) => {
  const values = Arr.map(results, (each) => each.value);

  return {
    values: [...values, ...Array.from({ length: count - values.length }, () => mean(values))],
    mean: mean(values),
    estimated: values.length < count || results.some((each) => each.estimated),
  };
};

/** A group's results, and their mean for each of its `count` places still to come, times `common`. */
const total = (results: Arr.NonEmptyReadonlyArray<Result>, count: number) =>
  BigDecimal.multiply(
    BigDecimal.sumAll(results.map((each) => each.value)),
    decimal(count * (common / results.length)),
  );

const byValue = Order.flip(Order.mapInput(BigDecimal.Order, (result: Result) => result.value));

const atLeastFive = (value: BigDecimal.BigDecimal) =>
  BigDecimal.isGreaterThanOrEqualTo(value, five);

/** Anlage 2's table: 300 points give 4,0 and every 18 more a tenth less, down to 1,0 at 823. */
export const grade = (total: number): Option.Option<number> =>
  total < 300 ? Option.none() : Option.some(Math.max(10, Math.floor((1020 - total) / 18)));

/**
 * The results under 5 points Block I may hold with `count` results: of 32 at least 26 need 5 or
 * more, of 33 27, of 34 or 35 28, and of 36 29 (§ 15 Abs. 3 Satz 6).
 */
export const belowFiveAllowed = (count: number) => (count >= 35 ? 7 : 6);

/** The groups of subjects Anlage 3 and VO-GO § 10 Abs. 2 name. */
type Category =
  | "German"
  | "ForeignLanguage"
  | "Arts"
  | "Politics"
  | "History"
  | "Religion"
  | "Social"
  | "Mathematics"
  | "Science"
  | "ComputerScience"
  | "Seminar"
  | "Sport";

const categories: Readonly<Record<Subject.Kind, Category>> = {
  German: "German",
  English: "ForeignLanguage",
  French: "ForeignLanguage",
  Latin: "ForeignLanguage",
  Spanish: "ForeignLanguage",
  Art: "Arts",
  Music: "Arts",
  Drama: "Arts",
  Politics: "Politics",
  History: "History",
  Geography: "Social",
  Religion: "Religion",
  Ethics: "Religion",
  Philosophy: "Religion",
  Mathematics: "Mathematics",
  Biology: "Science",
  Chemistry: "Science",
  Physics: "Science",
  ComputerScience: "ComputerScience",
  Seminar: "Seminar",
  Sport: "Sport",
};

type Kinds = ReadonlyArray<Subject.Kind>;

const ofCategory = (...wanted: ReadonlyArray<Category>): Kinds =>
  Subject.Kind.literals.filter((kind) => wanted.includes(categories[kind]));

/** VO-GO § 10 Abs. 2: P1 and P2 make a Schwerpunkt when one is of `one` and the other of `other`. */
const schwerpunkte: ReadonlyArray<{
  readonly schwerpunkt: Schwerpunkt;
  readonly one: Kinds;
  readonly other: Kinds;
}> = [
  // Nr. 1: two languages, or one and Deutsch.
  {
    schwerpunkt: "Languages",
    one: ofCategory("ForeignLanguage"),
    other: ofCategory("ForeignLanguage", "German"),
  },
  // Nr. 2: Kunst or Musik, with Deutsch or Mathematik.
  { schwerpunkt: "Arts", one: ["Art", "Music"], other: ["German", "Mathematics"] },
  // Nr. 3, and § 11 Abs. 3 for P1 and P2: Geschichte, with Deutsch, a language, Mathematik or a
  // science. The second Schwerpunktfach is P3.
  {
    schwerpunkt: "SocialSciences",
    one: ["History"],
    other: ofCategory("German", "ForeignLanguage", "Mathematics", "Science"),
  },
  // Nr. 4: two of the sciences, Mathematik and Informatik, one of them a science or Informatik.
  {
    schwerpunkt: "Sciences",
    one: ofCategory("Science", "ComputerScience"),
    other: ofCategory("Science", "Mathematics", "ComputerScience"),
  },
  // Nr. 5: Sport and a science.
  { schwerpunkt: "Sport", one: ["Sport"], other: ofCategory("Science") },
];

const schwerpunktOf = (
  first: Subject.Kind | undefined,
  second: Subject.Kind | undefined,
): Option.Option<Schwerpunkt> =>
  Option.map(
    Arr.findFirst(
      schwerpunkte,
      ({ one, other }) =>
        first !== undefined &&
        second !== undefined &&
        ((one.includes(first) && other.includes(second)) ||
          (one.includes(second) && other.includes(first))),
    ),
    (each) => each.schwerpunkt,
  );

/** A row of Anlage 3: `count` results of one subject of `of`, only in some Schwerpunkte. */
interface Obligation {
  readonly requirement: Requirement;
  readonly of: ReadonlyArray<Category>;
  readonly count: number;
  readonly only?: ReadonlyArray<Schwerpunkt>;
}

/**
 * Anlage 3 (zu § 15 Abs. 3 Satz 2) for the gymnasiale Oberstufe. Footnote 1 asks for one subject's
 * results in the rows of 4, footnote 4 in Kunst, Musik or DS; the rest name one subject, or are
 * read the same way here: Religion, Werte und Normen or Philosophie, and footnote 8's row.
 */
const anlage3: ReadonlyArray<Obligation> = [
  { requirement: "German", of: ["German"], count: 4 },
  // Footnote 2's newly begun language Studienbuch can't know, so it is an `Assumption`.
  { requirement: "Language", of: ["ForeignLanguage"], count: 4 },
  // Footnote 3.
  { requirement: "SecondLanguage", of: ["ForeignLanguage"], count: 4, only: ["Languages"] },
  { requirement: "Arts", of: ["Arts"], count: 2 },
  // Footnote 4 Satz 2: two more, of the Kunst, Musik or DS that isn't the Schwerpunktfach.
  { requirement: "SecondArts", of: ["Arts"], count: 2, only: ["Arts"] },
  // Footnote 9 drops it where Erdkunde or Wirtschaftslehre is the second Schwerpunktfach.
  { requirement: "Politics", of: ["Politics"], count: 2 },
  { requirement: "History", of: ["History"], count: 2 },
  // Footnote 5 depends on whether the student's Religion is taught, which the card names.
  { requirement: "Religion", of: ["Religion"], count: 2 },
  { requirement: "Mathematics", of: ["Mathematics"], count: 4 },
  { requirement: "Science", of: ["Science"], count: 4 },
  // Footnote 6.
  {
    requirement: "SecondScience",
    of: ["Science", "ComputerScience"],
    count: 4,
    only: ["Sciences"],
  },
  // Footnote 7: the Halbjahr of the Facharbeit and one more.
  { requirement: "Seminar", of: ["Seminar"], count: 2 },
  // Footnote 8.
  {
    requirement: "Further",
    of: ["ForeignLanguage", "Science", "ComputerScience"],
    count: 2,
    only: ["SocialSciences", "Sport"],
  },
];

const applies = (
  obligation: Obligation,
  schwerpunkt: Option.Option<Schwerpunkt>,
  third: Subject.Kind | undefined,
) =>
  (obligation.only === undefined ||
    Option.exists(schwerpunkt, (each) => obligation.only?.includes(each) === true)) &&
  !(
    obligation.requirement === "Politics" &&
    Option.exists(schwerpunkt, (each) => each === "SocialSciences") &&
    third !== undefined &&
    categories[third] === "Social"
  );

/**
 * Every way to give each obligation a subject of its own, or none where no subject of its kinds
 * is left. "Weitere" in Anlage 3 means another subject, so no subject meets two rows.
 */
const assignments = (
  obligations: ReadonlyArray<Obligation>,
  candidates: ReadonlyArray<{ readonly key: string; readonly category: Category }>,
  used: ReadonlySet<string> = new Set(),
): Arr.NonEmptyReadonlyArray<ReadonlyArray<string | undefined>> => {
  const [first, ...rest] = obligations;

  if (first === undefined) return [[]];

  const open = candidates.filter(
    ({ key, category }) => !used.has(key) && first.of.includes(category),
  );

  return Arr.isReadonlyArrayNonEmpty(open)
    ? Arr.flatMap(open, ({ key }) =>
        Arr.map(assignments(rest, candidates, new Set([...used, key])), (tail) => [key, ...tail]),
      )
    : Arr.map(assignments(rest, candidates, used), (tail) => [undefined, ...tail]);
};

/** A Fach outside P1 to P5: all its results, best first, and those that may count. */
interface Pool {
  readonly key: string;
  readonly category: Category | undefined;
  readonly all: ReadonlyArray<Result>;
  /** A result of 0 points may not count (§ 15 Abs. 2 Satz 2). */
  readonly usable: ReadonlyArray<Result>;
}

export const project = (input: Input): Projection => {
  // § 15 Abs. 2: no result of a repeated year's first attempt counts, so a Jahrgang keeps the
  // Halbjahre of the last school year the student was in it.
  const attempts = new Map(
    input.halbjahre.map(({ gradeLevel, schoolYear }) => [gradeLevel, schoolYear]),
  );

  const kept = input.halbjahre.filter(
    ({ gradeLevel, schoolYear }) => attempts.get(gradeLevel) === schoolYear,
  );

  // Subjects of one kind are one Fach, as a school's courses of one subject under two codes are.
  const keyOf = (subject: string): string => input.kinds.get(subject) ?? subject;

  const kindOfKey = new Map<string, Subject.Kind>(
    [...input.kinds.values()].map((kind) => [kind, kind]),
  );

  const categoryOf = (key: string) =>
    Option.map(Option.fromUndefinedOr(kindOfKey.get(key)), (kind) => categories[kind]);

  // Two Stände of one Fach in a Halbjahr, such as Sport's practice and theory, count 1:1, and
  // the Halbjahr's result is their mean, rounded (EB-VO-GO Nr. 7.7) once both are final. One
  // chosen without a Stand yet leaves the result an estimate.
  const halbjahre = kept.map(({ name, results, chosen }) => ({
    name,
    results: new Map(
      Object.entries(Arr.groupBy([...results], ([subject]) => keyOf(subject))).map(
        ([key, [[, first], ...rest]]): readonly [string, Result] => {
          const all: Arr.NonEmptyReadonlyArray<Result> = [first, ...rest.map(([, each]) => each)];

          const estimated =
            all.some((each) => each.estimated) ||
            chosen.some((subject) => keyOf(subject) === key && !results.has(subject));

          const value = mean(Arr.map(all, (each) => each.value));

          return [
            key,
            rest.length === 0
              ? { value: first.value, estimated }
              : { value: estimated ? value : decimal(round(value)), estimated },
          ];
        },
      ),
    ),
    chosen: new Set(chosen.map(keyOf)),
  }));

  // Halbjahre the student hasn't chosen courses for yet, in which any Fach may still get a result.
  const toCome = Math.max(0, qualifying - halbjahre.length);

  const subjectOf = new Map([...input.examSubjects].map(([subject, mark]) => [mark, subject]));
  const missing = GradeRules.ExamSubject.literals.filter((mark) => !subjectOf.has(mark));

  const marked = GradeRules.ExamSubject.literals.flatMap((examSubject) => {
    const subject = subjectOf.get(examSubject);

    if (subject === undefined) return [];

    const key = keyOf(subject);
    const entered = input.results.get(subject);

    const results = halbjahre.flatMap(({ results: halbjahr }) =>
      Option.toArray(Option.fromNullishOr(halbjahr.get(key))),
    );

    const exam: Exam =
      entered === undefined
        ? {
            examSubject,
            subject,
            points: Arr.isReadonlyArrayNonEmpty(results)
              ? Option.some(mean(Arr.map(results, (each) => each.value)))
              : Option.none(),
            estimated: true,
          }
        : { examSubject, subject, points: Option.some(decimal(entered)), estimated: false };

    // A Prüfungsfach runs through all four Halbjahre, so one without it gets no result there.
    // One without a kind may be another course without one under a second code.
    const gap = halbjahre.flatMap(({ name, results: halbjahr, chosen }) =>
      halbjahr.has(key) ||
      chosen.has(key) ||
      (!kindOfKey.has(key) && [...chosen].some((each) => !kindOfKey.has(each)))
        ? []
        : [name],
    );

    return [{ examSubject, subject, key, results, entered, exam, gap }];
  });

  const exams = marked.map(({ exam }) => exam);

  const gaps = marked.flatMap(({ examSubject, subject, gap }) =>
    gap.length > 0 ? [{ examSubject, subject, halbjahre: gap }] : [],
  );

  if (missing.length > 0) return Projection.Unmarked({ missing, exams });

  const examKeys = new Set(marked.map(({ key }) => key));

  // § 15 Abs. 8: Sport counts all four Halbjahre as a Prüfungsfach, and at most three otherwise.
  const sport = marked.some(({ key }) => Option.exists(categoryOf(key), (each) => each === "Sport"))
    ? 0
    : 3;

  const keys = Arr.dedupe(halbjahre.flatMap(({ results }) => [...results.keys()]));

  const pools: ReadonlyArray<Pool> = keys.flatMap((key) => {
    if (examKeys.has(key)) return [];

    const all = Arr.sort(
      halbjahre.flatMap(({ results }) => Option.toArray(Option.fromNullishOr(results.get(key)))),
      byValue,
    );

    return [
      {
        key,
        category: Option.getOrUndefined(categoryOf(key)),
        all,
        usable: all.filter((each) => !BigDecimal.isZero(each.value)),
      },
    ];
  });

  const countable = pools.filter(
    ({ category, usable }) => usable.length > 0 && (category !== "Sport" || sport > 0),
  );

  const counted = marked.flatMap(({ examSubject, key, results, entered }) =>
    Arr.isReadonlyArrayNonEmpty(results)
      ? [{ examSubject, key, results, entered, ...filled(results, qualifying) }]
      : [],
  );

  if (counted.length < marked.length || countable.length === 0) {
    return Projection.Waiting({
      subjects: marked.flatMap(({ examSubject, subject, results }) =>
        results.length === 0 ? [{ examSubject, subject }] : [],
      ),
      required: [],
      others: countable.length === 0,
      exams,
      gaps,
    });
  }

  const unchecked = Arr.dedupe(kept.flatMap(({ results }) => [...results.keys()])).filter(
    (subject) => !input.kinds.has(subject),
  );

  // A chosen subject without a Stand yet can meet a row once it has one.
  const pending = Arr.dedupe(halbjahre.flatMap(({ chosen }) => [...chosen])).filter(
    (key) => !examKeys.has(key) && !keys.includes(key),
  );

  const kindOfMark = (mark: GradeRules.ExamSubject) =>
    kindOfKey.get(keyOf(subjectOf.get(mark) ?? ""));

  const schwerpunkt = schwerpunktOf(kindOfMark(1), kindOfMark(2));

  const obligations = anlage3.filter((obligation) =>
    applies(obligation, schwerpunkt, kindOfMark(3)),
  );

  const candidates = [...examKeys, ...countable.map(({ key }) => key), ...pending].flatMap((key) =>
    Option.toArray(Option.map(categoryOf(key), (category) => ({ key, category }))),
  );

  // With 32 results, of them 8 counted twice, S is 40. Each further result adds one.
  const examPart = BigDecimal.sumAll(
    counted.map(({ examSubject, results }) =>
      BigDecimal.multiply(
        total(results, qualifying),
        decimal(GradeRules.weight("BlockI", examSubject)),
      ),
    ),
  );

  const firstThree = counted
    .filter(({ examSubject }) => examSubject <= 3)
    .flatMap(({ values }) => values);

  const selections = Arr.flatMap(assignments(obligations, candidates), (assignment) => {
    const rows = obligations.map((obligation, index) => {
      const key = assignment[index];
      const pool = countable.find((each) => each.key === key);
      const taken = pool?.usable.slice(0, obligation.count) ?? [];

      // Only a Halbjahr to come, or one the Fach is chosen in without a Stand yet, brings
      // another result: not a past one without it, nor one whose result is a 0.
      const places = Math.min(
        obligation.count,
        taken.length +
          (key === undefined
            ? 0
            : toCome +
              halbjahre.filter(({ results, chosen }) => chosen.has(key) && !results.has(key))
                .length),
      );

      return { obligation, key, pool, taken, places };
    });

    const forced = rows.flatMap(({ pool, taken, places }) =>
      pool !== undefined && Arr.isReadonlyArrayNonEmpty(taken) ? [{ pool, taken, places }] : [],
    );

    const rest = countable.flatMap((pool) =>
      pool.usable
        .slice(forced.find((each) => each.pool === pool)?.taken.length ?? 0)
        .map((result) => ({ pool, result })),
    );

    const byResult = Order.mapInput(byValue, (each: (typeof rest)[number]) => each.result);

    const free = Arr.sort(
      [
        ...rest.filter(({ pool }) => pool.category !== "Sport"),
        ...Arr.sort(
          rest.filter(({ pool }) => pool.category === "Sport"),
          byResult,
        ).slice(0, sport),
      ],
      byResult,
    );

    const slots = forced.reduce((sum, { places }) => sum + places, 0);
    const fewest = Math.max(others.fewest, slots);
    const most = Math.max(fewest, Math.min(others.most, slots + free.length));

    // A Prüfungsfach meets its row with its own four results.
    const unmet = rows.flatMap(({ obligation, key, places }) =>
      (key === undefined || !examKeys.has(key)) && places < obligation.count
        ? [{ requirement: obligation.requirement, missing: obligation.count - places }]
        : [],
    );

    // A chosen course that can still bring its row's results waits for its first Stand.
    const waiting = rows.flatMap(({ obligation, key, places }) =>
      key !== undefined && pending.includes(key) && places === obligation.count ? [key] : [],
    );

    return Arr.makeBy(most - fewest + 1, (index) => {
      const count = fewest + index;
      const picked = free.slice(0, count - slots);
      const gap = count - slots - picked.length;

      const actual = [
        ...forced.flatMap(({ taken }) => taken),
        ...picked.map((each) => each.result),
      ];

      const groups = forced.map(({ taken, places }) => filled(taken, places));

      // The twelfth other result, while fewer than twelve exist, counts with the others' mean.
      const fill = Arr.isReadonlyArrayNonEmpty(actual)
        ? filled(actual, actual.length + gap).values.slice(actual.length)
        : [];

      const values = [
        ...counted.flatMap((each) => each.values),
        ...groups.flatMap((each) => each.values),
        ...picked.map((each) => each.result.value),
        ...fill,
      ];

      const results = 5 * qualifying + count;

      // Divided once, so an exact half still rounds up.
      const blockI = BigDecimal.sumAll([
        examPart,
        ...forced.map(({ taken, places }) => total(taken, places)),
        ...picked.map((each) => BigDecimal.multiply(each.result.value, decimal(common))),
        ...(gap > 0 && Arr.isReadonlyArrayNonEmpty(actual) ? [total(actual, gap)] : []),
      ]).pipe(
        BigDecimal.multiply(decimal(40)),
        // P1 and P2's results count twice, so S has 8 more than the results.
        BigDecimal.divideUnsafe(decimal(common * (results + 2 * qualifying))),
        round,
      );

      const selected = (pool: Pool) =>
        (forced.find((each) => each.pool === pool)?.taken.length ?? 0) +
        picked.filter((each) => each.pool === pool).length;

      const assumptions: ReadonlyArray<Assumption> = [
        // The Facharbeit's Halbjahr must count, and its result may be one left out, even a 0.
        ...(countable.some((pool) => {
          const last = pool.all[selected(pool) - 1];
          const lowest = pool.all.at(-1);

          return (
            pool.category === "Seminar" &&
            last !== undefined &&
            lowest !== undefined &&
            BigDecimal.isGreaterThan(last.value, lowest.value)
          );
        })
          ? ["Facharbeit" as const]
          : []),
        ...(picked.filter(({ pool }) => pool.category === "Sport").length > 1
          ? ["Sportarten" as const]
          : []),
        ...(countable.some(
          (pool) =>
            pool.category === "ForeignLanguage" &&
            !forced.some((each) => each.pool === pool) &&
            selected(pool) < 2,
        )
          ? ["NewLanguage" as const]
          : []),
      ];

      const shortfalls: ReadonlyArray<Shortfall> = [
        ...(values.some(BigDecimal.isZero) ? ["ZeroPoints" as const] : []),
        ...(values.filter((value) => !atLeastFive(value)).length > belowFiveAllowed(results)
          ? ["BelowFive" as const]
          : []),
        ...(firstThree.filter(atLeastFive).length < 9 ? ["FirstThreeBelowFive" as const] : []),
        ...(blockI < 200 ? ["BlockI" as const] : []),
        ...(slots > others.most ? ["MoreThan36" as const] : []),
      ];

      return {
        unmet,
        waiting,
        blockI,
        estimated:
          counted.some((each) => each.estimated) ||
          groups.some((each) => each.estimated) ||
          picked.some((each) => each.result.estimated) ||
          gap > 0 ||
          assumptions.length > 0,
        shortfalls,
        results,
        assumptions,
      };
    });
  });

  type Selection = (typeof selections)[number];

  // The student picks the selection: one that meets Anlage 3, then one that passes § 15 Abs. 3,
  // where a course still without a Stand may yet, then the most points, and the fewest results.
  const best = Arr.min(
    selections,
    Order.combineAll([
      Order.mapInput(Order.Number, (each: Selection) => each.unmet.length),
      Order.mapInput(Order.Number, (each: Selection) => each.shortfalls.length),
      Order.mapInput(Order.Number, (each: Selection) => each.waiting.length),
      Order.flip(Order.mapInput(Order.Number, (each: Selection) => each.blockI)),
      Order.mapInput(Order.Number, (each: Selection) => each.results),
    ]),
  );

  if (best.waiting.length > 0) {
    return Projection.Waiting({
      subjects: [],
      required: best.waiting.map(
        (key) =>
          kept.flatMap(({ chosen }) => chosen).find((subject) => keyOf(subject) === key) ?? key,
      ),
      others: false,
      exams,
      gaps,
    });
  }

  // An estimate is a mean, so it is summed over `common` as Block I's are.
  const blockII = round(
    BigDecimal.divideUnsafe(
      BigDecimal.sumAll(
        counted.map(({ results, entered }) =>
          entered === undefined ? total(results, 4) : decimal(entered * 4 * common),
        ),
      ),
      decimal(common),
    ),
  );

  const shortfalls: ReadonlyArray<Shortfall> = [
    ...best.shortfalls,
    ...(counted.filter(({ entered, mean: estimate }) =>
      atLeastFive(entered === undefined ? estimate : decimal(entered)),
    ).length < 3
      ? ["ExamsBelowFive" as const]
      : []),
    ...(blockII < 100 ? ["BlockII" as const] : []),
  ];

  const unmet = unchecked.length === 0 ? best.unmet : [];

  return Projection.Projected({
    blockI: { points: best.blockI, estimated: best.estimated },
    blockII: { points: blockII, estimated: exams.some((each) => each.estimated) },
    exams,
    total: best.blockI + blockII,
    grade:
      shortfalls.length === 0 && unmet.length === 0 && gaps.length === 0
        ? grade(best.blockI + blockII)
        : Option.none(),
    shortfalls,
    unmet,
    gaps,
    counted: best.results,
    halbjahre: halbjahre.filter(({ results }) => results.size > 0).length,
    schwerpunkt,
    unchecked,
    assumptions: best.assumptions,
  });
};
