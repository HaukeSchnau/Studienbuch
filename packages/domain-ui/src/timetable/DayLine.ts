/**
 * A school day as the Übersicht's wave shows it: what stands on the wave in order of time, where now
 * is on it, and the words above it, for now and for each part of the day the finger can reach. The
 * same day as a list is `AgendaItem.agenda`.
 */
import { CivilDate, type CivilTime, DateText, type HomeworkDates, Timetable } from "@stu/core";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as PlainDateFns from "temporal-polyfill/fns/PlainDate";

import { ExamLine } from "../exam/ExamLine.ts";
import { SubjectMark } from "../subject/SubjectMark.ts";
import { AgendaItem } from "./AgendaItem.ts";
import { HolidayArt } from "./HolidayArt.ts";

export * as DayLine from "./DayLine.ts";

/** A lesson with its place in time and its subject as a narrow label writes it: "Mathe". */
export interface Lesson extends AgendaItem.Lesson {
  readonly start: number;
  readonly end: number;
  readonly short: string;
  /** When its exam starts, where that is before the lesson: `startOf`. */
  readonly from?: number | undefined;
}

/** What stands on the wave: a lesson, or a free period between two. */
export type Stop =
  | Lesson
  | {
      readonly kind: "free";
      readonly id: string;
      readonly start: number;
      readonly end: number;
      readonly over: boolean;
    };

/** A piece of a line of words, struck through where a change replaced it. */
export interface Piece {
  readonly text: string;
  readonly struck?: boolean;
}

/** The words above the wave. */
export interface Words {
  /** "Jetzt, noch 56 Minuten" */
  readonly kicker?: string | undefined;
  /** "Mathematik" */
  readonly title: string;
  /** The lesson in the title doesn't take place, so the title is struck through. */
  readonly off?: boolean;
  /** "Brandt Voss, Raum A101", the first of them struck. */
  readonly line: ReadonlyArray<Piece>;
}

/** A part of the wave, from the end of the one before it. */
export interface Part {
  /** Where it ends, as a share of the wave from 0 to 1. */
  readonly to: number;
  readonly words: Words;
  /**
   * The stop it belongs to, as an index into `stops`, or the day of the holidays. A break or the
   * day's end has none.
   */
  readonly stop?: number | undefined;
}

/** What stands on the wave at one of the holidays' days: a sticker, or the first lesson's own. */
export type Sign = "tree" | "rocket" | "snowman" | "calendar" | SubjectMark.Mark;

/** The holidays as a wave: from today to the first lesson, with the days worth a name between. */
export interface Holidays {
  /** Snow, firs and a sled. Other holidays have the sun. */
  readonly winter: boolean;
  readonly signs: ReadonlyArray<{
    /** "Heute", "Silvester", "Schule" */
    readonly name: string;
    /** "24.", "11. Januar" */
    readonly date: string;
    /** "11.1.", where the date doesn't fit. */
    readonly brief?: string;
    readonly sign: Sign | undefined;
  }>;
  /** Where each day is, as a share of the wave: a key goes from one to the next. */
  readonly days: ReadonlyArray<number>;
}

/** The sun on days off, the school bag where there is no plan. */
export type Alone = "sun" | "bag";

/** Every lesson of today is off, or those with these ids are, before the first that takes place. */
export type News = "off" | { readonly missed: ReadonlyArray<string> };

export interface Day {
  readonly stops: ReadonlyArray<Stop>;
  /** Left to right, over the whole wave. */
  readonly parts: ReadonlyArray<Part>;
  /** Where the marker rests, as a share of the wave: at now, or before another day's first lesson. */
  readonly at: number;
  /** The words while the marker rests. */
  readonly rest: Words;
  /** On a day in the holidays, whose `parts` are the days up to the first lesson. */
  readonly holidays?: Holidays | undefined;
  /** What stands on the wave of a day without lessons. */
  readonly alone?: Alone | undefined;
  /** "Morgen", "Montag": whose lessons these are, on any day but today. */
  readonly other?: string | undefined;
  /** What the wave celebrates. */
  readonly news?: News | undefined;
}

