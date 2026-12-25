import {
  type Absence,
  CivilTime,
  type Course,
  DateText,
  type Room,
  Standing,
  type Teacher,
  Timetable,
} from "@stu/core";
import type { Board } from "@stu/domain-ui/absence/AbsenceBoard";
import type { NamedSigner, Slip } from "@stu/domain-ui/absence/AbsenceSlip";
import type { GradeLine } from "@stu/domain-ui/grade/CourseGrades";
import type { HomeworkItem } from "@stu/domain-ui/homework/HomeworkItem";
import type { SubjectArt } from "@stu/domain-ui/subject/SubjectArt";
import { SubjectMark } from "@stu/domain-ui/subject/SubjectMark";
import type { AgendaItem } from "@stu/domain-ui/timetable/AgendaItem";
import { DayLine } from "@stu/domain-ui/timetable/DayLine";
import type { WeekItem } from "@stu/domain-ui/timetable/WeekItem";
import type { Tokens } from "@stu/ui/Tokens";
import * as Brand from "effect/Brand";
import * as Data from "effect/Data";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useReducer } from "react";

import type { AbsenceEntry } from "#/domain-ui/app/AbsenceCard.tsx";

// The landing page's demo data: Wednesday 28 October 2026 at 10:31, KW 44, as in the design mocks.
// Names are invented.
export * as Demo from "./Demo.ts";

export const student = "Lena";
export const clock = "10:31";
export const morningClock = "7:32";

/** A day, as rows write it. `School.now` would make the page load the cryptography, 22 kB of it. */
const day = Schema.decodeSync(CivilTime.PlainDate);

export const date = day("2026-10-28");

// `Course.Id.make`, `Absence.Parent` and their like would load the rows of those modules too.
const courseId = Brand.nominal<Course.Id>();
const teacherId = Brand.nominal<Teacher.Id>();
const roomId = Brand.nominal<Room.Id>();
const Signer = Data.taggedEnum<Absence.Signer>();

/** The Halbjahr whose grades the page shows. */
export const term = {
  name: "1. Halbjahr 2026/27",
  dates: { start: day("2026-08-13"), end: day("2027-01-31") },
};

const written = (id: string, value: number, note: string, date: CivilTime.PlainDate) =>
  ({ id, kind: "Written", value, note, date }) as const;

const oral = (id: string, value: number, date: CivilTime.PlainDate) =>
  ({ id, kind: "Oral", value, note: undefined, date }) as const;

type Grade = Readonly<ReturnType<typeof written> | ReturnType<typeof oral>>;

/** A course as its page shows it, its numbers worked out from `grades`, newest first. */
const course = (name: string, shortName: string, grades: ReadonlyArray<Grade>) => {
  // Grades have no signatures, so each counts, as the app's `Grade.counted` has it.
  const counted = grades.map((grade) => ({ ...grade, confirmed: true }));

  return {
    name,
    mark: SubjectMark.ofSubject({ name, shortName }),
    parts: Standing.parts(counted),
    // Half and half, Niedersachsen's share in the Oberstufe.
    standing: Standing.ofCourse(counted, { ratio: { written: 1, other: 1 }, from: "State" }),
    grades: grades.map((grade): GradeLine => ({
      ...grade,
      endOfTerm: false,
      waiting: false,
      otherScale: undefined,
    })),
  };
};

const essay = written("de-1", 13, "Erörterung", day("2026-10-08"));

