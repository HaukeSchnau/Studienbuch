/**
 * Die Demoschule: a fictional school with the students Lena, Tom and Mia, which development servers and
 * previews offer persona sign-in for and the store's reviewers sign in to on beta. Its rows follow
 * from the school year and the school week the seed runs in, so two seeds in one week write the
 * same rows under the same ids. Names are invented.
 */
import { Demo } from "@stu/api/Demo";
import {
  CivilTime,
  Course,
  CourseOffering,
  type Lesson,
  Notebook,
  School,
  SchoolClass,
  SchoolYear,
  Term,
  Timetable,
} from "@stu/core";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { IgsLilienthal } from "../import/profiles/IgsLilienthal.ts";
import { Schools } from "../school/Schools.ts";

export * as DemoSchool from "./DemoSchool.ts";

export const id = School.Id.make("demo-schule");

/**
 * Every demo course with lessons is offered to Jahrgang 11 to 13. Lena is in the
 * Einführungsphase, Tom in the Qualifikationsphase, whose Schnitt counts P1 and P2 twice, and Mia
 * in its last year, where she enters her Abitur exams' results.
 */
const gradeLevels = [11, 12, 13] as const;

/** Where a student joins by the dev shortcut: Lena's Jahrgang. */
export const gradeLevel = gradeLevels[0];

/** Niedersachsen's grade rules, grading from Jahrgang 8 as IGS Lilienthal does. */
const school = {
  name: "Demoschule am Wiesengrund",
  timeZone: School.defaultTimeZone,
  state: "DE-NI",
  firstGradedLevel: 8,
};

/**
 * One course of each subject, `ma-1` and so on. A student takes Biologie or Chemie, Geschichte or
 * Politik-Wirtschaft, and Kunst or Musik, and every other course.
 */
const subjects = [
  { id: "ma", name: "Mathematik", shortName: "MA" },
  { id: "de", name: "Deutsch", shortName: "DE" },
  { id: "en", name: "Englisch", shortName: "EN" },
  { id: "bi", name: "Biologie", shortName: "BI", groupKey: "bio-chemie", choiceRequired: true },
  { id: "ch", name: "Chemie", shortName: "CH", groupKey: "bio-chemie", choiceRequired: true },
  { id: "ge", name: "Geschichte", shortName: "GE", groupKey: "ge-pw", choiceRequired: true },
  {
    id: "pw",
    name: "Politik-Wirtschaft",
    shortName: "PW",
    groupKey: "ge-pw",
    choiceRequired: true,
  },
  { id: "ku", name: "Kunst", shortName: "KU", groupKey: "kunst-musik", choiceRequired: true },
  { id: "mu", name: "Musik", shortName: "MU", groupKey: "kunst-musik", choiceRequired: true },
  { id: "sp", name: "Sport", shortName: "SP" },
] as const satisfies ReadonlyArray<Schools.SimpleSubject>;

type SubjectId = (typeof subjects)[number]["id"];

const course = (subject: SubjectId) => Schools.simpleCourse(subject);

type EncodedLesson = Schema.Struct.Encoded<(typeof Lesson.Row)["fields"]>;

/** Who teaches each subject, by short name and surname, and where. */
const staff: Readonly<
  Record<SubjectId, { readonly teacher: string; readonly name: string; readonly room: string }>
> = {
  ma: { teacher: "BRA", name: "Brandt", room: "A101" },
  de: { teacher: "KLE", name: "Klein", room: "A102" },
  en: { teacher: "HOF", name: "Hoffmann", room: "A103" },
  bi: { teacher: "WIN", name: "Winter", room: "NW1" },
  ch: { teacher: "LOR", name: "Lorenz", room: "NW2" },
  ge: { teacher: "SEI", name: "Seidel", room: "B201" },
  pw: { teacher: "MAR", name: "Martens", room: "B202" },
  ku: { teacher: "FEL", name: "Feldmann", room: "Kunstraum" },
  mu: { teacher: "OST", name: "Ostermann", room: "Musikraum" },
  sp: { teacher: "DRE", name: "Dreyer", room: "Sporthalle" },
};