/** A line's pieces as one text. */
export const written = (line: Words["line"]) => line.map((piece) => piece.text).join(" ");

/** What a screen reader says for the words: without what a change replaced. */
export const spoken = ({ kicker, title, line }: Words) =>
  [kicker, title, written(line.filter((piece) => piece.struck !== true))]
    .filter(Boolean)
    .join(", ");

const minute = 60_000;

const midnight = 24 * 60 * minute;

export const roomName = AgendaItem.roomName;

/** A teacher or a room in a line of words, with the one it replaced struck before it. */
const pieces = (named: AgendaItem.Named | undefined, write = (name: string) => name) =>
  named === undefined
    ? []
    : [
        ...(named.was === undefined ? [] : [{ text: named.was, struck: true }]),
        ...(named.now === "" ? [] : [{ text: write(named.now) }]),
      ];

/** "Brandt Voss, Raum A101" */
const who = ({ teacher, room, off, note }: Lesson): ReadonlyArray<Piece> => {
  if (off !== undefined) return [{ text: [off, note].filter(Boolean).join(", ") }];

  const taught = pieces(teacher);
  const places = pieces(room, roomName);

  // No comma after a teacher who is only struck, as it would be struck too.
  return [
    ...taught.map((piece, index) =>
      places.length > 0 && index === taught.length - 1 && !("struck" in piece)
        ? { text: `${piece.text},` }
        : piece,
    ),
    ...places,
  ];
};

/** "heute" as "Heute", at the start of a line. */
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * How far a lesson's time reaches to each side of its sticker, as a share of the wave of `count`
 * stops. What is left of its slot is the break. A day of one or two keeps the marker near them.
 */
const reach = (count: number) => Math.min(0.34 / count, 0.17);

/** A gap shorter than this gets no part of its own: the lessons meet in its middle. */
const shortest = 10 * minute;

const mean = (values: ReadonlyArray<number>) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

/**
 * Where `time` is on the wave of `stops`: at the lesson that runs, as far across it as it has got, and
 * between two of them in a break. Lessons at the same time share the marker, which then stands in the
 * middle between them, and one that is off gives way to one that takes place.
 */
export const place = (stops: ReadonlyArray<Stop>, time: number) => {
  if (stops.length === 0) return 0;

  const half = reach(stops.length);

  const all = stops.map((stop, index) => {
    const middle = (index + 0.5) / stops.length;

    return { stop, from: middle - half, to: middle + half };
  });

  const here = all.filter(({ stop }) => stop.start <= time && time < stop.end);
  const taking = here.filter(({ stop }) => takesPlace(stop));

  const [now, ...beside] = taking.length > 0 ? taking : here;

  // In the middle between lessons at the same time, so each is as large as the others.
  if (now !== undefined && beside.length > 0) {
    return mean([now, ...beside].map(({ from, to }) => (from + to) / 2));
  }

  if (now !== undefined) {
    const { stop, from, to } = now;

    return from + ((to - from) * (time - stop.start)) / (stop.end - stop.start);
  }

  // A break runs from the last sticker that is over to the next one's, whichever of them ended last.
  const over = all.filter(({ stop }) => stop.end <= time);
  const coming = all.filter(({ stop }) => stop.start > time);
  const ended = Math.max(...over.map(({ stop }) => stop.end));
  const starts = Math.min(...coming.map(({ stop }) => stop.start));

  const before =
    over.length > 0
      ? { time: ended, at: Math.max(...over.map(({ to }) => to)) }
      : { time: starts - 10 * minute, at: 0 };

  const after =
    coming.length > 0
      ? { time: starts, at: Math.min(...coming.map(({ from }) => from)) }
      : { time: ended + 25 * minute, at: 1 };

  const share = (time - before.time) / (after.time - before.time);

  return before.at + (after.at - before.at) * Math.min(1, Math.max(0, share));
};

