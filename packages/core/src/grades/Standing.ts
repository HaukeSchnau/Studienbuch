/**
 * A course's Stand and the averages over courses (D84). A Gesamtnote or Zwischenstand the student
 * entered is the Stand. Without one, the Stand is an estimate from the Klausuren and the Mitarbeit,
 * shown with ≈. Only confirmed grades count. Values stay exact, and `rounded` is what screens show.
 */
import * as Arr from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Data from "effect/Data";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import { CivilDate } from "../civil-time/CivilDate.ts";
import type { CivilTime } from "../civil-time/CivilTime.ts";
import { GradeRules } from "./GradeRules.ts";

export * as Standing from "./Standing.ts";

/** One grade of one course, with its value on the term's scale. */
export interface Grade {
  readonly id: string;
  readonly kind: GradeRules.Kind;
  readonly value: number;
  readonly date: CivilTime.PlainDate;
  /** When the student entered it. Absent in rows of older apps, which count as entered earlier. */
  readonly enteredAt?: CivilTime.Instant | undefined;
  /** A Gesamtnote that is the term's Zeugnisnote. */
  readonly endOfTerm?: boolean | undefined;
  /** It has every signature it needs. */
  readonly confirmed: boolean;
}

export interface Estimate {
  readonly value: BigDecimal.BigDecimal;
  /** `Written` or `Oral` when only that kind had a confirmed grade with a share above 0. */
  readonly from: "Both" | "Written" | "Oral";
  readonly share: GradeRules.Share;
}

/**
 * `Entered`: the latest confirmed Gesamtnote. When confirmed Klausuren or Mitarbeit are dated
 * after it, `newer` counts them and the estimate shows beside it (D84).
 */
export type Result = Data.TaggedEnum<{
  Entered: {
    readonly grade: Grade;
    readonly newer: number;
    readonly estimate: Option.Option<Estimate>;
  };
  Estimated: { readonly estimate: Estimate };
  None: {};
}>;

export const Result = Data.taggedEnum<Result>();

/**
 * Later dates last. On one date the Zeugnisnote comes after a Zwischenstand, then the grade entered
 * later. Between two of an older app, which have no time, the greater id wins, so every device picks
 * the same one.
 */
export const byTime: Order.Order<Pick<Grade, "id" | "date" | "enteredAt" | "endOfTerm">> =
  Order.combineAll([
    Order.mapInput(CivilDate.order, (grade) => grade.date),
    Order.mapInput(Order.Boolean, (grade) => grade.endOfTerm === true),
    // By the milliseconds: `DateTime.Order` would load Effect's runtime into the landing page.
    Order.mapInput(Option.makeOrder(Order.Number), (grade) =>
      Option.fromUndefinedOr(grade.enteredAt?.epochMilliseconds),
    ),
    Order.mapInput(Order.String, (grade) => grade.id),
  ]);

const latest = (grades: ReadonlyArray<Grade>, kind: GradeRules.Kind): Option.Option<Grade> =>
  Arr.last(
    Arr.sort(
      grades.filter((grade) => grade.kind === kind),
      byTime,
    ),
  );

const decimal = (value: number) => BigDecimal.fromNumberUnsafe(value);

/** The weighted mean, none when the weights sum to 0. */
const mean = (
  parts: ReadonlyArray<{ readonly value: BigDecimal.BigDecimal; readonly weight: number }>,
): Option.Option<BigDecimal.BigDecimal> =>
  BigDecimal.divide(
    BigDecimal.sumAll(
      parts.map(({ value, weight }) => BigDecimal.multiply(value, decimal(weight))),
    ),
    decimal(parts.reduce((total, { weight }) => total + weight, 0)),
  );

/** What a course's confirmed grades give per kind, which an estimate mixes. */
export interface Parts {
  /** The mean of the Klausuren, each counting once. */
  readonly written: Option.Option<BigDecimal.BigDecimal>;
  /** The latest Mitarbeit. */
  readonly oral: Option.Option<Grade>;
}