export const courses = {
  de: course("Deutsch", "DE", [
    oral("de-4", 12, day("2026-10-26")),
    essay,
    written("de-2", 10, "Lyrik", day("2026-09-24")),
    oral("de-3", 11, day("2026-09-03")),
  ]),
  ma: course("Mathematik", "MA", [
    oral("ma-4", 10, day("2026-10-09")),
    written("ma-1", 9, "Funktionen", day("2026-10-02")),
    written("ma-2", 12, "Stochastik", day("2026-09-18")),
    oral("ma-3", 11, day("2026-09-04")),
  ]),
  en: course("Englisch", "EN", [
    oral("en-4", 13, day("2026-10-09")),
    written("en-1", 12, "Short Story", day("2026-10-07")),
    written("en-2", 14, "Mediation", day("2026-09-14")),
    oral("en-3", 12, day("2026-09-02")),
  ]),
  bi: course("Biologie", "BI", [
    oral("bi-4", 11, day("2026-10-08")),
    written("bi-1", 10, "Genetik", day("2026-10-06")),
    written("bi-2", 8, "Zellbiologie", day("2026-09-17")),
    oral("bi-3", 10, day("2026-09-03")),
  ]),
};

export type CourseId = keyof typeof courses;

/** Whether a lesson's id is that of a course the page has. */
export const isCourse = (id: string): id is CourseId => id in courses;

const exercises = { subject: "Mathe", title: "S. 84, Nr. 3 bis 7" } as const;

const task = (
  id: string,
  [name, shortName]: readonly [string, string],
  title: string,
  days: number,
): HomeworkItem.Source => ({
  id,
  title,
  course: shortName,
  subject: Option.some({ name, shortName }),
  dueOn: CivilTime.addDays(date, days),
  doneOn: undefined,
  waiting: false,
});

export const homework: ReadonlyArray<HomeworkItem.Source> = [
  task("hw-ma", ["Mathematik", "MA"], exercises.title, 1),
  task("hw-en", ["Englisch", "EN"], "Vokabeln Unit 6", 2),
  task("hw-de", ["Deutsch", "DE"], "Erörterung überarbeiten", 5),
];

const sick = {
  id: "ab-2",
  weekday: "Mi",
  date: "30.9.",
  hours: 2,
  reason: "krank",
  excused: true,
} as const satisfies AbsenceEntry;

/** The absences: one day still waits for its excuse, two hours on Thursday the 1st of October. */
export const absences: ReadonlyArray<AbsenceEntry> = [
  { id: "ab-1", weekday: "Mo", date: "28.9.", hours: 1, reason: "Arzttermin", excused: true },
  sick,
  { id: "ab-3", weekday: "Do", date: "1.10.", hours: 2, reason: "krank", excused: false },
];

/** Who signs an absence: the parents first, then the teacher of each course it missed. */
const parents = {
  signer: Signer.Parent(),
  whose: "parent",
  name: "Eltern",
  drawn: undefined,
  due: true,
  status: "Missing",
} as const satisfies NamedSigner;

const teacherOf = (id: CourseId, course: string, name: string): NamedSigner => ({
  signer: Signer.Teacher({ courseId: courseId(id) }),
  whose: { course },
  name,
  teacher: name,
  drawn: undefined,
  due: false,
  status: "Missing",
});

/** Yesterday's absence, which nobody has signed yet. */
const unsigned: Slip = {
  id: "ab-4",
  days: { start: day("2026-10-27"), end: day("2026-10-27") },
  reason: "krank",
  lessons: 2,
  courses: ["Biologie"],
  brief: ["Bio"],
  signers: [parents, teacherOf("bi", "Biologie", "Yilmaz")],
  excused: false,
  waiting: false,
};

/** What Fehlzeiten on the Übersicht shows. */
export const board: Board = { exams: [], unsigned: [unsigned], done: [] };

/** What the encryption card seals: records the other cards show. */
export const sealed = {
  course: courses.de,
  exam: essay,
  absence: sick,
  homework: exercises,
  // On the absence, as grades have none. The app stores no name with a signature.
  signature: { by: "Eltern", date: "2.10." },
};

const at = (hour: number, minute: number) => (hour * 60 + minute) * 60_000;

/** The school day's periods, as today's agenda has them. */
const periods = [
  [at(8, 0), at(9, 30)],
  [at(9, 45), at(11, 15)],
  [at(11, 30), at(13, 0)],
  [at(13, 50), at(15, 15)],
  [at(15, 15), at(16, 45)],
] as const;

