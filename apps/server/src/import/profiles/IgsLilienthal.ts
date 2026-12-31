/** IGS Lilienthal, the first school: its upper school is grades 11 to 13. */
import { CivilTime, School, SchoolYear, type Subject } from "@stu/core";
import * as Cron from "effect/Cron";
import * as Option from "effect/Option";
import { SchoolProfile } from "./SchoolProfile.ts";

export * as IgsLilienthal from "./IgsLilienthal.ts";

// ASCII digits only: a name in another script is no class of ours.
const lasting = /^(?<grade>[0-9]{1,2})\.[0-9]{1,2}$/u;
const wholeGrade = /^(?<grade>[0-9]{1,2})$/u;

/** Grades whose courses span the whole grade, because the upper school has no classes there. */
const cohortWide: ReadonlySet<number> = new Set([12, 13]);

const isGradeLevel = (grade: number): grade is School.GradeLevel => grade >= 1 && grade <= 13;

/**
 * `11.2` is a lasting class of grade 11, `12` the whole of grade 12, and `8` gathers grade 8's
 * classes. Grades 12 and 13 never get a class, even one named `12.1`: a class there would make
 * `enrollment.set` ask their students for one and refuse the choices they kept.
 */
export const classify = (name: string): SchoolProfile.Classification => {
  const ofClass = Number(lasting.exec(name)?.groups?.grade);
  const ofGrade = Number(wholeGrade.exec(name)?.groups?.grade);
  const grade = isGradeLevel(ofClass) ? ofClass : ofGrade;

  if (isGradeLevel(grade) && cohortWide.has(grade)) {
    return SchoolProfile.Classification.CohortWide({ gradeLevel: grade });
  }

  return isGradeLevel(ofClass)
    ? SchoolProfile.Classification.Lasting({ gradeLevel: ofClass })
    : SchoolProfile.Classification.Collection();
};

/**
 * An entry without a subject is an event, such as grade 11's project week or a day for the whole
 * school, which every student of its classes sees. In corpus v1 every one under one teacher was
 * one course of that teacher's on an outing, seen by exactly that course's students.
 */
export const entryKind = ({ subject, teachers }: SchoolProfile.Entry): SchoolProfile.EntryKind => {
  if (Option.isSome(subject)) return "Own";

  return teachers.length === 1 ? "Outing" : "Joined";
};

const anAWeek = "2026-W45";

/**
 * A and B take turns every calendar week, `2026-W53` included: in the corpus of 2026-11-18 the odd
 * weeks' lessons recur in `2027-W02` and the even weeks' in `2026-W52`. No break this school year
 * skips an odd number of weeks, so none shows yet whether a week without school takes a turn.
 */
export const weekLabel = (week: string) =>
  Option.zipWith(CivilTime.mondayOf(week), CivilTime.mondayOf(anAWeek), (monday, aMonday) =>
    CivilTime.daysUntil(aMonday, monday) % 14 === 0 ? "A" : "B",
  );

/**
 * The Qualifikationsphase names a course's subject by two letters and its number, such as `MA1`
 * for an eA course and `ma2` for a gA one (corpus v1, Jahrgang 12 and 13). Sporttheorie (`st`) is
 * Sport, whose Prüfungsfach it is half of, so it never counts beside Sport's own results.
 */
const qualifying = /^(?<code>[A-Za-z]{2})[0-9]{1,2}$/u;

/** Corpus v1 pseudonymized `de` and `bi`, whose long names are Deutsch and Biologie. */
const kinds = new Map<string, Subject.Kind>([
  ["de", "German"],
  ["en", "English"],
  ["fr", "French"],
  ["la", "Latin"],
  ["sn", "Spanish"],
  ["ku", "Art"],
  ["mu", "Music"],
  ["ds", "Drama"],
  ["pw", "Politics"],
  ["ge", "History"],
  ["ek", "Geography"],
  ["re", "Religion"],
  ["wn", "Ethics"],
  ["ma", "Mathematics"],
  ["bi", "Biology"],
  ["ch", "Chemistry"],
  ["ph", "Physics"],
  ["if", "ComputerScience"],
  ["sf", "Seminar"],
  ["sp", "Sport"],
  ["st", "Sport"],
]);

export const subjectKind = (shortName: string): Option.Option<Subject.Kind> =>
  Option.fromUndefinedOr(kinds.get(qualifying.exec(shortName)?.groups?.code?.toLowerCase() ?? ""));

export const profile: SchoolProfile.SchoolProfile = {
  id: School.Id.make("igs-lilienthal"),
  // Lernentwicklungsberichte up to Jahrgang 7, grades from 8 (research for D84).
  school: {
    name: "IGS Lilienthal",
    timeZone: School.defaultTimeZone,
    state: "DE-NI",
    firstGradedLevel: 8,
    // Hauke's answer of 24.12.2026: below the Oberstufe the class teacher signs an absence.
    courseTeachersSignFrom: 11,
  },
  gradeLevels: [11, 12, 13],
  studentViewLevels: [11, 12, 13],
  readsExams: false,
  classify,
  stockPhrases: [
    "Entfall",
    "Ausfall",
    "Vertretung",
    "Freisetzung",
    "Betreuung",
    "EVA",
    "Aufgaben",
    "Raumänderung",
    "Raumwechsel",
    "verlegt",
    "Verlegung",
    "Klausur",
    "Lernkontrolle",
    "Aufsicht",
    "Exkursion",
  ],
  entryKind,
  calendar: SchoolYear.usual,
  weekLabel,
  subjectKind,
  // Since go 2 (D114). Until the school signs the AVV, only Hauke's own accounts are admitted.
  publish: true,
  // What a student needs before seeing the import: about one wrong lesson in two weeks of 30, no
  // course that shows them another group's lessons, and a Kurswahl that just works for nine in
  // ten. The nightly self-check warns below them; nothing gates on them.
  thresholds: {
    studentWeeks: 0.9,
    recall: 0.98,
    precision: 0.98,
    kurswahl: 0.9,
    split: 0,
    merged: 0,
    ghostCourses: 0,
  },
};

/**
 * Every ten minutes from 06:00 to 21:50, and nightly at 05:30. A run sends 17 of its 26 requests;
 * the nightly one adds the self-check's student directory and 181 student views, 199 of its 300.
 * 2,796 a day of the cap's 3,000, and none near midnight, where a reservation's requests stop.
 */
export const schedule: SchoolProfile.Schedule = {
  daytime: {
    cron: Cron.parseUnsafe("*/10 6-21 * * *", profile.school.timeZone),
    nightly: false,
    maximum: 26,
  },
  nightly: {
    cron: Cron.parseUnsafe("30 5 * * *", profile.school.timeZone),
    nightly: true,
    maximum: 300,
  },
};

/**
 * The weekly export of the source store into the corpus: Sunday night at 00:30, after Sunday's
 * last run and before Monday's nightly one, so no run writes the store while the export reads it.
 */
export const weeklyExport = Cron.parseUnsafe("30 0 * * 1", profile.school.timeZone);