/** When the student has to be there. */
export const startOf = ({ from, start }: Pick<Lesson, "from" | "start">) => from ?? start;

/** What a break says: until when, and what comes then. */
const pause = (next: Lesson): Words => ({
  kicker: `Pause bis ${DateText.time(startOf(next))}`,
  title: "Durchatmen",
  line: [{ text: `Dann ${AgendaItem.toCome(next)}` }],
});

/** A free period, or a lesson that doesn't take place, up to `end` or the `next` lesson. */
const free = (title: string, end: number, next: Lesson | undefined): Words => ({
  kicker: `Bis ${DateText.time(next === undefined ? end : startOf(next))}`,
  title,
  line: next === undefined ? [] : [{ text: `Dann ${AgendaItem.toCome(next)}` }],
});

/** A lesson the student goes to: one that is off, too, while its exam is written. */
const takesPlace = (stop: Stop): stop is Lesson =>
  stop.kind === "lesson" && (stop.off === undefined || stop.exam !== undefined);

const lessonOf = (stop: Stop): ReadonlyArray<Lesson> => (takesPlace(stop) ? [stop] : []);

/** The first of `lessons`, and of those that start together the one with an exam. */
const firstOf = (lessons: ReadonlyArray<Lesson>) => {
  const [first] = lessons;

  return lessons.find(({ start, exam }) => start === first?.start && exam !== undefined) ?? first;
};

/** The first lesson from `time` on that takes place. */
const nextFrom = (stops: ReadonlyArray<Stop>, time: number) =>
  firstOf(stops.flatMap(lessonOf).filter((lesson) => lesson.start >= time));

/**
 * "Morgen um 8:00 Chemie, Raum NW2", or that the school hasn't published the day. Nothing while an
 * earlier lesson may be missing.
 */
const ahead = (
  plan: Timetable.Plan<AgendaItem.Source>,
  shown: Timetable.Shown<AgendaItem.Source>,
  names: AgendaItem.Names,
  now: CivilTime.Moment,
): Words["line"] => {
  if (shown._tag === "Unpublished") {
    return AgendaItem.unpublished(AgendaItem.dayWord(shown.date, now.date)).lines.map((text) => ({
      text,
    }));
  }

  if (shown._tag !== "Day" || Timetable.mayMiss(plan, now.date, shown.date)) return [];

  const first = nextFrom(stopsOf(shown.rows, shown.date, names, now, []), 0);

  return first === undefined || !isStart(plan, first, shown.date)
    ? []
    : [
        {
          text: `${capital(AgendaItem.dayWord(shown.date, now.date))} um ${DateText.time(startOf(first))} ${AgendaItem.toCome(first)}`,
        },
      ];
};

/** A lesson's own words at `now`: "Um 11:40", "War um 8:00", or the minutes it still has. */
const lessonWords = (
  lesson: Lesson,
  now: CivilTime.Moment,
  /** "Um", or "Morgen um" on another day. */
  um: string,
): Words => {
  const exam = lesson.exam === undefined ? undefined : ExamLine.short(lesson.exam);

  if (lesson.phase === "now") {
    return {
      kicker: `${exam ?? "Jetzt"}, ${left([lesson], now)}`,
      title: lesson.subject,
      line: lesson.off === undefined ? who(lesson) : [],
    };
  }

  return {
    kicker: [
      `${lesson.phase === "past" ? "War um" : um} ${DateText.time(startOf(lesson))}`,
      ...(exam === undefined ? [] : [exam]),
    ].join(", "),
    title: lesson.subject,
    off: lesson.off !== undefined,
    line: who(lesson),
  };
};