interface Week {
  readonly number: number;
  /** IGS alternates A and B weeks. */
  readonly kind: "A-Woche" | "B-Woche";
  /** "26. bis 30. Oktober" */
  readonly dates: string;
  readonly grid: WeekItem.Week;
}

const subjects = {
  Mathe: ["Mathematik", "MA", "Brandt", "2.14"],
  Bio: ["Biologie", "BI", "Yilmaz", "0.12"],
  Deutsch: ["Deutsch", "DE", "Albers", "1.07"],
  Englisch: ["Englisch", "EN", "Oka", "1.12"],
  Chemie: ["Chemie", "CH", "Kowalski", "0.14"],
  Spanisch: ["Spanisch", "SN", "Ortega", "1.15"],
  PoWi: ["Politik-Wirtschaft", "PW", "Nguyen", "2.03"],
  "Gesch.": ["Geschichte", "GE", "Hartmann", "2.10"],
  Sport: ["Sport", "SP", "Berger", "Halle"],
  Seminar: ["Seminarfach", "SF", "Lindner", "1.20"],
} as const;

type Subject = keyof typeof subjects;

const weekdays = ["Mo", "Di", "Mi", "Do", "Fr"] as const;

const longWeekdays = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag"] as const;

/** Monday to Friday from the day of the month `monday`, with `today` as an index. */
const days = (monday: number, today?: number): ReadonlyArray<WeekItem.Day> =>
  weekdays.map((short, index) => ({
    id: short,
    short,
    long: longWeekdays[index] ?? "",
    date: monday + index,
    today: index === today,
  }));

// Wednesday 10:31 of the current week.
const now = { day: 2, time: at(10, 31) };

/** One day's periods; `null` is a free period. `changes` are by period. */
const cells = (
  day: number,
  plan: ReadonlyArray<Subject | null>,
  current: boolean,
  changes: Readonly<Partial<Record<number, Partial<WeekItem.Cell>>>> = {},
) =>
  plan.flatMap((subject, period): ReadonlyArray<WeekItem.Cell> => {
    const [start, end] = periods[period] ?? [0, 0];

    if (subject === null || end === 0) return [];

    const [name, shortName, teacher, room] = subjects[subject];

    const phase =
      !current || day > now.day || (day === now.day && start > now.time)
        ? "later"
        : day < now.day || end <= now.time
          ? "past"
          : "now";

    return [
      {
        kind: "lesson",
        id: `${String(day)}-${String(period)}`,
        day,
        start,
        end,
        lane: 0,
        lanes: 1,
        time: DateText.range(start, end),
        subject: name,
        short: subject,
        mark: SubjectMark.ofSubject({ name, shortName }),
        teacher: { now: teacher },
        room: { now: room },
        phase,
        ...changes[period],
      },
    ];
  });

const named = (name: string) => [name, name] as const;

/** Teachers and rooms go by their names here, so a name is its own id. */
const names: AgendaItem.Names = {
  teachers: new Map([
    ...Object.values(subjects).map(([, , teacher]) => named(teacher)),
    named("Wendt"),
  ]),
  rooms: new Map(Object.values(subjects).map(([, , , room]) => named(room))),
};

/** A lesson of today, whose id is its course's, so it opens that. */
const lesson = (
  id: CourseId,
  subject: Subject,
  period: number,
  change: Partial<AgendaItem.Source> = {},
): AgendaItem.Source => {
  const [name, shortName, teacher, room] = subjects[subject];
  const [start, end] = periods[period] ?? [0, 0];

  return {
    id,
    courseId: courseId(id),
    course: shortName,
    subject: Option.some({ name, shortName }),
    date,
    start,
    end,
    teacherIds: [teacherId(teacher)],
    roomIds: [roomId(room)],
    status: "Regular",
    ...change,
  };
};

