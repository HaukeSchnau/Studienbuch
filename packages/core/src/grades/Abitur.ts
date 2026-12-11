/**
 * The Abitur grades lead to under Niedersachsen's AVO-GOBAK (§ 15, Anlage 2) until the 2030 reform.
 * Block I counts P1 to P5's twenty results, P1 and P2 twice, and the twelve best others; Anlage 3's
 * obligations need subject kinds core lacks. A Halbjahr to come counts with the results' mean so far,
 * and Block II estimates each exam the same way until the student enters its result.
 */
import * as Arr from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Data from "effect/Data";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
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
  readonly halbjahre: ReadonlyArray<{ readonly gradeLevel: number; readonly results: Halbjahr }>;
  /** The Prüfungsfach of each marked subject (`ExamSubjects.bySubject`). */
  readonly examSubjects: ReadonlyMap<string, GradeRules.ExamSubject>;
  /** The exam results the student entered, by subject (`ExamSubjects.results`). */
  readonly results: ReadonlyMap<string, number>;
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
  /** More than 6 of the 32 results under 5 points. */
  | "BelowFive"
  /** Fewer than 9 of P1 to P3's twelve results at 5 points or more. */
  | "FirstThreeBelowFive"
  /** Block I under 200. */
  | "BlockI"
  /** Fewer than three exams at 5 points or more. */
  | "ExamsBelowFive"
  /** Block II under 100. */
  | "BlockII";

export type Projection = Data.TaggedEnum<{
  /** P1 to P5 aren't all marked, so nothing can be counted yet. */
  Unmarked: {
    readonly missing: ReadonlyArray<GradeRules.ExamSubject>;
    /** The marked Prüfungsfächer's exams, whose results stay in reach while one mark changes. */
    readonly exams: ReadonlyArray<Exam>;
  };
  /**
   * Marked, but these Prüfungsfächer have no result yet, and with `others` no other course has
   * one either.
   */
  Waiting: {
    readonly subjects: ReadonlyArray<{
      readonly examSubject: GradeRules.ExamSubject;
      readonly subject: string;
    }>;
    readonly others: boolean;
    /** P1 to P5's exams, in that order, whose results can be entered already. */
    readonly exams: ReadonlyArray<Exam>;
  };
  Projected: {
    /** 40 × P ÷ S over the 32 results, rounded; estimated while one is an ≈ Stand or still to come. */
    readonly blockI: { readonly points: number; readonly estimated: boolean };
    /** 4 × the five exams, rounded; estimated while one exam is. */
    readonly blockII: { readonly points: number; readonly estimated: boolean };
    /** P1 to P5's exams, in that order. */
    readonly exams: ReadonlyArray<Exam>;
    readonly total: number;
    /** The Durchschnittsnote in tenths, 23 for 2,3. None when a shortfall fails the Abitur. */
    readonly grade: Option.Option<number>;
    readonly shortfalls: ReadonlyArray<Shortfall>;
    /** The Halbjahre with a result, of the four that count. */
    readonly halbjahre: number;
  };
}>;

export const Projection = Data.taggedEnum<Projection>();

const qualifying = 4;

const others = 12;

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

/** Anlage 2's table: 300 points give 4,0 and every 18 more a tenth less, down to 1,0 at 823. */
export const grade = (total: number): Option.Option<number> =>
  total < 300 ? Option.none() : Option.some(Math.max(10, Math.floor((1020 - total) / 18)));

export const project = (input: Input): Projection => {
  // § 15 Abs. 2: a repeated year's first results don't count, so each Jahrgang's latest two do.
  const halbjahre = input.halbjahre
    .filter(
      (each, index) =>
        input.halbjahre.slice(index + 1).filter((later) => later.gradeLevel === each.gradeLevel)
          .length < 2,
    )
    .map((each) => each.results);

  const subjectOf = new Map([...input.examSubjects].map(([subject, mark]) => [mark, subject]));
  const missing = GradeRules.ExamSubject.literals.filter((mark) => !subjectOf.has(mark));

  const marked = GradeRules.ExamSubject.literals.flatMap((examSubject) => {
    const subject = subjectOf.get(examSubject);

    if (subject === undefined) return [];

    const entered = input.results.get(subject);

    const results = halbjahre.flatMap((halbjahr) =>
      Option.toArray(Option.fromNullishOr(halbjahr.get(subject))),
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

    return [{ examSubject, subject, results, entered, exam }];
  });

  const exams = marked.map(({ exam }) => exam);

  if (missing.length > 0) return Projection.Unmarked({ missing, exams });

  // A result of 0 points may not count (§ 15 Abs. 2), and nothing makes a student bring one in.
  const best = Arr.sort(
    halbjahre.flatMap((halbjahr) =>
      [...halbjahr].flatMap(([subject, result]) =>
        input.examSubjects.has(subject) || BigDecimal.isZero(result.value) ? [] : [result],
      ),
    ),
    byValue,
  ).slice(0, others);

  const counted = marked.flatMap(({ examSubject, results, entered }) =>
    Arr.isReadonlyArrayNonEmpty(results)
      ? [{ examSubject, results, entered, ...filled(results, qualifying) }]
      : [],
  );

  if (counted.length < marked.length || !Arr.isReadonlyArrayNonEmpty(best)) {
    return Projection.Waiting({
      subjects: marked.flatMap(({ examSubject, subject, results }) =>
        results.length === 0 ? [{ examSubject, subject }] : [],
      ),
      others: best.length === 0,
      exams,
    });
  }

  const rest = filled(best, others);

  // With 32 results, of them 8 counted twice, S is 40, so Block I is P. Divided once, so an
  // exact half still rounds up.
  const blockI = round(
    BigDecimal.divideUnsafe(
      BigDecimal.sumAll([
        ...counted.map(({ examSubject, results }) =>
          BigDecimal.multiply(
            total(results, qualifying),
            decimal(GradeRules.weight("BlockI", examSubject)),
          ),
        ),
        total(best, others),
      ]),
      decimal(common),
    ),
  );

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

  const results = [...counted.flatMap(({ values }) => values), ...rest.values];

  const atLeastFive = (value: BigDecimal.BigDecimal) =>
    BigDecimal.isGreaterThanOrEqualTo(value, five);

  const firstThree = counted
    .filter(({ examSubject }) => examSubject <= 3)
    .flatMap(({ values }) => values);

  const shortfalls: ReadonlyArray<Shortfall> = [
    ...(results.some(BigDecimal.isZero) ? ["ZeroPoints" as const] : []),
    ...(results.filter((value) => !atLeastFive(value)).length > 6 ? ["BelowFive" as const] : []),
    ...(firstThree.filter(atLeastFive).length < 9 ? ["FirstThreeBelowFive" as const] : []),
    ...(blockI < 200 ? ["BlockI" as const] : []),
    ...(counted.filter(({ entered, mean: estimate }) =>
      atLeastFive(entered === undefined ? estimate : decimal(entered)),
    ).length < 3
      ? ["ExamsBelowFive" as const]
      : []),
    ...(blockII < 100 ? ["BlockII" as const] : []),
  ];

  return Projection.Projected({
    blockI: { points: blockI, estimated: rest.estimated || counted.some((each) => each.estimated) },
    blockII: { points: blockII, estimated: exams.some((each) => each.estimated) },
    exams,
    total: blockI + blockII,
    grade: shortfalls.length === 0 ? grade(blockI + blockII) : Option.none(),
    shortfalls,
    halbjahre: halbjahre.filter((halbjahr) => halbjahr.size > 0).length,
  });
};