/** "noch 56 Minuten", until the first of the running lessons ends. */
const left = (running: ReadonlyArray<Lesson>, now: CivilTime.Moment) => {
  const minutes = Math.min(...running.map((lesson) => Timetable.minutesLeft(lesson, now)));

  return `noch ${String(minutes)} ${minutes === 1 ? "Minute" : "Minuten"}`;
};

/** The day by its name alone, where nothing says whether it is free or over. */
const nameOnly = (date: CivilTime.PlainDate, line: Words["line"]): Words => ({
  kicker: DateText.longDayMonth(date),
  title: DateText.weekday(date),
  line,
});

/**
 * The words where `date` {@link Timetable.mayHide} a lesson: "Um 9:50 Mathematik, Raum A101" says when
 * the `next` one is, not that the day starts or a break ends with it. One still on its way
 * (`Timetable.mayMiss`) is chosen and soon here, so until then the day names none.
 */
const known = (
  plan: Timetable.Plan<AgendaItem.Source>,
  date: CivilTime.PlainDate,
  next: Lesson | undefined,
): Words =>
  nameOnly(
    date,
    next === undefined || Timetable.mayMiss(plan, date, date)
      ? []
      : [{ text: `Um ${DateText.time(startOf(next))} ${AgendaItem.toCome(next)}` }],
  );

/** "Chemie fällt aus", "Chemie und Englisch fallen aus" */
const missing = (missed: ReadonlyArray<Lesson>) => {
  const [one, ...more] = Arr.dedupeWith(missed, (a, b) => a.subject === b.subject);

  if (one === undefined) return "";

  if (more.length === 0) return `${one.subject} fällt aus`;

  const names = [one, ...more].map(({ subject }) => subject);

  return `${names.slice(0, -1).join(", ")} und ${names.at(-1) ?? ""} fallen\u00A0aus`;
};

/** The ids of the lessons a late start misses. */
const missedIn = (news: Option.Option<Timetable.News<AgendaItem.Source>>) =>
  Option.match(news, {
    onNone: () => [],
    onSome: (each) => (each._tag === "Late" ? each.missed.map(({ id }) => id) : []),
  });

/**
 * The words for good news of today: all day for a day off, whose line looks ahead to `next`, and before
 * the first lesson for a late start.
 */
const newsWords = (
  news: Timetable.News<AgendaItem.Source>,
  stops: ReadonlyArray<Stop>,
  now: CivilTime.Moment,
  next: () => Words["line"],
): Option.Option<Words> => {
  if (news._tag === "Off") {
    return Option.some({
      kicker: DateText.long(now.date),
      title: "Alles fällt aus!",
      line: next(),
    });
  }

  const taught = stops.flatMap(lessonOf);
  const first = firstOf(taught);
  const ids = new Set(news.missed.map(({ id }) => id));

  // A subject that still comes today isn't off, such as one half of its double period.
  const missed = stops.flatMap((stop) =>
    stop.kind === "lesson" &&
    ids.has(stop.id) &&
    !taught.some(({ subject }) => subject === stop.subject)
      ? [stop]
      : [],
  );

  // A Klausur is named before what is off, so nobody reads over it.
  const namesFirst = missed.length === 0 || first?.exam !== undefined;

  return first === undefined || now.time >= startOf(first)
    ? Option.none()
    : Option.some({
        kicker: `Los geht’s um ${DateText.time(startOf(first))}`,
        title: "Ausschlafen!",
        line: [{ text: namesFirst ? `Mit ${AgendaItem.toCome(first)}` : missing(missed) }],
      });
};

