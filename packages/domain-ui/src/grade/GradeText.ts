/** Grades as the Noten screens write them: "12,5", "≈ 10,3", "Klausur", "aus 7 von 8 Kursen". */
import { type CivilTime, GradeRules, Standing } from "@stu/core";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";

import { DateText } from "../calendar/DateText.ts";

export * as GradeText from "./GradeText.ts";

/** "12" or "12,5": a value as the student entered it. */
export const value = (entered: number) => String(entered).replace(".", ",");

/** "10,3": an estimate or an average, with one decimal and a half rounded up. */
export const decimal = (exact: BigDecimal.BigDecimal) =>
  exact.pipe(Standing.rounded, BigDecimal.format).replace(".", ",");

const kinds: Record<GradeRules.Kind, string> = {
  Written: "Klausur",
  Oral: "Mündliche Note",
  Overall: "Gesamtnote",
};

/** A grade's kind as its row names it. The Gesamtnote at the term's end is the Zeugnisnote. */
export const title = (grade: { readonly kind: GradeRules.Kind; readonly endOfTerm: boolean }) =>
  grade.kind === "Overall" && grade.endOfTerm ? "Zeugnisnote" : kinds[grade.kind];

/** A kind as the sheet's choice names it. */
export const kindShort: Record<GradeRules.Kind, string> = {
  Written: "Klausur",
  Oral: "Mündlich",
  Overall: "Gesamtnote",
};

/** A course's Stand as its row and tile show it: the Gesamtnote as entered, or the estimate. */
export interface Stand {
  readonly text: string;
  /** An estimate, shown with ≈. */
  readonly approx: boolean;
  readonly label: "Gesamtnote" | "Stand";
}

export const stand: (result: Standing.Result) => Option.Option<Stand> = Standing.Result.$match({
  Entered: ({ grade }) =>
    Option.some({ text: value(grade.value), approx: false, label: "Gesamtnote" as const }),
  Estimated: ({ estimate }) =>
    Option.some({ text: decimal(estimate.value), approx: true, label: "Stand" as const }),
  None: () => Option.none(),
});

/** "Ungefähr 11,5" or "12", as a screen reader says a Stand. */
export const spoken = (shown: Stand) => (shown.approx ? `ungefähr ${shown.text}` : shown.text);

/**
 * When grades came after the entered Gesamtnote: "Gesamtnote vom 6.11., danach 1 neue Note" and the
 * estimate beside it (D84).
 */
export const newer = (result: Standing.Result, today: CivilTime.PlainDate): Option.Option<string> =>
  result._tag === "Entered" && result.newer > 0
    ? Option.some(
        [
          `Gesamtnote vom ${DateText.dayMonth(result.grade.date, today)}, danach ${String(result.newer)} ${result.newer === 1 ? "neue Note" : "neue Noten"}`,
          ...Option.toArray(Option.map(result.estimate, (each) => `≈ ${decimal(each.value)}`)),
        ].join(" · "),
      )
    : Option.none();

/** "P1" */
export const examSubject = (examSubject: GradeRules.ExamSubject) => `P${String(examSubject)}`;

/**
 * "Mathematik (P1) und Deutsch (P2) zählen doppelt.": the courses the Schnitt weighs twice. None
 * when it weighs every course once.
 */
export const doubled = (
  courses: ReadonlyArray<{
    readonly subject: string;
    readonly examSubject: GradeRules.ExamSubject | undefined;
  }>,
): Option.Option<string> => {
  const marked = courses
    .flatMap(({ subject, examSubject: mark }) =>
      mark !== undefined && GradeRules.weight("BlockI", mark) > 1 ? [{ subject, mark }] : [],
    )
    .sort((a, b) => a.mark - b.mark)
    .map(({ subject, mark }) => `${subject} (${examSubject(mark)})`);

  return marked.length === 0
    ? Option.none()
    : Option.some(`${marked.join(" und ")} ${marked.length === 1 ? "zählt" : "zählen"} doppelt.`);
};

/** "aus 7 von 8 Kursen" */
export const counted = (average: Standing.Average) =>
  `aus ${String(average.counted)} von ${String(average.of)} ${average.of === 1 ? "Kurs" : "Kursen"}`;

/** Under a grade on another scale than its term's, after the student corrected the Jahrgang. */
export const apart = (scale: GradeRules.Graded) =>
  `Auf der Skala ${scale === "Points" ? "0 bis 15" : "1 bis 6"}, zählt hier nicht mit`;

/** The ends and marks of a scale's line, worst on the left. */
export interface Axis {
  readonly from: number;
  readonly to: number;
  readonly ticks: ReadonlyArray<number>;
}

/**
 * The scale's line around `values`, so they spread over its width: one whole step beyond the
 * lowest and the highest, within the scale, marked at every whole value. A range wider than ten
 * steps is marked every five. Without values, the whole scale.
 */
export const axis = (scale: Exclude<GradeRules.Scale, "Report">, values: ReadonlyArray<number>) => {
  const whole = steps(scale);
  const low = Math.min(...whole);
  const high = Math.max(...whole);
  const within = (value: number) => Math.min(high, Math.max(low, value));
  const lowest = within(Math.min(...values));
  const highest = within(Math.max(...values));
  const from = values.length === 0 ? low : Math.max(low, Math.floor(lowest) - 1);
  const to = values.length === 0 ? high : Math.min(high, Math.ceil(highest) + 1);
  const step = to - from > 10 ? 5 : 1;
  const first = Math.ceil(from / step) * step;

  const ticks = Array.from(
    { length: Math.floor((to - first) / step) + 1 },
    (_, index) => first + index * step,
  );

  return scale === "Points"
    ? { from, to, ticks }
    : { from: to, to: from, ticks: [...ticks].reverse() };
};

/** Where `at` lies on the axis, from 0 at its left end to 1 at its right. */
export const position = ({ from, to }: Axis, at: number) =>
  Math.min(1, Math.max(0, (at - from) / (to - from)));

/** The whole values a scale's picker offers, in counting order. */
export const steps = (scale: Exclude<GradeRules.Scale, "Report">): ReadonlyArray<number> =>
  scale === "Points" ? Array.from({ length: 16 }, (_, index) => index) : [1, 2, 3, 4, 5, 6];