/** Who stands in for a teacher. */
const substitute = { teacher: "VOS", name: "Voss" };

/** Where a lesson moves to for a day. */
const otherRoom = "NW3";

const teacherId = (shortName: string) => shortName.toLowerCase();

const roomId = (name: string) => name.toLowerCase();

const at = (hour: number, minute: number) => (hour * 60 + minute) * 60_000;

/** The school day's three blocks, and a single period after lunch. */
const blocks = [
  { start: at(8, 0), end: at(9, 30) },
  { start: at(9, 50), end: at(11, 20) },
  { start: at(11, 40), end: at(13, 10) },
  { start: at(13, 50), end: at(14, 35) },
] as const;

/**
 * Monday to Friday, the subjects of each block. Lena's and Tom's own courses share a block, so each
 * of them has a full week, with a single period on Tuesday and a free period on Friday.
 */
const timetable: ReadonlyArray<ReadonlyArray<ReadonlyArray<SubjectId>>> = [
  [["ma"], ["de"], ["bi", "ch"]],
  [["en"], ["ge", "pw"], ["sp"], ["de"]],
  [["de"], ["ma"], ["ku", "mu"]],
  [["bi", "ch"], ["en"], ["ge", "pw"]],
  [["ma"], [], ["ku", "mu"]],
];

/**
 * What changes in the week: Monday's Biologie moves to another room, a substitute takes
 * Wednesday's Mathematik, and Thursday's Englisch is off.
 */
const changes: ReadonlyArray<{
  readonly day: number;
  readonly block: number;
  readonly change: (lesson: EncodedLesson) => typeof lesson;
}> = [
  {
    day: 0,
    block: 2,
    change: (lesson) =>
      lesson.courseId === course("bi")
        ? {
            ...lesson,
            roomIds: [roomId(otherRoom)],
            status: "Changed",
            change: {
              kind: "RoomChange",
              previousTeacherIds: [],
              previousRoomIds: lesson.roomIds,
            },
          }
        : lesson,
  },
  {
    day: 2,
    block: 1,
    change: (lesson) => ({
      ...lesson,
      teacherIds: [teacherId(substitute.teacher)],
      status: "Changed",
      change: {
        kind: "Substitution",
        previousTeacherIds: lesson.teacherIds,
        previousRoomIds: [],
      },
    }),
  },
  {
    day: 3,
    block: 1,
    change: (lesson) => ({
      ...lesson,
      status: "Cancelled",
      change: { kind: "Cancelled", previousTeacherIds: [], previousRoomIds: [] },
    }),
  },
];

const encodeDate = Schema.encodeEffect(CivilTime.PlainDate);

/** The lessons of the school week that holds `date`, or of the next one on a weekend, by course. */
const week = Effect.fn("DemoSchool.week")(function* (around: CivilTime.PlainDate) {
  const monday = Timetable.schoolWeek(around);
  const lessons: Record<string, Record<string, EncodedLesson>> = {};

  for (const [day, plan] of timetable.entries()) {
    const date = yield* encodeDate(CivilTime.addDays(monday, day));

    for (const [block, time] of blocks.entries()) {
      for (const subject of plan[block] ?? []) {
        const courseId = course(subject);
        const { teacher, room } = staff[subject];

        const change = changes.find(
          (planned) => planned.day === day && planned.block === block,
        )?.change;

        const lesson: EncodedLesson = {
          courseId,
          date,
          ...time,
          teacherIds: [teacherId(teacher)],
          roomIds: [roomId(room)],
          status: "Regular",
        };

        lessons[courseId] = {
          ...lessons[courseId],
          [`${courseId}-${date}-${block + 1}`]: change === undefined ? lesson : change(lesson),
        };
      }
    }
  }

  return lessons;
}, Effect.orDie);