/** The words at `now` on the day itself. */
const during = (
  plan: Timetable.Plan<AgendaItem.Source>,
  stops: ReadonlyArray<Stop>,
  now: CivilTime.Moment,
): Words => {
  const lessons = stops.flatMap(lessonOf);
  const running = lessons.filter((lesson) => lesson.phase === "now");
  const [one, two] = running;

  if (one !== undefined) {
    return two === undefined
      ? lessonWords(one, now, "Um")
      : {
          kicker: `Jetzt, ${left(running, now)}`,
          title: running.map(({ short }) => short).join(" und "),
          line: [
            {
              text: running
                .map((lesson) => [lesson.short, AgendaItem.held(lesson)].filter(Boolean).join(": "))
                .join(", "),
            },
          ],
        };
  }

  const first = firstOf(lessons);
  const next = nextFrom(stops, now.time);

  if (Timetable.mayHide(plan, now.date)) return known(plan, now.date, next);

  if (first === undefined) return nameOnly(now.date, []);

  if (first === next) return morning(plan, now.date, first);

  const here = stops.find((stop) => stop.start <= now.time && now.time < stop.end);

  if (here !== undefined) {
    return free(here.kind === "free" ? "Freistunde" : `${here.short} fällt aus`, here.end, next);
  }

  return next === undefined ? { title: "Durchatmen", line: [] } : pause(next);
};

/** Whether `date` starts with its `first` lesson, and not with an exam that begins before its lesson. */
const isStart = (
  plan: Timetable.Plan<AgendaItem.Source>,
  first: Lesson,
  date: CivilTime.PlainDate,
) => !Timetable.examsOn(plan, date).some((exam) => exam.start < startOf(first));

const morning = (
  plan: Timetable.Plan<AgendaItem.Source>,
  date: CivilTime.PlainDate,
  first: Lesson,
): Words =>
  isStart(plan, first, date)
    ? {
        kicker: `Los geht’s um ${DateText.time(startOf(first))}`,
        title: "Guten Morgen",
        line: [{ text: `Mit ${AgendaItem.toCome(first)}` }],
      }
    : nameOnly(date, []);

/**
 * The words once the lessons of `date` are over, or where it has none, and what comes `next` in
 * `line`. It is the weekend once no school day is left before Monday. A day that {@link Timetable.mayHide} a lesson
 * is neither over nor free, and so is one with an exam to come after `time`.
 */
const outside = (
  plan: Timetable.Plan<AgendaItem.Source>,
  { date, time }: CivilTime.Moment,
  next: Timetable.Shown<AgendaItem.Source>,
  line: Words["line"],
): Words => {
  const ends = [
    ...Timetable.takingPlace(plan, { start: date, end: date }),
    ...Timetable.examsOn(plan, date),
  ].map(({ end }) => end);

  if (
    Timetable.mayHide(plan, date) ||
    ends.some((end) => end > time) ||
    (ends.length === 0 && Timetable.asksOn(plan, date))
  ) {
    return nameOnly(date, line);
  }

  const weekday = CivilDate.dayOfWeek(date);

  const tomorrow =
    next._tag === "Day" && CivilDate.order(next.date, CivilDate.addDays(date, 1)) === 0;

  const weekend = weekday > 5 || (weekday === 5 && !tomorrow);

  return ends.length > 0
    ? {
        kicker: `Geschafft um ${DateText.time(Math.max(...ends))}`,
        title: weekend && !tomorrow ? "Wochenende!" : "Feierabend!",
        line,
      }
    : {
        kicker: DateText.long(date),
        title: weekday > 5 ? "Wochenende!" : "Heute frei",
        line,
      };
};

/** The parts of the wave under `stops`: `start` before the first lesson, `end` after the last. */
const partsOf = (
  stops: ReadonlyArray<Stop>,
  now: CivilTime.Moment,
  um: string,
  start: Words,
  end: Words,
  /** Between two lessons, before `next`. */
  between: (next: Lesson) => Words,
): ReadonlyArray<Part> => {
  const slot = 1 / stops.length;
  const edge = slot / 2 - reach(stops.length);
  const all: Array<Part> = [{ to: edge, words: start }];
  // When the last of the lessons so far ends, which a longer one beside it may do later.
  let until = 0;

  for (const [index, stop] of stops.entries()) {
    const after = stops[index + 1];

    until = Math.max(until, stop.end);

    const next = after === undefined ? undefined : nextFrom(stops, until);
    const pauses = after !== undefined && next !== undefined && after.start - until >= shortest;

    all.push({
      to: (index + 1) * slot - (pauses || after === undefined ? edge : 0),
      stop: index,
      words:
        stop.kind === "free"
          ? free("Freistunde", stop.end, nextFrom(stops, stop.start))
          : lessonWords(stop, now, um),
    });

    if (pauses) all.push({ to: (index + 1) * slot + edge, words: between(next) });
  }

  all.push({ to: 1, words: end });

  return all;
};

