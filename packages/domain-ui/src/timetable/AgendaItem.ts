/**
 * A day's lessons as the list at large text shows them, with the words around them: the hero's line,
 * a change's note, the free periods, what a closure says, and the Stand; and one lesson as its sheet
 * shows it. All of it comes from rows through `Timetable`, the landing page's demo day too.
 */
import {
  CivilDate,
  type CivilTime,
  DateText,
  HomeworkDates,
  type School,
  type Subject,
  Timetable,
} from "@stu/core";
import * as Option from "effect/Option";
import * as PlainDateFns from "temporal-polyfill/fns/PlainDate";

import { ExamLine } from "../exam/ExamLine.ts";
import { SubjectMark } from "../subject/SubjectMark.ts";

export * as AgendaItem from "./AgendaItem.ts";

/** "Raum A101", never broken between the two, but "Sporthalle", which says itself what it is. */
export const roomName = (name: string) => (/\d/u.test(name) ? `Raum\u00A0${name}` : name);

/** A teacher or a room, with what it was before a change. */
export interface Named {
  /** "Vogt", or "" when the change left none. */
  readonly now: string;
  /** "Brandt", struck through beside `now`. */
  readonly was?: string | undefined;
}

export type Phase = "past" | "now" | "later";

export type Item = Lesson | { readonly kind: "free"; readonly id: string; readonly time: string };

export interface Lesson {
  readonly kind: "lesson";
  readonly id: string;
  /** "8:00 bis 9:30" */
  readonly time: string;
  readonly subject: string;
  readonly mark: SubjectMark.Mark;
  readonly teacher?: Named | undefined;
  readonly room?: Named | undefined;
  readonly phase: Phase;
  /** On the lesson running now: "Noch 50 Minuten". */
  readonly remaining?: string | undefined;
  /** The yellow note of a change: "Vertretung", "Raumänderung", or "Aufgaben" for a lesson that is off. */
  readonly note?: string | undefined;
  /** The name is struck through, with this beside it: "Entfall", "Freisetzung". */
  readonly off?: string | undefined;
  /** "Hausaufgabe offen": the course has open homework due that day, and the lesson is ahead. */
  readonly homework?: boolean | undefined;
  /** The exam written in it, by the school's name for its kind: "Klausur Sek2". */
  readonly exam?: string | undefined;
}

/** A message in place of the rows, such as when school resumes after the holidays. */
export interface Notice {
  readonly title?: string | undefined;
  readonly lines: ReadonlyArray<string>;
}

/** What the Übersicht shows of the timetable. */
export interface Agenda {
  /**
   * The hero's line under the greeting: "Das steht heute an:". `undefined` in a closure, which the
   * card names.
   */
  readonly heading: string | undefined;
  /** `undefined` hides the card, as at a school without a timetable. */
  readonly card: { readonly items: ReadonlyArray<Item>; readonly notice?: Notice } | undefined;
}

/** A lesson row with its course as the device names it, and the exam written in it. */
export interface Source extends Timetable.Timed {
  readonly id: string;
  readonly course: string;
  readonly subject: Option.Option<Pick<Subject.Row, "name" | "shortName">>;
}

/** Teachers' and rooms' names by id: a teacher's `displayName`, else the short name. */
export interface Names {
  readonly teachers: ReadonlyMap<string, string>;
  readonly rooms: ReadonlyMap<string, string>;
}

const notes: Readonly<Record<Timetable.NoteKind, string>> = {
  Substitution: "Vertretung",
  Unfilled: "Vertretung offen",
  Supervised: "Betreuung",
  RoomChange: "Raumänderung",
  Moved: "Verlegt",
  Added: "Extra",
  Other: "Geändert",
};

const offs = { Cancelled: "Entfall", Released: "Freisetzung" };

const shorts = new Map([
  [notes.Substitution, "Vertr."],
  [notes.Unfilled, "Vertr.?"],
  [notes.Supervised, "Aufsicht"],
  [offs.Released, "Frei"],
]);

/** A change's word for the narrow columns of a phone's week. */
export const shortChange = (word: string) => shorts.get(word) ?? word;

/** What a change is called on the lesson, as the note or beside the struck name. */
export const changeText = Timetable.Change.$match({
  Off: ({ kind }) => offs[kind],
  Note: ({ kind, text }) => text ?? notes[kind],
});