/** Friday's Mathematik is a Klausur, in the first block. */
const exams = Effect.fn("DemoSchool.exams")(function* (around: CivilTime.PlainDate) {
  const date = yield* encodeDate(CivilTime.addDays(Timetable.schoolWeek(around), 4));
  const courseId = course("ma");

  return {
    [courseId]: { [`${courseId}-${date}-exam`]: { courseId, date, ...blocks[0], kind: "Klausur" } },
  };
}, Effect.orDie);

/** Today at the demo school, by the clock. */
export const today = Schools.today(school);

/** A class of Jahrgang 10 in a school year: `10a` or `10b`. */
const tenthClass = (schoolYearId: string, name: string) =>
  SchoolClass.Id.make(`${schoolYearId}-${name}`);

/**
 * Jahrgang 10, so a student can choose a Jahrgang, and move to one with classes: 10a and 10b, each
 * with a Deutsch of its own, Mathematik for both, and Kunst or Musik to choose. It has no lessons.
 */
const tenth = (schoolYearId: string, terms: ReadonlyArray<string>) => {
  const classes = ["10a", "10b"].map((name) => ({ id: tenthClass(schoolYearId, name), name }));

  const course = (subjectId: SubjectId, group: string, classIds: ReadonlyArray<string> = []) => ({
    id: `${subjectId}-${group}`,
    name: `${subjectId.toUpperCase()}-${group}`,
    subjectId,
    classIds,
  });

  const elective = { groupKey: "kunst-musik-10", choiceRequired: true };

  const courses = [
    ...classes.map((each) => ({ ...course("de", each.name, [each.id]), group: {} })),
    { ...course("ma", "10"), group: {} },
    { ...course("ku", "10"), group: elective },
    { ...course("mu", "10"), group: elective },
  ];

  return {
    classes: Object.fromEntries(
      classes.map((each) => [each.id, { schoolYearId, name: each.name, gradeLevel: 10 }]),
    ),
    courses: Object.fromEntries(
      courses.map((each) => [each.id, { name: each.name, subjectId: each.subjectId }]),
    ),
    offerings: Object.fromEntries(
      terms.flatMap((termId) =>
        courses.map((each) => [
          CourseOffering.idFor(Course.Id.make(each.id), Term.Id.make(termId)),
          { courseId: each.id, termId, gradeLevels: [10], classIds: each.classIds, ...each.group },
        ]),
      ),
    ),
  };
};

/**
 * The school's rows for the school year that holds `date`, with both terms offering every course,
 * the lessons of its school week with its A or B and a Klausur, a Stand read now that covers the
 * week, and three days off in the week after, which a seed in a later week moves along. Jahrgang 10
 * comes along without lessons ({@link tenth}), and so does last school year, the personas' tenth.
 */
