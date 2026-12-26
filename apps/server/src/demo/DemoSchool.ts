/**
 * Die Demoschule: a fictional school with the students Lena, Tom and Mia, which development servers and
 * previews offer persona sign-in for and the store's reviewers sign in to on beta. Its rows follow
 * from the seed's school week, so two seeds in one week write the same rows under the same ids,
 * but for past lessons that expired in between. Names are invented.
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
import { SchoolImport } from "../import/SchoolImport.ts";
import { Schools } from "../school/Schools.ts";

export * as DemoSchool from "./DemoSchool.ts";

export const id = School.Id.make("demo-schule");

/**
 * Every demo course with lessons is offered to Jahrgang 11 to 13. Lena is in the
 * Einführungsphase, Tom in the Qualifikationsphase, whose Schnitt counts P1 and P2 twice, and Mia
 * in its last year, where she enters her Abitur exams' results.
 */
const gradeLevels = [11, 12, 13] as const;

/** Niedersachsen's grade rules, with IGS Lilienthal's limits for grades and signatures. */
const school = {
  name: "Demoschule am Wiesengrund",
  timeZone: School.defaultTimeZone,
  state: "DE-NI",
  firstGradedLevel: 8,
  courseTeachersSignFrom: 11,
};

/**
 * The subjects, each with its first course, `ma-1` and so on, and the kind the Abitur's obligations
 * read ({@link parallel} has the other courses). A student takes Biologie or Chemie and Kunst or
 * Musik, and the Qualifikationsphase's personas a course of every other subject, so their selection
 * meets AVO-GOBAK Anlage 3.
 */
const subjects = [
  { id: "ma", name: "Mathematik", shortName: "MA", kind: "Mathematics" },
  { id: "de", name: "Deutsch", shortName: "DE", kind: "German" },
  { id: "en", name: "Englisch", shortName: "EN", kind: "English" },
  {
    id: "bi",
    name: "Biologie",
    shortName: "BI",
    kind: "Biology",
    groupKey: "bio-chemie",
    choiceRequired: true,
  },
  {
    id: "ch",
    name: "Chemie",
    shortName: "CH",
    kind: "Chemistry",
    groupKey: "bio-chemie",
    choiceRequired: true,
  },
  { id: "ph", name: "Physik", shortName: "PH", kind: "Physics" },
  { id: "ge", name: "Geschichte", shortName: "GE", kind: "History" },
  { id: "pw", name: "Politik-Wirtschaft", shortName: "PW", kind: "Politics" },
  { id: "wn", name: "Werte und Normen", shortName: "WN", kind: "Ethics" },
  {
    id: "ku",
    name: "Kunst",
    shortName: "KU",
    kind: "Art",
    groupKey: "kunst-musik",
    choiceRequired: true,
  },
  {
    id: "mu",
    name: "Musik",
    shortName: "MU",
    kind: "Music",
    groupKey: "kunst-musik",
    choiceRequired: true,
  },
  { id: "sp", name: "Sport", shortName: "SP", kind: "Sport" },
  { id: "sf", name: "Seminarfach", shortName: "SF", kind: "Seminar" },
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
  ph: { teacher: "NEU", name: "Neumann", room: "NW4" },
  wn: { teacher: "KRA", name: "Krause", room: "B203" },
  sf: { teacher: "BEC", name: "Becker", room: "Bibliothek" },
};

/**
 * The further courses of a subject, at the same times as its first. A student chooses among
 * them all, and may take none, as after an import (`SchoolImport.ownGroup`).
 */
const parallel: ReadonlyArray<
  { readonly id: Course.Id; readonly subject: SubjectId } & (typeof staff)[SubjectId]
> = [
  { id: Course.Id.make("ma-2"), subject: "ma", teacher: "PET", name: "Petersen", room: "A104" },
  { id: Course.Id.make("ma-3"), subject: "ma", teacher: "YIL", name: "Yilmaz", room: "A105" },
  { id: Course.Id.make("en-2"), subject: "en", teacher: "SOM", name: "Sommer", room: "A104" },
];

/** The subject's courses, the first one first. */
const coursesOf = (subject: SubjectId) => [
  { id: course(subject), ...staff[subject] },
  ...parallel.filter((each) => each.subject === subject),
];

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
 * Monday to Friday, the subjects of each block. Lena's and Tom's electives share a block, so each
 * of them has a full morning, with single periods after lunch and a free period on Friday.
 */
const timetable: ReadonlyArray<ReadonlyArray<ReadonlyArray<SubjectId>>> = [
  [["ma"], ["de"], ["bi", "ch"], ["sf"]],
  [["en"], ["ge"], ["sp"], ["de"]],
  [["de"], ["ma"], ["ku", "mu"], ["wn"]],
  [["bi", "ch"], ["en", "sf"], ["ge"], ["ph"]],
  [["ma"], [], ["ku", "mu"], ["pw"]],
];