/** A lesson's phase, in which its exam runs from `from` on, and in one that is off. */
const phaseOf = (
  { exam, change, status, ...lesson }: AgendaItem.Source,
  from: number | undefined,
  names: AgendaItem.Names,
  now: CivilTime.Moment,
) =>
  AgendaItem.lesson(
    exam === undefined
      ? { ...lesson, change, status }
      : { ...lesson, start: from ?? lesson.start, status: "Regular" },
    names,
    now,
    [],
  ).phase;

/** What stands on the wave for the rows of a day, at `now`. */
const stopsOf = (
  rows: ReadonlyArray<Timetable.Row<AgendaItem.Source>>,
  date: CivilTime.PlainDate,
  names: AgendaItem.Names,
  now: CivilTime.Moment,
  homework: ReadonlyArray<HomeworkDates.OfCourse>,
) => {
  // An exam over several lessons starts with the first of them.
  const begun = new Set<string>();

  return rows.map(
    Timetable.Row.$match({
      Lesson: ({ lesson }): Stop => {
        const { exam } = lesson;
        const key = exam === undefined ? undefined : `${exam.courseId} ${String(exam.start)}`;
        const isFirst = key !== undefined && !begun.has(key);

        if (key !== undefined) begun.add(key);

        const from =
          isFirst && exam !== undefined && exam.start < lesson.start ? exam.start : undefined;

        return {
          ...AgendaItem.lesson(lesson, names, now, homework),
          phase: phaseOf(lesson, from, names, now),
          start: lesson.start,
          end: lesson.end,
          from,
          short: Option.match(lesson.subject, {
            onNone: () => lesson.course,
            onSome: SubjectMark.short,
          }),
        };
      },
      Free: ({ start, end }): Stop => ({
        kind: "free",
        id: `free-${String(start)}`,
        start,
        end,
        over: CivilDate.order(date, now.date) === 0 && end <= now.time,
      }),
    }),
  );
};

/** A day whose wave has no lessons: one sticker stands there, so it never lies empty. */
const bare = (rest: Words, alone: Alone): Day => ({
  stops: [],
  parts: [{ to: 1, words: rest }],
  at: 0,
  rest,
  alone,
});

type Closed = Extract<Timetable.Shown<AgendaItem.Source>, { readonly _tag: "Closed" }>;

/** The first lesson after days off: "8:00 Mathematik, Raum A101". */
const firstAfter = ({ first }: Closed, names: AgendaItem.Names, now: CivilTime.Moment) =>
  Option.getOrUndefined(
    Option.map(first, (each) => {
      const lesson = AgendaItem.lesson(each, names, now, []);

      return {
        mark: lesson.mark,
        text: `${DateText.time(each.start)} ${AgendaItem.toCome(lesson)}`,
      };
    }),
  );