const named = (
  ids: ReadonlyArray<string>,
  previous: ReadonlyArray<string>,
  names: ReadonlyMap<string, string>,
): Named | undefined => {
  const list = (each: ReadonlyArray<string>) =>
    each.flatMap((id) => Option.toArray(Option.fromNullishOr(names.get(id)))).join(", ");

  const now = list(ids);
  const was = list(previous);

  if (now === "" && was === "") return undefined;

  return was === "" ? { now } : { now, was };
};

const phases: Readonly<Record<Timetable.Phase, Phase>> = {
  Over: "past",
  Running: "now",
  Later: "later",
};

/** "Noch 50 Minuten", "Noch 1 Minute" */
const remaining = (minutes: number) =>
  `Noch ${String(minutes)} ${minutes === 1 ? "Minute" : "Minuten"}`;

/** What a lesson's row and its sheet both show: subject, teacher, room, and its change. */
const facts = (source: Source, names: Names) => {
  const change = Timetable.change(source);

  return {
    id: source.id,
    ...SubjectMark.named(source.course, source.subject),
    teacher: named(source.teacherIds, source.change?.previousTeacherIds ?? [], names.teachers),
    room: named(source.roomIds, source.change?.previousRoomIds ?? [], names.rooms),
    /** The change that gets a note, which each view words. */
    note: Option.filter(change, Timetable.Change.$is("Note")),
    off: Option.getOrUndefined(
      Option.filter(change, Timetable.Change.$is("Off")).pipe(Option.map(changeText)),
    ),
    exam: source.exam === undefined ? undefined : ExamLine.name(source.exam),
  };
};

/**
 * One lesson's row at `now`, with the notebook's `homework` as the device can read it: none while
 * the notebook is locked.
 */
export const lesson = (
  source: Source,
  names: Names,
  now: CivilTime.Moment,
  homework: ReadonlyArray<HomeworkDates.OfCourse>,
): Lesson => {
  const phase = Timetable.phase(source, now);
  const shared = facts(source, names);

  return {
    kind: "lesson",
    ...shared,
    time: DateText.range(source.start, source.end),
    phase: phases[phase],
    remaining: phase === "Running" ? remaining(Timetable.minutesLeft(source, now)) : undefined,
    // Its exam's pill says the same as a school's "Klausur".
    note:
      Option.getOrUndefined(Option.map(shared.note, changeText)) ??
      (source.exam === undefined ? Timetable.asks(source) : undefined),
    homework: phase !== "Over" && HomeworkDates.isOpenFor(homework, source.courseId, source.date),
  };
};

/** One lesson as its sheet shows it. */
export interface Detail {
  readonly id: string;
  readonly subject: string;
  readonly mark: SubjectMark.Mark;
  /** "Mittwoch, 18. November" */
  readonly day: string;
  /** "9:50 bis 11:20" */
  readonly hours: string;
  readonly teacher?: Named | undefined;
  readonly room?: Named | undefined;
  /** The yellow note with what it changed: "Vertretung". What it replaced stands struck beside the new. */
  readonly note?: string | undefined;
  /** The name is struck through, with this beside it: "Entfall", "Freisetzung". */
  readonly off?: string | undefined;
  /** The school's stock phrase about the change, where the note doesn't say it already. */
  readonly phrase?: string | undefined;
  /** Where to read what the school wrote beside it and the import may not show (`hasOtherText`). */
  readonly elsewhere?: string | undefined;
  /** The exam written in it, with its time where that isn't the lesson's: "Klausur Sek2, 9:50 bis 10:35". */
  readonly exam?: string | undefined;
  /** Under "Hausaufgabe eintragen": "Fällig zur nächsten Stunde: Fr, 20.11., 8:00". */
  readonly due: string;
}

/** One lesson's sheet, with the course's `next` lesson (`Timetable.nextLesson`), today being `today`. */
export const detail = (
  source: Source,
  names: Names,
  next: Option.Option<Pick<Timetable.Timed, "date" | "start">>,
  today: CivilTime.PlainDate,
): Detail => {
  const shared = facts(source, names);
  const { off } = shared;
  const phrase = source.change?.text;

  const note = Option.getOrUndefined(Option.map(shared.note, changeText));

  return {
    ...shared,
    day: DateText.full(source.date, today),
    hours: DateText.range(source.start, source.end),
    note,
    exam:
      source.exam === undefined
        ? undefined
        : source.exam.start === source.start && source.exam.end === source.end
          ? ExamLine.name(source.exam)
          : `${ExamLine.name(source.exam)}, ${DateText.range(source.exam.start, source.exam.end)}`,
    // Not where the change's own word says it already, as `Other` does.
    phrase: phrase === (off ?? note) ? undefined : phrase,
    elsewhere:
      source.hasOtherText === true
        ? "Deine Schule hat etwas dazugeschrieben. Du findest es in WebUntis."
        : undefined,
    due: Option.match(next, {
      onNone: () => "Die nächste Stunde steht noch nicht im Plan.",
      onSome: (lesson) =>
        `Fällig zur nächsten Stunde: ${DateText.short(lesson.date, today)}, ${DateText.time(lesson.start)}`,
    }),
  };
};

