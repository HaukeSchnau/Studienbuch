/**
 * What the import knows about one school beyond what WebUntis says (m2-import-path.md, section 6):
 * how its classes are named, which grade levels enter Studienbuch, how its events and outings look,
 * when its years and Halbjahre turn, how it labels weeks, and the phrases its substitution texts
 * use. A school's profile is a module of its own, such as `IgsLilienthal.ts`.
 */
import type { School, SchoolYear, Subject } from "@stu/core";
import type * as Cron from "effect/Cron";
import * as Data from "effect/Data";
import * as Option from "effect/Option";

export * as SchoolProfile from "./SchoolProfile.ts";

/** An entry of a class view, as a convention judges it. */
export interface Entry {
  /** The subject's short name, if the entry names one. */
  readonly subject: Option.Option<string>;
  /** The planned teachers' short names. */
  readonly teachers: ReadonlyArray<string>;
}

/** What a WebUntis class resource stands for at the school. */
export type Classification = Data.TaggedEnum<{
  /** A class such as `11.2` that its students keep all year: a `SchoolClass` row. */
  Lasting: { readonly gradeLevel: School.GradeLevel };
  /** A whole grade level, such as `12` where the upper school has no classes. */
  CohortWide: { readonly gradeLevel: School.GradeLevel };
  /** A resource that gathers classes, such as `8`, or isn't a class. The import never reads it. */
  Collection: {};
}>;

export const Classification = Data.taggedEnum<Classification>();

/**
 * How students come to an entry's lessons: `Joined` by the classes it lists, as to a project week,
 * with no elective group; an `Outing` of one of its teachers' courses, filed under that course when
 * the import can tell which (`CourseKey.outingCourse`); or an `Own` course they choose.
 */
export type EntryKind = "Joined" | "Outing" | "Own";

export interface SchoolProfile {
  readonly id: School.Id;
  readonly school: School.Row;
  /** The grade levels whose courses, classes and lessons enter the School space. */
  readonly gradeLevels: ReadonlyArray<School.GradeLevel>;
  /**
   * The grade levels of the students whose own timetables the nightly self-check reads, apart from whose
   * lessons a run reads. With none it asks WebUntis for no student at all and measures nothing.
   */
  readonly studentViewLevels: ReadonlyArray<School.GradeLevel>;
  /**
   * Whether a run asks WebUntis for its list of the school's exams. Without it they come from the class
   * timetables (`PlanExams`).
   */
  readonly readsExams: boolean;
  /** By the class's WebUntis short name. */
  readonly classify: (name: string) => Classification;
  /**
   * The substitution texts a lesson may show. Any other text stays out of rows, because a Course
   * space's readers chose the course themselves and free text can name a student.
   */
  readonly stockPhrases: ReadonlyArray<string>;
  /** How students come to an entry's lessons. All entries of one course must get the same answer. */
  readonly entryKind: (entry: Entry) => EntryKind;
  /** Where its school years and Halbjahre turn. */
  readonly calendar: SchoolYear.Calendar;
  /** The label of an ISO week such as `2026-W45`, if the school gives its weeks one. */
  readonly weekLabel: (week: string) => Option.Option<string>;
  /**
   * The kind of a subject by its WebUntis short name, for the Abitur's obligations. None where
   * the school's convention doesn't say, which the Abitur card then reports rather than guesses.
   */
  readonly subjectKind: (shortName: string) => Option.Option<Subject.Kind>;
  /**
   * Whether a run writes the school's rows. Without it a run reads, stores and imports, and keeps
   * its checkpoint, so the first publish starts from ids and removals that have held for weeks.
   */
  readonly publish: boolean;
  readonly thresholds: Thresholds;
}

/**
 * The bar each measure of the nightly self-check has to clear before students see the import
 * (m2-import-path.md, section 7). The self-check warns below it; nothing gates on it.
 */
export interface Thresholds {
  /** Student-weeks exactly right, of those scored: a share from 0 to 1. */
  readonly studentWeeks: number;
  /** Students' entries their Kurswahl's lessons cover. */
  readonly recall: number;
  /** Lessons of a student's Kurswahl that cover one of their entries. */
  readonly precision: number;
  /** Kurswahlen that give their students exactly their entries of the weeks they were taken from. */
  readonly kurswahl: number;
  /** Real courses split over several of ours, at most. */
  readonly split: number;
  /** Courses of ours that join several real ones, at most. */
  readonly merged: number;
  /** Courses with lessons no student chose, at most. */
  readonly ghostCourses: number;
}

/** One kind of a school's import runs. */
export interface Run {
  /** When it starts, in the school's time zone. */
  readonly cron: Cron.Cron;
  /** The nightly run, which alone creates and offers the courses students choose. */
  readonly nightly: boolean;
  /** The most requests it may send, logins and retries included, reserved before the first. */
  readonly maximum: number;
}

/** When a school's import runs: through the day, and once a night. */
export interface Schedule {
  readonly daytime: Run;
  readonly nightly: Run;
}

const isOf = (levels: ReadonlyArray<School.GradeLevel>, classification: Classification) =>
  classification._tag !== "Collection" && levels.includes(classification.gradeLevel);

/** The grade level of a class whose lessons the import reads, if it reads them. */
export const gradeLevelRead = (
  profile: SchoolProfile,
  classification: Classification,
): Option.Option<School.GradeLevel> =>
  classification._tag !== "Collection" && profile.gradeLevels.includes(classification.gradeLevel)
    ? Option.some(classification.gradeLevel)
    : Option.none();

/** Whether the nightly run reads this student's own timetable: one of their classes is of such a level. */
export const readsStudent = (
  profile: SchoolProfile,
  student: { readonly classes: ReadonlyArray<{ readonly class: { readonly shortName: string } }> },
) =>
  student.classes.some(({ class: each }) =>
    isOf(profile.studentViewLevels, profile.classify(each.shortName)),
  );

/** A text for comparing: full-width letters and composed umlauts as their plain forms, in lower case. */
export const comparable = (text: string) =>
  text.normalize("NFKC").trim().replaceAll(/\s+/gu, " ").toLocaleLowerCase("de");

/**
 * The stock phrase `text` is, in the profile's own spelling, so the row holds our constant and
 * never the text WebUntis sent.
 */
export const stockPhrase = (profile: SchoolProfile, text: string): Option.Option<string> =>
  Option.fromUndefinedOr(
    profile.stockPhrases.find((phrase) => comparable(phrase) === comparable(text)),
  );