export const parts = (grades: ReadonlyArray<Grade>): Parts => {
  const confirmed = grades.filter((grade) => grade.confirmed);

  return {
    written: mean(
      confirmed.flatMap((grade) =>
        grade.kind === "Written" ? [{ value: decimal(grade.value), weight: 1 }] : [],
      ),
    ),
    oral: latest(confirmed, "Oral"),
  };
};

/** The course's parts mixed by the written share. A kind whose part of the share is 0 doesn't count. */
const estimate = (
  grades: ReadonlyArray<Grade>,
  share: GradeRules.Share,
): Option.Option<Estimate> => {
  const each = parts(grades);
  const written = Option.filter(each.written, () => share.ratio.written > 0);

  const oral = Option.filter(
    Option.map(each.oral, (grade) => decimal(grade.value)),
    () => share.ratio.other > 0,
  );

  const mixed = [
    ...Option.toArray(Option.map(written, (value) => ({ value, weight: share.ratio.written }))),
    ...Option.toArray(Option.map(oral, (value) => ({ value, weight: share.ratio.other }))),
  ];

  const from = Option.isNone(oral) ? "Written" : Option.isNone(written) ? "Oral" : "Both";

  return Option.map(mean(mixed), (value) => ({ value, from, share }));
};

/** A course's Stand from its grades in one term. */
export const ofCourse = (grades: ReadonlyArray<Grade>, share: GradeRules.Share): Result => {
  const confirmed = grades.filter((grade) => grade.confirmed);
  const estimated = estimate(grades, share);

  return Option.match(latest(confirmed, "Overall"), {
    onNone: () =>
      Option.match(estimated, {
        onNone: () => Result.None(),
        onSome: (each) => Result.Estimated({ estimate: each }),
      }),
    onSome: (grade) => {
      const newer = confirmed.filter((each) => CivilDate.order(each.date, grade.date) > 0).length;

      return Result.Entered({
        grade,
        newer,
        estimate: newer > 0 ? estimated : Option.none(),
      });
    },
  });
};

/**
 * The latest Gesamtnote while it waits for a signature. The course page shows it, marked as
 * waiting; tiles and averages use the Stand (D84).
 */
export const waiting = (grades: ReadonlyArray<Grade>): Option.Option<Grade> =>
  Option.filter(latest(grades, "Overall"), (grade) => !grade.confirmed);

/** The number a Stand counts with in an average. */
export const value: (standing: Result) => Option.Option<BigDecimal.BigDecimal> = Result.$match({
  Entered: ({ grade }) => Option.some(decimal(grade.value)),
  Estimated: ({ estimate }) => Option.some(estimate.value),
  None: () => Option.none(),
});

/** One course in an average. */
export interface Counted {
  readonly standing: Result;
  readonly examSubject?: GradeRules.ExamSubject | undefined;
}

export interface Average {
  readonly value: BigDecimal.BigDecimal;
  /** Some course in it counts with an estimate, so it shows with ≈. */
  readonly estimated: boolean;
  /** "aus 7 von 8 Kursen": the courses with a Stand, of all courses given. */
  readonly counted: number;
  readonly of: number;
  readonly weighting: GradeRules.Weighting;
}

/**
 * The mean of the courses' Stände, the Semesterschnitt when they are one term's courses and the
 * year's average when they are both terms'. Courses without a Stand don't count. The law defines
 * no such average, so it follows Block I where Block I applies (D84).
 */
export const average = (
  rules: GradeRules.Rules,
  courses: ReadonlyArray<Counted>,
): Option.Option<Average> => {
  const parts = courses.flatMap(({ standing, examSubject }) =>
    Option.toArray(
      Option.map(value(standing), (each) => ({
        value: each,
        weight: GradeRules.weight(rules.weighting, examSubject),
        estimated: standing._tag === "Estimated",
      })),
    ),
  );

  return Option.map(mean(parts), (each) => ({
    value: each,
    estimated: parts.some(({ estimated }) => estimated),
    counted: parts.length,
    of: courses.length,
    weighting: rules.weighting,
  }));
};

/** An estimate or an average as screens show it: one decimal, a half rounded up. */
export const rounded = (value: BigDecimal.BigDecimal): BigDecimal.BigDecimal =>
  BigDecimal.round(value, { scale: 1, mode: "half-from-zero" });
