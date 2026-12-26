/** Grades as the Noten screens write them: "12,5", "≈ 10,3", "Klausur", "aus 7 von 8 Kursen". */
import { type CivilTime, DateText, GradeRules, Standing } from "@stu/core";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";

export * as GradeText from "./GradeText.ts";

/** "12" or "12,5": a value as the student entered it. */
export const value = (entered: number) => String(entered).replace(".", ",");

/** "10,3": an estimate or an average, with one decimal and a half rounded up. */
export const decimal = (exact: BigDecimal.BigDecimal) =>
  exact.pipe(Standing.rounded, BigDecimal.format).replace(".", ",");

/** The three kinds of grade, by the same names wherever a student reads them. */
export const kinds = {
  Written: "Klausur",
  Oral: "Mündlich",
  Overall: "Zeugnis",
} as const satisfies Record<GradeRules.Kind, string>;

/** A grade as its row names it. An `Overall` from before the term's end isn't in the Zeugnis yet. */
export const title = (grade: {
  readonly kind: GradeRules.Kind;
  readonly endOfTerm?: boolean | undefined;
}) => (grade.kind === "Overall" && grade.endOfTerm !== true ? "Zwischenstand" : kinds[grade.kind]);

const marks = [
  "6",
  "5−",
  "5",
  "5+",
  "4−",
  "4",
  "4+",
  "3−",
  "3",
  "3+",
  "2−",
  "2",
  "2+",
  "1−",
  "1",
  "1+",
];

/** The mark that points stand for, such as "2−" for 10. None for a half, which lies between two. */
export const mark = (points: number): Option.Option<string> => Option.fromNullishOr(marks[points]);

/** "10 Punkte, Note 2−", "1 Punkt, Note 5−", "Note 2": a value as a screen reader says it. */
export const said = (scale: GradeRules.Graded, entered: number) =>
  scale === "Marks"
    ? `Note ${value(entered)}`
    : [
        `${value(entered)} ${entered === 1 ? "Punkt" : "Punkte"}`,
        ...Option.toArray(Option.map(mark(entered), (each) => `Note ${each}`)),
      ].join(", ");

/** A longer topic ends in "…" inside a sentence. The list shows it whole. */
const topicMax = 40;

// By code point, as half an emoji shows as a replacement character.
const lettersOf = (note: string) => Array.from(note);

/** Whether a sentence such as {@link sameDay} names the topic to its end. */
export const isWhole = (note: string) => lettersOf(note).length <= topicMax;

const topic = (note: string) =>
  isWhole(note)
    ? note
    : `${lettersOf(note)
        .slice(0, topicMax - 1)
        .join("")
        .trimEnd()}…`;

/** "a", "a und b", "a, b und c" */
const listed = (items: ReadonlyArray<string>) =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} und ${items.at(-1) ?? ""}`;

/**
 * "Am 25.12. stehen schon 7 Punkte (Referat Oktober) und 9 Punkte.": the grades a new one shares its
 * day and kind with.
 */
export const sameDay = (
  scale: GradeRules.Graded,
  date: CivilTime.PlainDate,
  year: CivilTime.DateRange,
  grades: ReadonlyArray<{ readonly value: number; readonly note: string | undefined }>,
) => {
  const named = grades.map(({ value: entered, note }) => {
    const unit = scale === "Marks" ? "" : entered === 1 ? " Punkt" : " Punkte";

    return `${value(entered)}${unit}${note === undefined ? "" : ` (${topic(note)})`}`;
  });

  const one = grades.length === 1 && (scale === "Marks" || grades[0]?.value === 1);
  const what = scale === "Points" ? "" : one ? "die Note " : "die Noten ";

  return `Am ${DateText.dayMonthIn(date, year)} ${one ? "steht" : "stehen"} schon ${what}${listed(named)}.`;
};

/** A course's Stand as its row and tile show it: the `Overall` as entered, or the estimate. */
export interface Stand {
  readonly text: string;
  /** An estimate, shown with ≈. */
  readonly approx: boolean;
  /** "Stand" for an estimate, else what the entered grade is called. */
  readonly label: string;
}

export const stand: (result: Standing.Result) => Option.Option<Stand> = Standing.Result.$match({
  Entered: ({ grade }) =>
    Option.some({
      text: value(grade.value),
      approx: false,
      label: title({ kind: "Overall", endOfTerm: grade.endOfTerm }),
    }),
  Estimated: ({ estimate }) =>
    Option.some({ text: decimal(estimate.value), approx: true, label: "Stand" }),
  None: () => Option.none(),
});

/** "Ungefähr 11,5" or "12", as a screen reader says a Stand. */
export const spoken = (shown: Stand) => (shown.approx ? `ungefähr ${shown.text}` : shown.text);

/**
 * When grades came after the entered `Overall`: "Danach 1 neue Note · ≈ 11,3", the estimate with
 * them (D84). The number above names its day.
 */
export const newer = (result: Standing.Result): Option.Option<string> =>
  result._tag === "Entered" && result.newer > 0
    ? Option.some(
        [
          `Danach ${String(result.newer)} ${result.newer === 1 ? "neue Note" : "neue Noten"}`,
          ...Option.toArray(Option.map(result.estimate, (each) => `≈ ${decimal(each.value)}`)),
        ].join(" · "),
      )
    : Option.none();

/** "P1" */
export const examSubject = (examSubject: GradeRules.ExamSubject) => `P${String(examSubject)}`;

/** "P1, zählt doppelt", or "P3" for a Prüfungsfach that counts once in the Schnitt. */
export const weighed = (mark: GradeRules.ExamSubject) =>
  GradeRules.weight("BlockI", mark) > 1 ? `${examSubject(mark)}, zählt doppelt` : examSubject(mark);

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

/**
 * The scale's line for one course's grades over time: the whole scale rather than the range they span,
 * so two points up or down look like two points. The points nobody holds at the bottom, below 4, stay
 * out until a grade is there.
 */
export const wholeAxis = (
  scale: Exclude<GradeRules.Scale, "Report">,
  values: ReadonlyArray<number>,
): Axis =>
  scale === "Points"
    ? { from: Math.min(4, ...values), to: 15, ticks: [5, 10, 15] }
    : { from: 6, to: 1, ticks: [6, 5, 4, 3, 2, 1] };

/** Where `at` lies on the axis, from 0 at its left end to 1 at its right. */
export const position = ({ from, to }: Axis, at: number) =>
  Math.min(1, Math.max(0, (at - from) / (to - from)));

/** The whole values a scale's picker offers, in counting order. */
export const steps = (scale: Exclude<GradeRules.Scale, "Report">): ReadonlyArray<number> =>
  scale === "Points" ? Array.from({ length: 16 }, (_, index) => index) : [1, 2, 3, 4, 5, 6];