/**
 * What changes in the week: Monday's Biologie moves to another room, a substitute takes
 * Wednesday's `ma-1`, and Thursday's Englisch is off in both courses, with Seminarfach in its place.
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
    change: (lesson) =>
      lesson.courseId === course("ma")
        ? {
            ...lesson,
            teacherIds: [teacherId(substitute.teacher)],
            status: "Changed",
            change: {
              kind: "Substitution",
              previousTeacherIds: lesson.teacherIds,
              previousRoomIds: [],
            },
          }
        : lesson,
  },
  {
    day: 3,
    block: 1,
    change: (lesson) =>
      lesson.courseId === course("sf")
        ? { ...lesson, status: "Added" }
        : {
            ...lesson,
            status: "Cancelled",
            change: { kind: "Cancelled", previousTeacherIds: [], previousRoomIds: [] },
          },
  },
];

const encodeDate = Schema.encodeEffect(CivilTime.PlainDate);

const encodeRange = Schema.encodeEffect(CivilTime.DateRange);

/**
 * The Mondays of the school weeks with lessons, oldest first: the one that holds `date`, or the
 * next one on a weekend, and the four before it, the first of which holds the first school day
 * a school still keeps on `date` (D113).
 */
const mondays = (date: CivilTime.PlainDate) =>
  [4, 3, 2, 1, 0].map((weeksAgo) => CivilTime.addDays(Timetable.schoolWeek(date), -7 * weeksAgo));

/**
 * The lessons of {@link mondays}' weeks by course, each week with the same changes, from the
 * oldest day a school keeps on `around`, as a real school's would be after the daily sweep.
 */