/** The rows of a day (`Timetable.day`) at `now`, with the notebook's `homework` as `lesson` takes it. */
export const items = (
  rows: ReadonlyArray<Timetable.Row<Source>>,
  names: Names,
  now: CivilTime.Moment,
  homework: ReadonlyArray<HomeworkDates.OfCourse>,
): ReadonlyArray<Item> =>
  rows.map(
    Timetable.Row.$match({
      Lesson: ({ lesson: each }) => lesson(each, names, now, homework),
      Free: ({ start, end }): Item => ({
        kind: "free",
        id: `free-${String(start)}`,
        time: DateText.range(start, end),
      }),
    }),
  );

/** "heute", "morgen", "Montag" within the week, else "Mo, 11.1.". */
export const dayWord = (date: CivilTime.PlainDate, today: CivilTime.PlainDate) => {
  const days = PlainDateFns.diffDays(today, date);

  if (days === 0) return "heute";

  if (days === 1) return "morgen";

  return days < 7 ? DateText.weekday(date) : DateText.short(date, today);
};

/** "am Montag", but "heute" and "morgen" alone. */
const onDay = (date: CivilTime.PlainDate, today: CivilTime.PlainDate) => {
  const word = dayWord(date, today);

  return word === "heute" || word === "morgen" ? word : `am ${word}`;
};

/** Where a lesson is, which nobody says of the exam in one that is off. */
export const held = ({ off, room }: Pick<Lesson, "off" | "room">) =>
  off === undefined ? (room?.now ?? "") : "";

/** A lesson ahead in a sentence: "Biologie, Raum NW3", or "Mathematik, Klausur", so nobody misses it. */
export const toCome = (ahead: Pick<Lesson, "subject" | "exam" | "off" | "room">) => {
  if (ahead.exam !== undefined) return `${ahead.subject}, ${ExamLine.short(ahead.exam)}`;

  const room = held(ahead);

  return room === "" ? ahead.subject : `${ahead.subject}, ${roomName(room)}`;
};

/**
 * "Für Montag steht hier noch nichts." The import reads four weeks ahead, so a later day says nothing
 * about what the school has published.
 */
export const unpublished = (day: string): Notice => ({
  lines: [`Für ${day} steht hier noch nichts.`],
});

/** What the Übersicht shows of what `Timetable.shown` picked, at `now`, with `lesson`'s homework. */
export const agenda = (
  shown: Timetable.Shown<Source>,
  names: Names,
  now: CivilTime.Moment,
  homework: ReadonlyArray<HomeworkDates.OfCourse>,
): Agenda =>
  Timetable.Shown.$match(shown, {
    Day: ({ date, rows }) => ({
      heading: `Das steht ${onDay(date, now.date)} an:`,
      card: { items: items(rows, names, now, homework) },
    }),
    Unpublished: ({ date }) => ({
      heading: `Das steht ${onDay(date, now.date)} an:`,
      card: { items: [], notice: unpublished(dayWord(date, now.date)) },
    }),
    Closed: ({ name, until, resumes, first, opens }) => {
      const title =
        CivilDate.order(until, now.date) > 0 ? `${name} bis ${DateText.long(until)}` : name;

      const back =
        PlainDateFns.diffDays(now.date, resumes) === 1 ? "morgen" : `am ${DateText.long(resumes)}`;

      const firstLesson = Option.map(
        first,
        (each) =>
          `Um ${DateText.time(each.start)} ${opens ? "mit " : ""}${toCome(lesson(each, names, now, []))}.`,
      );

      return {
        heading: undefined,
        card: {
          items: [],
          notice: { title, lines: [`Weiter geht’s ${back}.`, ...Option.toArray(firstLesson)] },
        },
      };
    },
    None: () => ({ heading: DateText.long(now.date), card: undefined }),
    Unsure: ({ date }) => ({ heading: DateText.long(date), card: { items: [] } }),
  });