export const data = Effect.fn("DemoSchool.data")(function* (date: CivilTime.PlainDate) {
  const simple = yield* Schools.simple({ id, school, today: date, gradeLevels, subjects });
  const rooms = [...Object.values(staff).map(({ room }) => room), otherRoom];
  const monday = Timetable.schoolWeek(date);
  const weekId = CivilTime.isoWeek(monday);
  const thisYear = SchoolYear.around(date);
  const dayBefore = CivilTime.addDays(thisYear.halves[0].dates.start, -1);
  const before = yield* Schools.simple({ id, school, today: dayBefore, gradeLevels, subjects });

  const lastYear = {
    id: SchoolYear.around(dayBefore).id,
    terms: Object.keys(before.data.terms).map((each) => Term.Id.make(each)),
  };

  const lower = tenth(thisYear.id, Object.keys(simple.data.terms));
  const earlier = tenth(lastYear.id, lastYear.terms);

  return {
    ...simple,
    lastYear,
    data: {
      ...simple.data,
      schoolYears: { ...before.data.schoolYears, ...simple.data.schoolYears },
      terms: { ...before.data.terms, ...simple.data.terms },
      classes: { ...earlier.classes, ...lower.classes },
      courses: { ...simple.data.courses, ...lower.courses },
      offerings: {
        ...before.data.offerings,
        ...simple.data.offerings,
        ...earlier.offerings,
        ...lower.offerings,
      },
      teachers: Object.fromEntries(
        [...Object.values(staff), substitute].map(({ teacher, name }) => [
          teacherId(teacher),
          { shortName: teacher, displayName: name },
        ]),
      ),
      rooms: Object.fromEntries(rooms.map((room) => [roomId(room), { name: room }])),
      // Its weeks are labelled as IGS Lilienthal's.
      weekLabels: Option.match(IgsLilienthal.profile.weekLabel(weekId), {
        onNone: () => ({}),
        onSome: (label) => ({ [weekId]: { label } }),
      }),
      closures: {
        "demo-ferien": {
          name: "Ferien",
          dates: [
            {
              start: yield* encodeDate(CivilTime.addDays(monday, 9)),
              end: yield* encodeDate(CivilTime.addDays(monday, 11)),
            },
          ],
        },
      },
      lessons: yield* week(date),
      exams: yield* exams(date),
      importStatus: {
        observedAt: DateTime.formatIso(yield* DateTime.now),
        coveredUntil: yield* encodeDate(CivilTime.addDays(monday, 4)),
      },
    } satisfies Schools.Data,
  };
}, Effect.orDie);

export interface Persona {
  readonly account: string;
  readonly email: string;
  readonly notebook: Notebook.Id;
  readonly gradeLevel: (typeof gradeLevels)[number];
  readonly courses: ReadonlyArray<Course.Id>;
  /**
   * Their class and elective last school year, if that was Jahrgang 10. A persona without one was
   * a Jahrgang lower last year, with today's courses.
   */
  readonly tenth?: { readonly className: string; readonly elective: SubjectId };
}

/**
 * Their addresses are under `Demo.emailDomain`, a domain of ours. The seed creates the accounts
 * before a sign-up could claim an address, and fails rather than adopt an account that has one.
 * The account and notebook ids are fixed, so every seed finds them again.
 */
export const personas: Readonly<Record<Demo.Persona, Persona>> = {
  lena: {
    account: Demo.accounts.lena,
    email: `lena@${Demo.emailDomain}`,
    notebook: Notebook.Id.make("demo-lena"),
    gradeLevel,
    courses: (["ma", "de", "en", "bi", "ge", "ku", "sp"] as const).map(course),
    tenth: { className: "10a", elective: "ku" },
  },
  tom: {
    account: Demo.accounts.tom,
    email: `tom@${Demo.emailDomain}`,
    notebook: Notebook.Id.make("demo-tom"),
    gradeLevel: 12,
    courses: (["ma", "de", "en", "ch", "pw", "mu", "sp"] as const).map(course),
  },
  mia: {
    account: Demo.accounts.mia,
    email: `mia@${Demo.emailDomain}`,
    notebook: Notebook.Id.make("demo-mia"),
    gradeLevel: 13,
    courses: (["ma", "de", "en", "bi", "ge", "ku", "sp"] as const).map(course),
  },
};

/** The persona's course choice in `term`. */
export const choice = (persona: Persona, term: Term.Id): Schools.Choice => ({
  termId: term,
  gradeLevel: persona.gradeLevel,
  courseIds: [...persona.courses].toSorted(),
});

/** The persona's course choice in a term of last school year, `schoolYearId`, a Jahrgang lower. */
export const lastYearChoice = (
  persona: Persona,
  schoolYearId: string,
  term: Term.Id,
): Schools.Choice => {
  const { tenth } = persona;

  if (tenth === undefined) {
    return { ...choice(persona, term), gradeLevel: persona.gradeLevel - 1 };
  }

  return {
    termId: term,
    gradeLevel: 10,
    classId: tenthClass(schoolYearId, tenth.className),
    courseIds: [`de-${tenth.className}`, "ma-10", `${tenth.elective}-10`]
      .map((each) => Course.Id.make(each))
      .toSorted(),
  };
};