/** A single day off, such as Reformationstag. */
const freeDay = (closed: Closed, names: AgendaItem.Names, now: CivilTime.Moment): Day => {
  const { name, resumes, first, opens } = closed;
  const today = now.date;
  // "Weiter geht’s" names no lesson, so an exam in the first one takes the other line.
  const isNamed = !opens || Option.exists(first, ({ exam }) => exam !== undefined);
  const lesson = isNamed ? firstAfter(closed, names, now) : undefined;

  if (lesson !== undefined) {
    const word = capital(AgendaItem.dayWord(resumes, today));

    return bare(
      { kicker: "Heute frei", title: name, line: [{ text: `${word} um ${lesson.text}` }] },
      "sun",
    );
  }

  const when =
    PlainDateFns.diffDays(today, resumes) === 1 ? "morgen" : `am ${DateText.long(resumes)},`;

  const at = Option.match(first, {
    onNone: () => "",
    onSome: (lesson) => ` um ${DateText.time(lesson.start)}`,
  });

  return bare(
    {
      kicker: "Heute frei",
      title: name,
      line: [{ text: `Weiter geht’s ${when}${at}`.replace(/,$/u, "") }],
    },
    "sun",
  );
};

/** The winter holidays' days that have a name, by month and day. */
const named = new Map([
  ["12-24", "Heiligabend"],
  ["12-25", "1. Weihnachtstag"],
  ["12-26", "2. Weihnachtstag"],
  ["12-31", "Silvester"],
  ["1-1", "Neujahr"],
]);

const key = ({ month, day: of }: CivilTime.PlainDate) => `${String(month)}-${String(of)}`;

/** The winter holidays' sticker for today: the tree up to Christmas, the rocket at New Year's Eve. */
const winterSign = (date: CivilTime.PlainDate): Sign =>
  key(date) === "12-31" ? "rocket" : date.month === 12 && date.day <= 26 ? "tree" : "snowman";

/** The holidays count down to the first lesson, a part of the wave for each day. */
const holidays = (closed: Closed, names: AgendaItem.Names, now: CivilTime.Moment): Day => {
  const { name, since, until, resumes } = closed;
  const today = now.date;
  const winter = HolidayArt.isWinter(HolidayArt.of(name, since, until));
  const count = PlainDateFns.diffDays(today, resumes);

  const lesson = firstAfter(closed, names, now);

  // Christmas Eve and New Year's Eve stand on the wave where they are still ahead.
  const between = winter
    ? Array.from({ length: Math.max(0, count - 1) }, (_, index) => index + 1).flatMap((after) => {
        const date = CivilDate.addDays(today, after);

        return key(date) === "12-24" || key(date) === "12-31"
          ? [{ after, name: named.get(key(date)) ?? "", date, sign: winterSign(date) }]
          : [];
      })
    : [];

  const signs: ReadonlyArray<Holidays["signs"][number] & { readonly after: number }> = [
    {
      after: 0,
      name: "Heute",
      date: `${String(today.day)}.`,
      sign: winter ? winterSign(today) : undefined,
    },
    ...between.map((each) => ({ ...each, date: `${String(each.date.day)}.` })),
    {
      after: count,
      name: "Schule",
      date: DateText.longDayMonth(resumes),
      brief: `${String(resumes.day)}.${String(resumes.month)}.`,
      sign: lesson?.mark ?? "calendar",
    },
  ];

  const share = (index: number) => (index + 0.5) / signs.length;

  /** Where the day `after` days from now is, evenly between the signs around it. */
  const placeOf = (after: number) => {
    const next = signs.findIndex((sign) => after <= sign.after);
    const to = signs[next];
    const from = signs[next - 1];

    if (to === undefined || from === undefined) return share(Math.max(0, next));

    return share(next - 1) + (after - from.after) / (to.after - from.after) / signs.length;
  };

  const words = (after: number): Words => {
    const date = CivilDate.addDays(today, after);
    const left = count - after;

    if (left === 0) {
      return {
        kicker: DateText.long(resumes),
        title: "Wieder Schule",
        line: lesson === undefined ? [] : [{ text: `Um ${lesson.text}` }],
      };
    }

    return {
      kicker: (winter ? named.get(key(date)) : undefined) ?? DateText.long(date),
      title: `Noch ${String(left)} ${left === 1 ? "Tag" : "Tage"} frei`,
      line: [{ text: `${name} bis ${DateText.longDayMonth(until)}` }],
    };
  };

  const days = Array.from({ length: count + 1 }, (_, after) => placeOf(after));

  return {
    stops: [],
    parts: days.map((place, after) => ({
      to: after === count ? 1 : (place + (days[after + 1] ?? 1)) / 2,
      stop: after,
      words: words(after),
    })),
    at: share(0),
    rest: words(0),
    holidays: { winter, signs, days },
  };
};