export const lastCoursesLine = "Noch mit deinen bisherigen Kursen.";

/** For a Halbjahr that offers none of the last courses. */
export const noCoursesLine = "Fürs neue Halbjahr hast du noch keine Kurse gewählt.";

/** For courses chosen offline, whose lessons the server hasn't granted yet. */
export const awaited = (subjects: ReadonlyArray<string>) =>
  `Die Stunden von ${[subjects.slice(0, -1).join(", "), ...subjects.slice(-1)]
    .filter((part) => part !== "")
    .join(" und ")} fehlen hier noch. Dafür muss dein Gerät einmal online sein.`;

/** What a Halbjahr's days say about the courses they are shown with, such as {@link lastCoursesLine}. */
export interface CourseNote {
  readonly dates: CivilTime.DateRange;
  readonly text: string;
  /** It says why a day has no lesson, so it stands under one not in the plan too. */
  readonly explains?: boolean;
  /** It names lessons on their way, so it stands where a day or the next one is withheld for them. */
  readonly awaits?: boolean;
  /** The Halbjahr an answer is missing for: the line is the way to its courses. */
  readonly answers?: string;
}

/** The line a day or a week shows of them. */
export type CourseLine = Pick<CourseNote, "text" | "answers">;

/** What a press on the line does, or nothing where it only informs. */
export const opens = (
  { answers }: CourseLine,
  onAnswer: ((termId: string) => void) | undefined,
): (() => void) | undefined =>
  answers === undefined || onAnswer === undefined ? undefined : () => onAnswer(answers);

/** The first of `notes` that holds for one of `dates`. */
export const lastCourses = (
  dates: ReadonlyArray<CivilTime.PlainDate>,
  notes: ReadonlyArray<CourseNote>,
): CourseLine | undefined =>
  notes.find((note) => dates.some((date) => CivilDate.contains(note.dates, date)));

/**
 * {@link lastCourses} for the day whose lessons the Übersicht names, after the holidays too. Where it names
 * none, only a note that says why holds: with lessons on their way while others are here.
 */
export const lastCoursesOf = (
  shown: Timetable.Shown<Source>,
  notes: ReadonlyArray<CourseNote>,
): CourseLine | undefined =>
  Timetable.Shown.$match(shown, {
    Day: ({ date }) => lastCourses([date], notes),
    Closed: ({ resumes, first }) =>
      lastCourses([resumes], Option.isSome(first) ? notes : notes.filter(({ awaits }) => awaits)),
    Unpublished: ({ date }) =>
      lastCourses(
        [date],
        notes.filter(({ explains }) => explains),
      ),
    None: () => undefined,
    Unsure: ({ date, next }) =>
      lastCourses(
        [date, ...Option.toArray(next)],
        notes.filter(({ explains, awaits }) => explains || (awaits && Option.isSome(next))),
      ),
  });

/** How old the plan is, in the card's foot, once there is a reason to say it (`Timetable.age`). */
export interface Stand {
  /** "Stand: heute, 7:40" */
  readonly title: string;
  readonly hint: string;
}

const clockBehind: Stand = {
  title: "Die Uhr deines Geräts geht nach",
  hint: "Vielleicht siehst du den falschen Tag. Stell die Uhr in den Einstellungen richtig.",
};

/** The Stand for a card's foot at `now`, of a plan the import last read at `observedAt`. */
export const staleStand = (
  observedAt: Option.Option<number>,
  now: School.Now,
  offline: boolean,
): Stand | undefined =>
  Option.flatMap(observedAt, (read) => Timetable.age(read, now)).pipe(
    Option.map(
      Timetable.Age.$match({
        Old: ({ read }) => stand(read, now.date, offline),
        ClockBehind: () => clockBehind,
      }),
    ),
    Option.getOrUndefined,
  );

/** The Stand read at `read`, today being `today`, and whether the device is offline. */
export const stand = (
  read: CivilTime.Moment,
  today: CivilTime.PlainDate,
  offline: boolean,
): Stand => {
  const days = PlainDateFns.diffDays(read.date, today);
  const day = days === 0 ? "heute" : days === 1 ? "gestern" : DateText.short(read.date, today);

  return {
    title: `Stand: ${day}, ${DateText.time(read.time)}`,
    hint: offline
      ? "Neuere Vertretungen siehst du erst, wenn du wieder online bist."
      : "Neuere Vertretungen fehlen vielleicht.",
  };
};