// The week's other lessons would give Wednesday a free period after Englisch, which the wave leaves
// out for room. Thursday's first is what the evening looks ahead to.
const plan: Timetable.Plan<AgendaItem.Source> = {
  lessons: [
    lesson("ma", "Mathe", 0),
    lesson("de", "Deutsch", 1),
    lesson("en", "Englisch", 2, {
      teacherIds: [teacherId("Wendt")],
      status: "Changed",
      change: { kind: "Substitution", previousTeacherIds: [teacherId("Oka")], previousRoomIds: [] },
    }),
    lesson("bi", "Bio", 4, {
      status: "Cancelled",
      change: { kind: "Cancelled", previousTeacherIds: [], previousRoomIds: [] },
    }),
    lesson("de", "Deutsch", 0, { id: "tomorrow", date: CivilTime.addDays(date, 1) }),
  ],
  closures: [],
  coveredUntil: term.dates.end,
};

const dayAt = (time: number) => {
  const moment = { date, time };

  return DayLine.day(plan, Timetable.shown(plan, moment), names, moment, []);
};

/** Today on the Übersicht's wave: at {@link clock}, and before school at {@link morningClock}. */
export const today = dayAt(now.time);
export const morning = dayAt(at(7, 32));

const hours = { start: at(8, 0), end: at(16, 45), labels: periods.map(([start]) => start) };

export const weeks: ReadonlyArray<Week> = [
  {
    number: 43,
    kind: "A-Woche",
    dates: "19. bis 23. Oktober",
    grid: {
      days: days(19),
      hours: undefined,
      cells: [],
      spans: [
        {
          kind: "closure",
          from: 0,
          to: 4,
          name: "Herbstferien",
          until: "bis 24. Oktober",
          art: "sun",
        },
      ],
    },
  },
  {
    number: 44,
    kind: "B-Woche",
    dates: "26. bis 30. Oktober",
    grid: {
      days: days(26, now.day),
      hours,
      cells: [
        ...cells(0, ["Mathe", "Englisch", "Deutsch", "Gesch.", "Seminar"], true),
        ...cells(1, ["Bio", "Chemie", "PoWi", "Sport", null], true),
        ...cells(2, ["Mathe", "Deutsch", "Englisch", null, "Bio"], true, {
          2: { teacher: { now: "Wendt", was: "Oka" }, note: "Vertretung" },
          4: { off: "Entfall" },
        }),
        ...cells(3, ["Deutsch", "Spanisch", "Chemie", "Bio", null], true, {
          1: { room: { now: "2.01", was: "1.15" }, note: "Raumänderung" },
        }),
        ...cells(4, ["Englisch", "Mathe", "Gesch.", "PoWi", null], true, {
          1: { exam: "Klausur" },
        }),
      ],
      spans: [],
      now,
    },
  },
  {
    number: 45,
    kind: "A-Woche",
    dates: "2. bis 6. November",
    grid: {
      days: days(2),
      hours,
      cells: [
        ...cells(0, ["Mathe", "Englisch", "Deutsch", "Spanisch", null], false),
        ...cells(1, ["Bio", "Chemie", "PoWi", "Sport", "Seminar"], false),
        ...cells(2, ["Mathe", "Deutsch", "Englisch", "Gesch.", null], false),
        ...cells(3, ["Deutsch", "Spanisch", "Chemie", null, null], false),
        ...cells(4, ["Englisch", "Mathe", "Gesch.", "PoWi", "Sport"], false),
      ],
      spans: [],
    },
  },
];