const weeks = Effect.fn("DemoSchool.weeks")(function* (around: CivilTime.PlainDate) {
  const lessons: Record<string, Record<string, EncodedLesson>> = {};
  const oldest = Timetable.oldestKept(around);

  for (const monday of mondays(around)) {
    for (const [day, plan] of timetable.entries()) {
      const on = CivilTime.addDays(monday, day);

      if (CivilTime.order(on, oldest) < 0) continue;

      const date = yield* encodeDate(on);

      for (const [block, time] of blocks.entries()) {
        for (const { id: courseId, teacher, room } of (plan[block] ?? []).flatMap(coursesOf)) {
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
  }

  return lessons;
}, Effect.orDie);

/** Friday's Mathematik is a Klausur in each of its courses, in the first block. */
const exams = Effect.fn("DemoSchool.exams")(function* (around: CivilTime.PlainDate) {
  const date = yield* encodeDate(CivilTime.addDays(Timetable.schoolWeek(around), 4));

  return Object.fromEntries(
    coursesOf("ma").map(({ id: courseId }) => [
      courseId,
      { [`${courseId}-${date}-exam`]: { courseId, date, ...blocks[0], kind: "Klausur" as const } },
    ]),
  );
}, Effect.orDie);

/** Today at the demo school, by the clock. */
export const today = Schools.today(school);

/** The Ferien a seed on `date` publishes: Wednesday to Friday of the school week after it. */
const ferien = (date: CivilTime.PlainDate): CivilTime.DateRange => {
  const monday = Timetable.schoolWeek(date);

  return { start: CivilTime.addDays(monday, 9), end: CivilTime.addDays(monday, 11) };
};

/**
 * The day `count` school days after `date`, or before it for a negative count, with the school
 * days of a seed on `date`: weekdays outside its Ferien.
 */
export const schoolDay = (date: CivilTime.PlainDate, count: number) => {
  const off = ferien(date);
  const step = count < 0 ? -1 : 1;
  let day = date;

  for (let left = Math.abs(count); left > 0; left -= 1) {
    do day = CivilTime.addDays(day, step);
    while (CivilTime.dayOfWeek(day) > 5 || CivilTime.contains(off, day));
  }

  return day;
};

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
 * Jahrgang 11 to 13 in `date`'s school year: both terms offer every course, {@link parallel} ones
 * included, with the teachers `teaches` names. A year keeps its groups once it is over, because a
 * course that became required would join every Kurswahl of the year.
 */
const upper = Effect.fn("DemoSchool.upper")(function* (
  date: CivilTime.PlainDate,
  teaches: (teacher: string) => { readonly teacherIds?: ReadonlyArray<string> },
) {
  const simple = yield* Schools.simple({
    id,
    school,
    today: date,
    gradeLevels,
    subjects: subjects.map((each) => {
      const taught = { ...each, ...teaches(staff[each.id].teacher) };

      return parallel.some(({ subject }) => subject === each.id)
        ? { ...taught, groupKey: SchoolImport.ownGroup(course(each.id)) }
        : taught;
    }),
  });

  const courses = parallel.map(
    (each) => [each.id, { name: each.id.toUpperCase(), subjectId: each.subject }] as const,
  );

  const offerings = Object.keys(simple.data.terms).flatMap((termId) =>
    parallel.map(
      (each) =>
        [
          CourseOffering.idFor(each.id, Term.Id.make(termId)),
          {
            courseId: each.id,
            termId,
            gradeLevels,
            classIds: [],
            groupKey: SchoolImport.ownGroup(each.id),
            ...teaches(each.teacher),
          },
        ] as const,
    ),
  );

  return {
    ...simple,
    data: {
      ...simple.data,
      courses: { ...simple.data.courses, ...Object.fromEntries(courses) },
      offerings: { ...simple.data.offerings, ...Object.fromEntries(offerings) },
    },
  };
});

/** A term that ended before the seed's day, of last school year or this one. */
export interface PastTerm {
  readonly id: Term.Id;
  readonly schoolYearId: SchoolYear.Id;
  readonly lastYear: boolean;
  readonly half: SchoolYear.Half;
}

/**
 * The school's rows for `date`'s school year: {@link upper}, {@link weeks} of lessons, Klausuren, a
 * Stand that covers the week, {@link ferien}, Jahrgang 10 ({@link tenth}), and last school year, the
 * personas' tenth. `past` is the terms that ended before `date`.
 */
export const data = Effect.fn("DemoSchool.data")(function* (date: CivilTime.PlainDate) {
  const simple = yield* upper(date, (teacher) => ({ teacherIds: [teacherId(teacher)] }));

  const rooms = [...[...Object.values(staff), ...parallel].map(({ room }) => room), otherRoom];
  const monday = Timetable.schoolWeek(date);
  const thisYear = SchoolYear.around(date);
  const dayBefore = CivilTime.addDays(thisYear.halves[0].dates.start, -1);
  const lastYear = SchoolYear.around(dayBefore);
  // Last school year's offerings name no teachers, as the import's don't.
  const before = yield* upper(dayBefore, () => ({}));

  const past: ReadonlyArray<PastTerm> = [lastYear, thisYear].flatMap((year) =>
    year.halves
      .filter((half) => CivilTime.order(half.dates.end, date) < 0)
      .map((half) => ({
        id: Schools.simpleTerm(year.id, half),
        schoolYearId: year.id,
        lastYear: year === lastYear,
        half,
      })),
  );

  const lower = tenth(thisYear.id, Object.keys(simple.data.terms));
  const earlier = tenth(lastYear.id, Object.keys(before.data.terms));

  const weekLabels = mondays(date).flatMap((each) => {
    const weekId = CivilTime.isoWeek(each);

    // Its weeks are labelled as IGS Lilienthal's.
    return Option.toArray(
      Option.map(IgsLilienthal.profile.weekLabel(weekId), (label) => [weekId, { label }] as const),
    );
  });

  return {
    ...simple,
    past,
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
        [...Object.values(staff), ...parallel, substitute].map(({ teacher, name }) => [
          teacherId(teacher),
          { shortName: teacher, displayName: name },
        ]),
      ),
      rooms: Object.fromEntries(rooms.map((room) => [roomId(room), { name: room }])),
      weekLabels: Object.fromEntries(weekLabels),
      closures: {
        "demo-ferien": {
          name: "Ferien",
          dates: [yield* encodeRange(ferien(date))],
        },
      },
      lessons: yield* weeks(date),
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
    gradeLevel: 11,
    courses: (["ma", "de", "en", "bi", "ge", "ku", "sp"] as const).map(course),
    tenth: { className: "10a", elective: "ku" },
  },
  tom: {
    account: Demo.accounts.tom,
    email: `tom@${Demo.emailDomain}`,
    notebook: Notebook.Id.make("demo-tom"),
    gradeLevel: 12,
    courses: (["ma", "de", "en", "ch", "ph", "ge", "pw", "wn", "mu", "sp", "sf"] as const).map(
      course,
    ),
  },
  mia: {
    account: Demo.accounts.mia,
    email: `mia@${Demo.emailDomain}`,
    notebook: Notebook.Id.make("demo-mia"),
    gradeLevel: 13,
    courses: (["ma", "de", "en", "bi", "ph", "ge", "pw", "wn", "ku", "sp", "sf"] as const).map(
      course,
    ),
  },
};

/** The persona's course choice in `term`. */
export const choice = (persona: Persona, term: Term.Id): Schools.Choice => ({
  termId: term,
  gradeLevel: persona.gradeLevel,
  courseIds: [...persona.courses].toSorted(),
});

/** The persona's course choice in a past term: today's, or last school year's a Jahrgang lower. */
export const pastChoice = (persona: Persona, term: PastTerm): Schools.Choice => {
  const { tenth } = persona;

  if (!term.lastYear) return choice(persona, term.id);

  if (tenth === undefined) {
    return { ...choice(persona, term.id), gradeLevel: persona.gradeLevel - 1 };
  }

  return {
    termId: term.id,
    gradeLevel: 10,
    classId: tenthClass(term.schoolYearId, tenth.className),
    courseIds: [`de-${tenth.className}`, "ma-10", `${tenth.elective}-10`]
      .map((each) => Course.Id.make(each))
      .toSorted(),
  };
};
