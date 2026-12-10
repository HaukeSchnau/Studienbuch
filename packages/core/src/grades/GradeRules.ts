/**
 * Which rules a term's grades follow (D84): the state's, built into core, then the school's
 * settings, then the written share a student sets for one course. The rules frame the teacher's
 * judgement and never replace it, so a Gesamtnote the student enters beats every calculation.
 */
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { School } from "../school/School.ts";
import { Subject } from "../school/Subject.ts";
import { Niedersachsen } from "./Niedersachsen.ts";

export * as GradeRules from "./GradeRules.ts";

/**
 * Klausur (`Written`, or what replaces one, such as the Facharbeit), the Mitarbeit's Stand
 * (`Oral`), and the Gesamtnote or Zwischenstand the teacher announced (`Overall`).
 */
export const Kind = Schema.Literals(["Written", "Oral", "Overall"]);

export type Kind = typeof Kind.Type;

const Part = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 }));

/** Klausuren to everything else, as a teacher announces it: 1:1, 2:3, 1:2. Integers keep it exact. */
export const Ratio = Schema.Struct({ written: Part, other: Part }).check(
  Schema.makeFilter(({ written, other }) => written + other > 0, {
    expected: "a ratio with a part above 0",
  }),
);

export type Ratio = typeof Ratio.Type;

/** Prüfungsfach P1 to P5, which a student names for the Abitur. */
export const ExamSubject = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 }));

export type ExamSubject = typeof ExamSubject.Type;

/** A written share the school sets for one subject. */
export const SubjectShare = Schema.Struct({ subjectId: Subject.Id, share: Ratio });

export type SubjectShare = typeof SubjectShare.Type;

/**
 * What a school sets on top of its state's rules. `state` is ISO 3166-2, such as `DE-NI`, and a
 * string rather than a list of states, so an app that doesn't know a state still reads the row
 * and estimates nothing. Each field is meant to join the School row as a field of its own.
 */
export const Settings = Schema.Struct({
  state: Schema.optional(Schema.String),
  /** Lower grade levels get Lernentwicklungsberichte. IGS Lilienthal grades from 8. */
  firstGradedLevel: Schema.optional(School.GradeLevel),
  writtenShareBySubject: SubjectShare.pipe(Schema.Array, Schema.optional),
});

export type Settings = typeof Settings.Type;

/**
 * `Points`: 0 to 15 Notenpunkte, higher is better. `Marks`: 1 to 6, lower is better. `Report`: a
 * Lernentwicklungsbericht, with no grades to enter.
 */
export type Scale = "Points" | "Marks" | "Report";

/** `BlockI` counts P1 and P2 twice in an average, as the Abitur's Block I does. */
export type Weighting = "Plain" | "BlockI";

/** The rules for one grade level at one school. */
export interface Rules {
  readonly scale: Scale;
  readonly defaultShare: Ratio;
  /** The shares the state's curricula allow. A share outside them warns and still counts. */
  readonly shareRange: Option.Option<{ readonly min: Ratio; readonly max: Ratio }>;
  readonly weighting: Weighting;
}

const states = new Map([["DE-NI", Niedersachsen.rules]]);

/**
 * The rules for a term at the school. `gradeLevel` is the one the term's enrollment pins. None
 * for a state core doesn't know, whose grades show as entered, without estimates.
 */
export const forTerm = (settings: Settings, gradeLevel: School.GradeLevel): Option.Option<Rules> =>
  Option.map(Option.fromNullishOr(states.get(settings.state ?? "")), (rules) =>
    rules(gradeLevel, settings),
  );

/**
 * Whether a grade of `kind` may have `value` on `scale`. Points take halves for the Mitarbeit and
 * the Zwischenstand (D84). D84 keeps the final Gesamtnote whole, which `Overall` can't tell apart
 * yet. Marks have no tendencies in Sek I, so they take whole steps only.
 */
export const accepts = (scale: Scale, kind: Kind, value: number): boolean => {
  if (scale === "Report") return false;

  const [lowest, highest] = scale === "Points" ? [0, 15] : [1, 6];
  const steps = scale === "Points" && kind !== "Written" ? 2 : 1;

  return lowest <= value && value <= highest && Number.isInteger(value * steps);
};

/** Who set the share an estimate used. */
export type ShareSource = "Course" | "School" | "State";

export interface Share {
  readonly ratio: Ratio;
  readonly from: ShareSource;
}

/**
 * The written share for a course: the student's entry for it, else the school's for its subject,
 * else the state's default.
 */
export const share = (
  rules: Rules,
  settings: Settings,
  subjectId: Subject.Id,
  ofCourse: Ratio | undefined,
): Share => {
  if (ofCourse !== undefined) return { ratio: ofCourse, from: "Course" };

  const ofSchool = settings.writtenShareBySubject?.find((entry) => entry.subjectId === subjectId);

  return ofSchool === undefined
    ? { ratio: rules.defaultShare, from: "State" }
    : { ratio: ofSchool.share, from: "School" };
};

/** Whether the written part of `ratio` lies outside the range the state allows, ends included. */
export const outsideRange = (rules: Rules, ratio: Ratio): boolean =>
  Option.match(rules.shareRange, {
    onNone: () => false,
    onSome: ({ min, max }) => compare(ratio, min) < 0 || compare(ratio, max) > 0,
  });

/** Compares the written parts of two ratios without dividing. */
const compare = (self: Ratio, that: Ratio): number =>
  self.written * (that.written + that.other) - that.written * (self.written + self.other);

/** How often a course counts in an average: twice for P1 and P2 under Block I. */
export const weight = (weighting: Weighting, examSubject: ExamSubject | undefined): number =>
  weighting === "BlockI" && examSubject !== undefined && examSubject <= 2 ? 2 : 1;