/** The drifting strip: subject stickers from the app on their course colour. */
export const strip: ReadonlyArray<{
  readonly art: SubjectArt.Name;
  readonly label: string;
  readonly slot: Tokens.SubjectSlot;
}> = [
  { art: "math", label: "Mathe", slot: "blue" },
  { art: "german", label: "Deutsch", slot: "rust" },
  { art: "english", label: "Englisch", slot: "violet" },
  { art: "biology", label: "Biologie", slot: "green" },
  { art: "history", label: "Geschichte", slot: "amber" },
  { art: "computing", label: "Informatik", slot: "indigo" },
  { art: "chemistry", label: "Chemie", slot: "teal" },
  { art: "sport", label: "Sport", slot: "red" },
  { art: "art", label: "Kunst", slot: "magenta" },
  { art: "physics", label: "Physik", slot: "cyan" },
  { art: "music", label: "Musik", slot: "olive" },
  { art: "latin", label: "Latein", slot: "slate" },
  { art: "french", label: "Französisch", slot: "rust" },
  { art: "religion", label: "Religion", slot: "blue" },
];

/** The index in `weeks` of the current week, KW 44. */
export const currentWeek = 1;

/** How long a ticked homework waits for the network, and how long "abgeglichen" stays, in ms. */
export const signalDelays = { back: 2400, settle: 3200 } as const;

/** What the visitor changed on the page. Sections showing the same record read the same state. */
export interface State {
  /** What the Übersicht phone shows: the day, or a course opened from it. */
  readonly todayScreen: "today" | CourseId;
  /** The offline card's homework. Its phone sits in a dead spot until a tick has waited a moment. */
  readonly homework: ReadonlyArray<HomeworkItem.Source>;
  /** One homework id per tick still waiting for the network, as a device's outbox holds commands. */
  readonly outbox: ReadonlyArray<string>;
  /** Ticks whose "abgeglichen" moment hasn't ended yet. */
  readonly unsettled: number;
  readonly signal: "none" | "waiting" | "synced";
  readonly vaultView: "device" | "server";
  /** Index into `weeks` of the week the closing phone shows. */
  readonly week: number;
}

export type Action =
  | { readonly kind: "open"; readonly course: CourseId }
  | { readonly kind: "back" }
  | { readonly kind: "tick"; readonly homework: string }
  | { readonly kind: "synced"; readonly homework: string }
  | { readonly kind: "settled" }
  | { readonly kind: "view"; readonly view: State["vaultView"] }
  | { readonly kind: "week"; readonly week: number };

export const initial: State = {
  todayScreen: "today",
  homework,
  outbox: [],
  unsettled: 0,
  signal: "none",
  vaultView: "device",
  week: currentWeek,
};

export const reduce = (state: State, action: Action): State => {
  switch (action.kind) {
    case "open":
      return { ...state, todayScreen: action.course };
    case "back":
      return { ...state, todayScreen: "today" };
    case "tick":
      return {
        ...state,
        signal: "waiting",
        outbox: [...state.outbox, action.homework],
        unsettled: state.unsettled + 1,
        homework: state.homework.map((item) =>
          item.id === action.homework
            ? { ...item, doneOn: item.doneOn === undefined ? date : undefined, waiting: true }
            : item,
        ),
      };

    case "synced": {
      const sent = state.outbox.indexOf(action.homework);
      const outbox = state.outbox.filter((_, index) => index !== sent);

      return {
        ...state,
        signal: outbox.length === 0 ? "synced" : "waiting",
        outbox,
        homework: state.homework.map((item) => ({ ...item, waiting: outbox.includes(item.id) })),
      };
    }

    case "settled": {
      const unsettled = state.unsettled - 1;

      return {
        ...state,
        unsettled,
        signal: unsettled === 0 && state.signal === "synced" ? "none" : state.signal,
      };
    }

    case "view":
      return { ...state, vaultView: action.view };
    case "week":
      return weeks[action.week] === undefined ? state : { ...state, week: action.week };
  }
};

/**
 * The landing page's demo state, held by the page and handed to its sections. It starts the same
 * on every visit and is gone on reload: nothing here outlives the page.
 */
export const useDemo = () => useReducer(reduce, initial);

export type Dispatch = ReturnType<typeof useDemo>[1];