/** A wave without lessons under the words of {@link outside}: the sun shines only where they call it free. */
const quiet = (words: Words, date: CivilTime.PlainDate) =>
  bare(words, words.title === DateText.weekday(date) ? "bag" : "sun");

/** A day the device holds no timetable for: its name and date. */
export const unknown = (date: CivilTime.PlainDate): Day =>
  bare(
    {
      title: DateText.weekday(date),
      line: [{ text: DateText.longDayMonth(date) }],
    },
    "bag",
  );

/**
 * The day `Timetable.shown` picked from `plan`, at `now`, with the notebook's `homework` as
 * `AgendaItem.lesson` takes it. After the last lesson that is the next school day, whose lessons then
 * stand on the wave while the words say that today is done.
 */
export const day = (
  plan: Timetable.Plan<AgendaItem.Source>,
  shown: Timetable.Shown<AgendaItem.Source>,
  names: AgendaItem.Names,
  now: CivilTime.Moment,
  homework: ReadonlyArray<HomeworkDates.OfCourse>,
  /** The plan is no older than a screen has to say. An old one can't know that a lesson is back. */
  isFresh = true,
): Day =>
  Timetable.Shown.$match(shown, {
    Day: ({ date, rows }) => {
      const stops = stopsOf(rows, date, names, now, homework);
      const today = CivilDate.order(date, now.date) === 0;
      const um = `${capital(AgendaItem.dayWord(date, now.date))} um`;
      const evening = Timetable.shown(plan, { date, time: midnight });

      const end = outside(
        plan,
        { date, time: midnight },
        evening,
        ahead(plan, evening, names, now),
      );

      const open = Timetable.mayHide(plan, date);
      const between = open ? (next: Lesson) => known(plan, date, next) : pause;

      if (!today) {
        const rest = outside(plan, now, shown, ahead(plan, shown, names, now));

        return {
          stops,
          parts: partsOf(stops, now, um, rest, end, between),
          at: 0,
          rest,
          other: capital(AgendaItem.dayWord(date, now.date)),
        };
      }

      const news = isFresh ? Timetable.goodNews(plan, date) : Option.none();

      const words = Option.getOrUndefined(
        Option.flatMap(news, (each) =>
          newsWords(each, stops, now, () => ahead(plan, evening, names, now)),
        ),
      );

      if (words !== undefined && Option.exists(news, Timetable.News.$is("Off"))) {
        const off: Day = { stops, parts: [{ to: 1, words }], at: 0, rest: words, news: "off" };

        return off;
      }

      const rest = words ?? during(plan, stops, now);
      const first = firstOf(stops.flatMap(lessonOf));
      const start = open ? known : morning;

      return {
        stops,
        parts: partsOf(
          stops,
          now,
          "Um",
          words ?? (first === undefined ? rest : start(plan, date, first)),
          end,
          between,
        ),
        at: place(stops, now.time),
        rest,
        news: words === undefined ? undefined : { missed: missedIn(news) },
      };
    },
    Unpublished: ({ date }) => {
      const line = ahead(plan, shown, names, now);

      return CivilDate.order(date, now.date) === 0
        ? bare({ kicker: DateText.long(date), title: "Noch kein Plan", line }, "bag")
        : quiet(outside(plan, now, shown, line), now.date);
    },
    Closed: (closed) =>
      CivilDate.order(closed.since, closed.until) === 0
        ? freeDay(closed, names, now)
        : holidays(closed, names, now),
    None: () => unknown(now.date),
    Unsure: ({ date }) => quiet(outside(plan, now, shown, []), date),
  });
