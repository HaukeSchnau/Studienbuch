import { describe, expect, it } from "@effect/vitest";
import { type CivilTime, Course, Room, Teacher, Timetable } from "@stu/core";
import * as Option from "effect/Option";
import * as Calendar from "temporal-polyfill/fns/Calendar";
import * as PlainDateFns from "temporal-polyfill/fns/PlainDate";

import type { AgendaItem } from "./AgendaItem.ts";
import { DayLine } from "./DayLine.ts";

const date = (iso: string) => PlainDateFns.fromString(iso, Calendar.getISO);

const at = (time: string) => {
  const [hours = 0, minutes = 0] = time.split(":").map(Number);

  return (hours * 60 + minutes) * 60_000;
};

const subjects = {
  de: { name: "Deutsch", teacher: "Klein", room: "A102" },
  ma: { name: "Mathematik", teacher: "Brandt", room: "A101" },
  bi: { name: "Biologie", teacher: "Winter", room: "NW1" },
  sp: { name: "Sport", teacher: "Dreyer", room: "Sporthalle" },
};

const people = [...Object.values(subjects).map(({ teacher }) => teacher), "Voss"];
const places = [...Object.values(subjects).map(({ room }) => room), "NW3"];

const names: AgendaItem.Names = {
  teachers: new Map(people.map((name) => [name, name])),
  rooms: new Map(places.map((name) => [name, name])),
};

const wednesday = "2026-12-16";
const friday = "2026-12-18";

/** "9:50-11:20" on `day`, with the subject's own teacher and room unless `more` says otherwise. */
const lesson = (
  day: string,
  subject: keyof typeof subjects,
  times: string,
  more: Partial<AgendaItem.Source> = {},
): AgendaItem.Source => {
  const [start = "", end = ""] = times.split("-");
  const { name, teacher, room } = subjects[subject];

  return {
    id: `${day} ${subject} ${start}`,
    courseId: Course.Id.make(subject),
    course: subject,
    subject: Option.some({ name, shortName: subject.toUpperCase() }),
    date: date(day),
    start: at(start),
    end: at(end),
    teacherIds: [Teacher.Id.make(teacher)],
    roomIds: [Room.Id.make(room)],
    status: "Regular",
    ...more,
  };
};

const voss: Partial<AgendaItem.Source> = {
  teacherIds: [Teacher.Id.make("Voss")],
  status: "Changed",
  change: {
    kind: "Substitution",
    previousTeacherIds: [Teacher.Id.make("Brandt")],
    previousRoomIds: [],
  },
};

const off: Partial<AgendaItem.Source> = {
  status: "Cancelled",
  change: { kind: "Cancelled", previousTeacherIds: [], previousRoomIds: [] },
};

const german = lesson(wednesday, "de", "8:00-9:30");
const maths = lesson(wednesday, "ma", "9:50-11:20");
const biology = lesson(wednesday, "bi", "11:40-13:10");
const fridays = lesson(friday, "ma", "8:00-9:30");

const dayAt = (
  lessons: ReadonlyArray<AgendaItem.Source>,
  day: string,
  time: string,
  plan: Partial<Timetable.Plan<AgendaItem.Source>> = {},
  isFresh = true,
) => {
  const held = { lessons, closures: [], coveredUntil: date("2027-01-29"), ...plan };
  const now: CivilTime.Moment = { date: date(day), time: at(time) };

  return DayLine.day(held, Timetable.shown(held, now), names, now, [], isFresh);
};

/** The words as one text, a struck piece in tildes. */
const read = ({ kicker, title, off: gone, line }: DayLine.Words) =>
  [
    kicker,
    gone === true ? `~${title}~` : title,
    line.map(({ text, struck }) => (struck === true ? `~${text}~` : text)).join(" "),
  ]
    .join(" | ")
    // "Raum A101" never breaks, which AgendaItem.test.ts holds.
    .replaceAll("\u00A0", " ");

describe("DayLine", () => {
  it("says what is now: before school, in a lesson, in a break, in a free period, and after the last lesson", () => {
    const day = [german, { ...maths, ...voss }, biology];

    expect(
      ["7:20", "8:00", "9:40", "10:24", "11:19", "13:10"].map((time) =>
        read(dayAt([...day, fridays], wednesday, time).rest),
      ),
    ).toEqual([
      "Los geht’s um 8:00 | Guten Morgen | Mit Deutsch, Raum A102",
      "Jetzt, noch 90 Minuten | Deutsch | Klein, Raum A102",
      "Pause bis 9:50 | Durchatmen | Dann Mathematik, Raum A101",
      "Jetzt, noch 56 Minuten | Mathematik | ~Brandt~ Voss, Raum A101",
      "Jetzt, noch 1 Minute | Mathematik | ~Brandt~ Voss, Raum A101",
      "Geschafft um 13:10 | Feierabend! | Freitag um 8:00 Mathematik, Raum A101",
    ]);

    // Another day's lesson at 9:50 makes the gap a free period.
    const free = dayAt([german, biology, lesson(friday, "ma", "9:50-11:20")], wednesday, "10:24");

    expect(read(free.rest)).toBe("Bis 11:40 | Freistunde | Dann Biologie, Raum NW1");
    expect(free.stops.map((stop) => stop.kind)).toEqual(["lesson", "free", "lesson"]);
  });

  it("names a cancelled lesson, two at once, an exam, and a day on which everything is off", () => {
    const sport = lesson(wednesday, "sp", "9:50-11:20");

    const exam = {
      exam: { ...maths, kind: "Klausur Sek2" },
    };

    const now = (...lessons: ReadonlyArray<AgendaItem.Source>) =>
      read(dayAt([german, ...lessons, biology], wednesday, "10:24").rest);

    expect([
      now({ ...maths, ...off }),
      now({ ...maths, ...off }, sport),
      now(maths, sport),
      now({ ...maths, ...exam }),
      read(dayAt([{ ...german, ...off }], wednesday, "7:20").rest),
    ]).toEqual([
      "Bis 11:40 | Mathe fällt aus | Dann Biologie, Raum NW1",
      "Jetzt, noch 56 Minuten | Sport | Dreyer, Sporthalle",
      "Jetzt, noch 56 Minuten | Mathe und Sport | Mathe: A101, Sport: Sporthalle",
      "Klausur, noch 56 Minuten | Mathematik | Brandt, Raum A101",
      expect.stringMatching(/^Mittwoch, 16. Dezember \| Alles fällt aus! \| /u),
    ]);
  });

  // Its lesson may be the day's only one, or the one after the last.
  it("never calls a day free or over while a course of it may be missing", () => {
    const lacking = { start: date("2026-12-01"), end: date("2027-01-31") };
    const school = lesson("2026-12-19", "ma", "9:50-11:20");

    const words = (lessons: ReadonlyArray<AgendaItem.Source>, day: string, time: string) => {
      const { rest, alone } = dayAt(lessons, day, time, { lacking });

      return [read(rest), alone];
    };

    expect([
      words([german, fridays], "2026-12-17", "10:00"),
      words([german, fridays], wednesday, "10:00"),
      words([{ ...german, ...off }], wednesday, "7:20"),
      words([], wednesday, "7:20"),
      words([german], "2026-12-19", "10:00"),
      words([school, lesson("2026-12-21", "de", "9:50-11:20")], "2026-12-19", "13:20"),
    ]).toEqual([
      ["17. Dezember | Donnerstag | Morgen um 8:00 Mathematik, Raum A101", undefined],
      ["16. Dezember | Mittwoch | Freitag um 8:00 Mathematik, Raum A101", undefined],
      ["16. Dezember | Mittwoch | ", undefined],
      [expect.stringContaining("16. Dezember | Mittwoch | "), "bag"],
      [expect.stringContaining("Wochenende!"), "sun"],
      ["19. Dezember | Samstag | Montag um 9:50 Deutsch, Raum A102", undefined],
    ]);
  });

  // A student who reads "Heute frei" or a start that is too late misses a lesson. `lacking` holds
  // `unsure` too (`CourseNotes.of`).
  it("says nothing about a day, its start or the next one while lessons may be on their way", () => {
    const unsure = { start: date("2026-12-01"), end: date("2027-01-31") };

    const words = (lessons: ReadonlyArray<AgendaItem.Source>, day: string, time: string) => {
      const { rest, parts, stops, alone } = dayAt(lessons, day, time, { unsure, lacking: unsure });

      return [read(rest), parts[0] === undefined ? "" : read(parts[0].words), stops.length, alone];
    };

    expect([
      words([], wednesday, "7:20")[0],
      words([maths], wednesday, "7:20"),
      words([german, maths], wednesday, "9:40"),
      words([german, maths], wednesday, "8:30")[0],
      words([german, fridays], wednesday, "10:00")[0],
      words([], "2026-12-19", "10:00"),
    ]).toEqual([
      "16. Dezember | Mittwoch | ",
      ["16. Dezember | Mittwoch | ", "16. Dezember | Mittwoch | ", 1, undefined],
      ["16. Dezember | Mittwoch | ", "16. Dezember | Mittwoch | ", 2, undefined],
      "Jetzt, noch 60 Minuten | Deutsch | Klein, Raum A102",
      "16. Dezember | Mittwoch | ",
      ["Samstag, 19. Dezember | Wochenende! | ", expect.any(String), 0, "sun"],
    ]);
  });

  it("celebrates a day off and a late start, until school would have ended or the first lesson starts", () => {
    const tomorrow = lesson("2026-12-17", "ma", "8:00-9:30");
    const klausur = { ...tomorrow, exam: { ...tomorrow, kind: "Klausur Sek2" } };
    const gone = (each: AgendaItem.Source) => ({ ...each, ...off });
    const all = [gone(german), gone(maths)];
    const sport = lesson(wednesday, "sp", "13:50-14:35");

    // An exam without a lesson, and one in a lesson with a room.
    const afternoon = lesson(wednesday, "ma", "15:00-16:30");
    const alone = { ...afternoon, roomIds: [], exam: { ...afternoon, kind: "Klausur" } };
    const written = { ...maths, exam: { ...maths, kind: "Klausur" } };

    const at = (
      lessons: ReadonlyArray<AgendaItem.Source>,
      time: string,
      isFresh = true,
      exams: ReadonlyArray<AgendaItem.Source> = [],
    ) => {
      const { rest, news, stops } = dayAt(lessons, wednesday, time, { exams }, isFresh);

      return [
        read(rest),
        news === undefined || news === "off" ? news : news.missed.length,
        stops.length,
      ];
    };

    const free = "Mittwoch, 16. Dezember | Alles fällt aus! | Morgen um 8:00 Mathematik";
    const late = "Los geht’s um 11:40 | Ausschlafen! | ";

    expect([
      at([...all, tomorrow], "7:20"),
      at([...all, tomorrow], "11:19"),
      at([...all, tomorrow], "11:20"),
      at([...all, klausur], "9:00"),
      at([...all, tomorrow], "9:00", false),
      at([gone(german), maths], "7:20"),
      at([gone(german), maths], "9:49"),
      at([gone(german), maths], "9:50"),
      at([gone(german), maths], "7:20", false),
      at([...all, biology], "9:00"),
      at([...all, gone(biology), sport], "7:20"),
      // A double period split by a change is one subject.
      at([gone(german), gone(lesson(wednesday, "de", "9:50-11:20")), biology], "7:20"),
      // Its other half takes place, so Deutsch isn't off.
      at([gone(german), lesson(wednesday, "de", "9:50-11:20")], "7:20"),
      at([...all, biology, lesson(wednesday, "ma", "13:50-14:35")], "7:20"),
      // A Klausur is what the day still wants, so the line names it and not what is off.
      at([gone(german)], "7:20", true, [alone]),
      at([gone(german), written], "7:20"),
    ]).toEqual([
      [`${free}, Raum A101`, "off", 2],
      [`${free}, Raum A101`, "off", 2],
      ["Mittwoch, 16. Dezember | Heute frei | Morgen um 8:00 Mathematik, Raum A101", undefined, 1],
      [`${free}, Klausur`, "off", 2],
      ["16. Dezember | Mittwoch | ", undefined, 2],
      ["Los geht’s um 9:50 | Ausschlafen! | Deutsch fällt aus", 1, 2],
      ["Los geht’s um 9:50 | Ausschlafen! | Deutsch fällt aus", 1, 2],
      ["Jetzt, noch 90 Minuten | Mathematik | Brandt, Raum A101", undefined, 2],
      ["Los geht’s um 9:50 | Guten Morgen | Mit Mathematik, Raum A101", undefined, 2],
      [`${late}Deutsch und Mathematik fallen aus`, 2, 3],
      [`Los geht’s um 13:50 | Ausschlafen! | Deutsch, Mathematik und Biologie fallen aus`, 3, 4],
      [`${late}Deutsch fällt aus`, 2, 3],
      ["Los geht’s um 9:50 | Ausschlafen! | Mit Deutsch, Raum A102", 1, 2],
      [`${late}Deutsch fällt aus`, 2, 4],
      ["Los geht’s um 15:00 | Ausschlafen! | Mit Mathematik, Klausur", 1, 2],
      ["Los geht’s um 9:50 | Ausschlafen! | Mit Mathematik, Klausur", 1, 2],
    ]);
  });

  // A lesson may be off because its Klausur takes the time, and an exam needs no lesson at all.
  it("starts with a Klausur, and calls no day free where one or the school's own word says otherwise", () => {
    const klausur = { ...german, courseId: Course.Id.make("de"), kind: "Klausur Sek2" };
    const inIt = { ...german, ...off, exam: klausur };
    const by = { ...german, id: "klausur", teacherIds: [], roomIds: [], exam: klausur };
    const later = { start: at("11:40"), end: at("13:10") };
    const alone = { exams: [{ ...by, ...later, exam: { ...klausur, ...later } }] };

    const says = (text: string): AgendaItem.Source => ({
      ...german,
      status: "Cancelled",
      change: { kind: "Cancelled", previousTeacherIds: [], previousRoomIds: [], text },
    });

    const on = (
      lessons: ReadonlyArray<AgendaItem.Source>,
      time: string,
      plan: Partial<Timetable.Plan<AgendaItem.Source>> = {},
      day = wednesday,
    ) => {
      const { rest, parts } = dayAt(lessons, day, time, plan);

      return [read(rest), parts[0] === undefined ? "" : read(parts[0].words)];
    };

    const name = "16. Dezember | Mittwoch | ";
    const start = "Los geht’s um 11:40 | Guten Morgen | Mit Biologie, Raum NW1";
    const morning = "Los geht’s um 8:00 | Guten Morgen | Mit Deutsch, Klausur";
    const early = { exams: [by] };

    expect([
      on([german, biology].slice(1), "7:20"),
      on([inIt, biology], "7:20"),
      on([biology], "7:20", early),
      on([maths, biology], "9:00", early)[0],
      // The evening before, too.
      on([inIt, biology], "20:00", {}, "2026-12-15")[0],
      on([german], "10:00", alone)[0],
      on([german], "14:00", alone)[0],
      on([inIt], "7:20")[0],
      on([says("Aufgaben")], "7:20")[0],
      on([says("Entfall")], "7:20")[0],
      on([says("Aufgaben"), fridays], "10:00")[0],
      on([says("Aufgaben"), biology], "7:20"),
    ]).toEqual([
      [start, start],
      [morning, morning],
      [morning, morning],
      "Klausur, noch 30 Minuten | Deutsch | ",
      "Dienstag, 15. Dezember | Heute frei | Morgen um 8:00 Deutsch, Klausur",
      "Pause bis 11:40 | Durchatmen | Dann Deutsch, Klausur",
      expect.stringMatching(/^Geschafft um 13:10 \| Feierabend! /u),
      morning,
      name,
      expect.stringContaining("Alles fällt aus!"),
      expect.stringContaining(name),
      [start, start],
    ]);
  });

  // Whoever reads only this line must not miss the exam, so it goes before the room.
  it("names the exam of the lesson to come instead of its room", () => {
    const written = (day: string, subject: keyof typeof subjects, times: string, kind?: string) => {
      const row = lesson(day, subject, times);

      return { ...row, exam: { ...row, kind } };
    };

    const klausur = written(wednesday, "de", "8:00-9:30", "Klausur Sek2");
    const later = written(wednesday, "ma", "11:40-13:10", "Lernkontrolle");
    const thursday = written("2026-12-17", "bi", "8:00-9:30");
    const free = lesson(friday, "sp", "9:50-11:20");
    const january = written("2027-01-11", "ma", "8:00-9:30", "Klausur");

    const on = (lessons: ReadonlyArray<AgendaItem.Source>, time: string) =>
      read(dayAt(lessons, wednesday, time).rest);

    const holidays = dayAt([january], "2026-12-28", "10:00", {
      closures: [
        {
          name: "Weihnachtsferien",
          dates: [{ start: date("2026-12-23"), end: date("2027-01-09") }],
        },
      ],
    });

    const reformation = dayAt([thursday], wednesday, "10:00", {
      closures: [{ name: "Feiertag", dates: [{ start: date(wednesday), end: date(wednesday) }] }],
    });

    expect([
      on([klausur, later], "7:20"),
      on([klausur, later], "9:40"),
      on([klausur, later, free], "10:24"),
      on([klausur, thursday], "14:00"),
      ...holidays.parts.slice(-1).map(({ words }) => read(words)),
      read(reformation.rest),
    ]).toEqual([
      "Los geht’s um 8:00 | Guten Morgen | Mit Deutsch, Klausur",
      "Pause bis 11:40 | Durchatmen | Dann Mathematik, Lernkontrolle",
      "Bis 11:40 | Freistunde | Dann Mathematik, Lernkontrolle",
      "Geschafft um 9:30 | Feierabend! | Morgen um 8:00 Biologie, Klausur",
      "Montag, 11. Januar | Wieder Schule | Um 8:00 Mathematik, Klausur",
      "Heute frei | Feiertag | Morgen um 8:00 Biologie, Klausur",
    ]);
  });

  it("names the exam of two lessons at once, and the start of one that begins before its lesson", () => {
    const beside = lesson(wednesday, "ma", "8:00-9:30");
    const klausur = { ...beside, exam: { ...beside, kind: "Klausur" } };
    const early = { ...biology, exam: { ...biology, start: at("11:00"), kind: "Klausur" } };
    const over = { exam: { ...beside, end: at("11:20"), kind: "Klausur" } };

    /** What the wave says with the finger on the exam's sticker. */
    const sticker = (day: string, time: string) =>
      dayAt([german, early], day, time)
        .parts.filter(({ stop }) => stop === 1)
        .map(({ words }) => read(words));

    const january = lesson("2027-01-11", "de", "8:00-9:30");
    const second = lesson("2027-01-11", "ma", "8:00-9:30");

    const on = (lessons: ReadonlyArray<AgendaItem.Source>, day: string, time: string) =>
      read(dayAt(lessons, day, time).rest);

    const holidays = dayAt(
      [january, { ...second, exam: { ...second, kind: "Klausur" } }],
      "2026-12-28",
      "10:00",
      {
        closures: [
          {
            name: "Weihnachtsferien",
            dates: [{ start: date("2026-12-23"), end: date("2027-01-09") }],
          },
        ],
      },
    );

    expect([
      on([german, klausur], wednesday, "7:20"),
      on([german, klausur], "2026-12-15", "15:00"),
      ...holidays.parts.slice(-1).map(({ words }) => read(words)),
      on([german, early], wednesday, "9:40"),
      on([german, early], wednesday, "11:10"),
      on([german, early, lesson(friday, "sp", "9:50-11:20")], wednesday, "10:24"),
      on([early], wednesday, "9:40"),
      // One exam over two lessons runs once.
      on(
        [
          { ...beside, ...over },
          { ...maths, exam: { ...over.exam } },
        ],
        wednesday,
        "8:10",
      ),
      ...sticker(wednesday, "9:40"),
      ...sticker("2026-12-15", "15:00"),
    ]).toEqual([
      "Los geht’s um 8:00 | Guten Morgen | Mit Mathematik, Klausur",
      expect.stringContaining("Morgen um 8:00 Mathematik, Klausur"),
      "Montag, 11. Januar | Wieder Schule | Um 8:00 Mathematik, Klausur",
      "Pause bis 11:00 | Durchatmen | Dann Biologie, Klausur",
      "Klausur, noch 120 Minuten | Biologie | Winter, Raum NW1",
      "Bis 11:00 | Freistunde | Dann Biologie, Klausur",
      "Los geht’s um 11:00 | Guten Morgen | Mit Biologie, Klausur",
      "Klausur, noch 80 Minuten | Mathematik | Brandt, Raum A101",
      "Um 11:00, Klausur | Biologie | Winter, Raum NW1",
      "Morgen um 11:00, Klausur | Biologie | Winter, Raum NW1",
    ]);
  });

  // Without a lesson, and in one that is off, a Klausur between two lessons is no break and not free.
  it.each([
    { name: "no lesson holds", isHeld: false },
    { name: "a lesson that is off holds", isHeld: true },
  ])("counts a Klausur $name as what comes next and what is now", ({ isHeld }) => {
    const klausur = { ...maths, kind: "Klausur Sek2" };
    const plain = { ...maths, id: "klausur", teacherIds: [], roomIds: [], exam: klausur };
    const biology = lesson(wednesday, "bi", "11:40-13:10");
    // Another day starts a lesson at 9:50, which makes a gap there a free period.
    const other = lesson(friday, "sp", "9:50-11:20");

    const now = (time: string) =>
      read(
        dayAt(
          [german, ...(isHeld ? [{ ...maths, ...off, exam: klausur }] : []), biology, other],
          wednesday,
          time,
          { exams: isHeld ? [] : [plain] },
        ).rest,
      );

    expect(["9:40", "10:24", "11:30"].map(now)).toEqual([
      "Pause bis 9:50 | Durchatmen | Dann Mathematik, Klausur",
      "Klausur, noch 56 Minuten | Mathematik | ",
      "Pause bis 11:40 | Durchatmen | Dann Biologie, Raum NW1",
    ]);
  });

  // A new required course waits for an answer, and its lesson may come before the first one here.
  it("names the next lesson, but no start and no break, while a course is missing", () => {
    const lacking = { start: date("2026-12-01"), end: date("2027-01-31") };
    const biology = lesson(wednesday, "bi", "11:40-13:10");
    const next = lesson("2026-12-17", "de", "9:50-11:20");

    const now = (time: string) =>
      read(dayAt([maths, biology, next], wednesday, time, { lacking }).rest);

    expect(["7:20", "10:20", "11:30", "13:20"].map(now)).toEqual([
      "16. Dezember | Mittwoch | Um 9:50 Mathematik, Raum A101",
      "Jetzt, noch 60 Minuten | Mathematik | Brandt, Raum A101",
      "16. Dezember | Mittwoch | Um 11:40 Biologie, Raum NW1",
      "16. Dezember | Mittwoch | Morgen um 9:50 Deutsch, Raum A102",
    ]);

    // Before, between and after the lessons, where a finger on the wave asks.
    expect(
      dayAt([maths, biology, next], wednesday, "10:20", { lacking })
        .parts.filter((part) => part.stop === undefined)
        .map(({ words }) => read(words)),
    ).toEqual([
      "16. Dezember | Mittwoch | Um 9:50 Mathematik, Raum A101",
      "16. Dezember | Mittwoch | Um 11:40 Biologie, Raum NW1",
      "16. Dezember | Mittwoch | Morgen um 9:50 Deutsch, Raum A102",
    ]);
  });

  // An 8 o'clock course was just chosen, and only the lesson after it is here.
  it("greets with no start while an earlier lesson may be on its way", () => {
    const greeting = (unsure?: CivilTime.DateRange) =>
      read(dayAt([maths], wednesday, "7:20", { unsure, lacking: unsure }).rest);

    expect([greeting(), greeting({ start: date("2026-12-01"), end: date("2027-01-31") })]).toEqual([
      "Los geht’s um 9:50 | Guten Morgen | Mit Mathematik, Raum A101",
      "16. Dezember | Mittwoch | ",
    ]);
  });

  it("promises no break between two lessons while one may be on its way", () => {
    const biology = lesson(wednesday, "bi", "11:40-13:10");

    const between = (unsure?: CivilTime.DateRange) =>
      dayAt([german, biology], wednesday, "7:20", { unsure, lacking: unsure })
        .parts.filter((part) => part.stop === undefined)
        .slice(1, -1)
        .map(({ words }) => read(words));

    expect([between(), between({ start: date("2026-12-01"), end: date("2027-01-31") })]).toEqual([
      [expect.stringContaining("Durchatmen")],
      ["16. Dezember | Mittwoch | "],
    ]);
  });

  // Naming Friday's lessons as the next would read as free until then.
  it("names no later day's lessons past a school day that may miss its own", () => {
    const stands = (
      lessons: ReadonlyArray<AgendaItem.Source>,
      day: string,
      until = "2027-01-31",
      time = "10:00",
    ) => {
      const unsure = { start: date("2026-12-01"), end: date(until) };
      const { rest, stops, other } = dayAt(lessons, day, time, { unsure, lacking: unsure });

      return [read(rest), stops.length, other];
    };

    const monday = lesson("2026-12-21", "de", "8:00-9:30");

    expect([
      stands([german, fridays], wednesday),
      stands([german, lesson("2026-12-17", "ma", "8:00-9:30")], wednesday),
      stands([monday], "2026-12-19"),
      stands([german, fridays], wednesday, wednesday),
      // No lesson of today can be missed any more in the evening.
      stands([fridays], "2026-12-17"),
      stands([fridays], "2026-12-17", undefined, "20:00"),
    ]).toEqual([
      ["16. Dezember | Mittwoch | ", 0, undefined],
      ["16. Dezember | Mittwoch | ", 1, "Morgen"],
      ["Samstag, 19. Dezember | Wochenende! | ", 1, "Montag"],
      ["16. Dezember | Mittwoch | ", 1, "Freitag"],
      ["17. Dezember | Donnerstag | ", 0, undefined],
      ["17. Dezember | Donnerstag | ", 1, "Morgen"],
    ]);
  });

  it("knows today although a later Halbjahr misses its lessons", () => {
    const unsure = { start: date("2026-12-21"), end: date("2027-07-31") };

    const on = (day: string, time: string) =>
      read(dayAt([fridays], day, time, { unsure, lacking: unsure }).rest);

    expect([on(friday, "12:00"), on("2026-12-19", "12:00")]).toEqual([
      expect.stringMatching(/^Geschafft um .* \| Wochenende! \| $/),
      "Samstag, 19. Dezember | Wochenende! | ",
    ]);
  });

  it("counts the holidays down without a first lesson that may not be the first", () => {
    const back = lesson("2027-01-11", "ma", "10:00-11:30");
    const ferien = { start: date("2026-12-23"), end: date("2027-01-09") };

    const eve = dayAt([back], "2026-12-24", "10:00", {
      closures: [{ name: "Weihnachtsferien", dates: [ferien] }],
      unsure: { start: date("2026-12-01"), end: date("2027-01-31") },
    });

    expect([read(eve.rest), read(eve.parts.at(-1)?.words ?? eve.rest)]).toEqual([
      "Heiligabend | Noch 18 Tage frei | Weihnachtsferien bis 9. Januar",
      expect.not.stringContaining("10:00"),
    ]);
  });

  it("shows the next school day once today is over or has no lessons, and says whose lessons they are", () => {
    const next = [fridays, lesson("2026-12-21", "de", "8:00-9:30")];

    const seen = (day: string, time: string) => {
      const { rest, other, at: marker, stops } = dayAt([german, ...next], day, time);

      return [other, marker, stops.length, read(rest)];
    };

    expect([
      seen(wednesday, "8:30")[0],
      seen("2026-12-17", "10:00"),
      seen(friday, "12:00"),
      seen("2026-12-19", "11:00"),
    ]).toEqual([
      undefined,
      [
        "Morgen",
        0,
        1,
        "Donnerstag, 17. Dezember | Heute frei | Morgen um 8:00 Mathematik, Raum A101",
      ],
      ["Montag", 0, 1, "Geschafft um 9:30 | Wochenende! | Montag um 8:00 Deutsch, Raum A102"],
      ["Montag", 0, 1, "Samstag, 19. Dezember | Wochenende! | Montag um 8:00 Deutsch, Raum A102"],
    ]);
  });

  it("counts the holidays down to the first lesson, a part of the wave for each day", () => {
    const holidays = {
      closures: [
        {
          name: "Weihnachtsferien",
          dates: [{ start: date("2026-12-23"), end: date("2027-01-09") }],
        },
      ],
    };

    const back = lesson("2027-01-11", "ma", "8:00-9:30");
    const eve = dayAt([back], "2026-12-24", "10:00", holidays);

    expect(read(eve.rest)).toBe("Heiligabend | Noch 18 Tage frei | Weihnachtsferien bis 9. Januar");

    expect(eve.parts).toHaveLength(19);

    expect([1, 6, 7, 17, 18].map((day) => read(eve.parts[day]?.words ?? eve.rest))).toEqual([
      "1. Weihnachtstag | Noch 17 Tage frei | Weihnachtsferien bis 9. Januar",
      "Mittwoch, 30. Dezember | Noch 12 Tage frei | Weihnachtsferien bis 9. Januar",
      "Silvester | Noch 11 Tage frei | Weihnachtsferien bis 9. Januar",
      "Sonntag, 10. Januar | Noch 1 Tag frei | Weihnachtsferien bis 9. Januar",
      "Montag, 11. Januar | Wieder Schule | Um 8:00 Mathematik, Raum A101",
    ]);

    // A missing course takes nothing from when Mathematik is.
    const lacking = { start: date("2027-01-01"), end: date("2027-07-31") };
    const beside = dayAt([back], "2026-12-24", "10:00", { ...holidays, lacking });

    expect(read(beside.parts[18]?.words ?? eve.rest)).toContain("Um 8:00 Mathematik");

    const signs = (day: string, held = [back]) =>
      dayAt(held, day, "10:00", holidays).holidays?.signs.map(({ name, date: on, sign }) => [
        `${name} ${on}`.replaceAll("\u00A0", " "),
        sign,
      ]);

    const maths = expect.objectContaining({ art: "math" });

    expect([
      signs("2026-12-23"),
      signs("2026-12-24"),
      signs("2026-12-31"),
      signs("2027-01-08", []),
    ]).toEqual([
      [
        ["Heute 23.", "tree"],
        ["Heiligabend 24.", "tree"],
        ["Silvester 31.", "rocket"],
        ["Schule 11. Januar", maths],
      ],
      [
        ["Heute 24.", "tree"],
        ["Silvester 31.", "rocket"],
        ["Schule 11. Januar", maths],
      ],
      [
        ["Heute 31.", "rocket"],
        ["Schule 11. Januar", maths],
      ],
      [
        ["Heute 8.", "snowman"],
        ["Schule 11. Januar", "calendar"],
      ],
    ]);

    // Each day lies in its own part, and a sign stands where its day is.
    const { days = [] } = eve.holidays ?? {};

    expect(days.map((at) => eve.parts.findIndex(({ to }) => at < to))).toEqual(
      days.map((_, day) => day),
    );
    expect([days[0], days[7], days[18]].map((at = 0) => Math.round(at * 6))).toEqual([1, 3, 5]);
  });

  it("keeps the snow for the winter, and a single day off to one line", () => {
    const off = (
      name: string,
      start: string,
      end: string,
      day: string,
      next: string,
      lacking?: CivilTime.DateRange,
    ) =>
      dayAt([lesson(next, "ma", "8:00-9:30")], day, "10:00", {
        closures: [{ name, dates: [{ start: date(start), end: date(end) }] }],
        lacking,
      });

    // A school that calls them only "Ferien": winter by their first day, to their last Saturday.
    expect(
      ["2026-12-23", "2027-01-04", "2027-01-09"].map(
        (day) => off("Ferien", "2026-12-23", "2027-01-09", day, "2027-01-11").holidays?.winter,
      ),
    ).toEqual([true, true, true]);

    expect(
      off("Ferien", "2025-12-19", "2026-01-09", "2026-01-07", "2026-01-12").holidays?.winter,
    ).toBe(true);

    const easter = off("Osterferien", "2026-03-23", "2026-04-07", "2026-04-02", "2026-04-08");
    const single = off("Reformationstag", "2025-10-31", "2025-10-31", "2025-10-31", "2025-11-03");

    expect([easter.holidays?.winter, read(easter.rest)]).toEqual([
      false,
      "Donnerstag, 2. April | Noch 6 Tage frei | Osterferien bis 7. April",
    ]);

    expect([single.holidays, single.alone, read(single.rest)]).toEqual([
      undefined,
      "sun",
      "Heute frei | Reformationstag | Weiter geht’s am Montag, 3. November, um 8:00",
    ]);

    // A course is missing, which may meet before Mathematik.
    const lacking = { start: date("2025-08-01"), end: date("2026-01-31") };

    expect(
      ["2025-11-03", "2025-11-01"].map((next) =>
        read(off("Reformationstag", "2025-10-31", "2025-10-31", "2025-10-31", next, lacking).rest),
      ),
    ).toEqual([
      "Heute frei | Reformationstag | Montag um 8:00 Mathematik, Raum A101",
      "Heute frei | Reformationstag | Morgen um 8:00 Mathematik, Raum A101",
    ]);
  });

  it("stands without lessons before the plan is published, and without a timetable", () => {
    expect([
      read(dayAt([german], wednesday, "10:00", { coveredUntil: date(wednesday) }).rest),
      read(dayAt([], wednesday, "10:00", { coveredUntil: date("2026-12-15") }).rest),
      read(dayAt([], wednesday, "10:00", { coveredUntil: undefined }).rest),
    ]).toEqual([
      "Geschafft um 9:30 | Feierabend! | Für morgen steht hier noch nichts.",
      "Mittwoch, 16. Dezember | Noch kein Plan | Für heute steht hier noch nichts.",
      " | Mittwoch | 16. Dezember",
    ]);
  });

  it("gives every place on the wave the words of its time, in the order of the day", () => {
    const { parts, at: marker } = dayAt([german, maths, biology, fridays], wednesday, "10:24");

    expect(parts.map(({ words, stop }) => `${String(stop)}: ${read(words)}`)).toEqual([
      "undefined: Los geht’s um 8:00 | Guten Morgen | Mit Deutsch, Raum A102",
      "0: War um 8:00 | Deutsch | Klein, Raum A102",
      "undefined: Pause bis 9:50 | Durchatmen | Dann Mathematik, Raum A101",
      "1: Jetzt, noch 56 Minuten | Mathematik | Brandt, Raum A101",
      "undefined: Pause bis 11:40 | Durchatmen | Dann Biologie, Raum NW1",
      "2: Um 11:40 | Biologie | Winter, Raum NW1",
      "undefined: Geschafft um 13:10 | Feierabend! | Freitag um 8:00 Mathematik, Raum A101",
    ]);

    const ends = parts.map(({ to }) => to);

    expect(ends).toEqual([...ends].sort((a, b) => a - b));
    expect(ends.at(-1)).toBe(1);
    // The marker stands inside the part of the lesson that runs.
    expect(parts.findIndex(({ to }) => marker < to)).toBe(3);
  });

  it("strikes a cancelled lesson, and joins lessons without a break between them", () => {
    const { parts } = dayAt(
      [
        lesson(wednesday, "de", "8:00-8:45"),
        lesson(wednesday, "ma", "8:50-9:35", off),
        lesson(wednesday, "bi", "9:35-10:20"),
      ],
      wednesday,
      "7:00",
    );

    expect(parts.flatMap(({ words, stop }) => (stop === undefined ? [] : [read(words)]))).toEqual([
      "Um 8:00 | Deutsch | Klein, Raum A102",
      "Um 8:50 | ~Mathematik~ | Entfall",
      "Um 9:35 | Biologie | Winter, Raum NW1",
    ]);
    // Before school, three lessons, and the day's end: no break in between.
    expect(parts).toHaveLength(5);
  });

  it("keeps a lesson's own words under the finger, whatever is now", () => {
    const words = (time: string, ...lessons: ReadonlyArray<AgendaItem.Source>) => {
      const { parts, rest, stops, at: marker } = dayAt(lessons, wednesday, time);

      return {
        now: read(rest),
        marker: Math.floor(marker * stops.length),
        lessons: parts.flatMap(({ words: each, stop }) => (stop === undefined ? [] : [read(each)])),
        pauses: parts.filter(({ words: each }) => each.title === "Durchatmen").length,
      };
    };

    // The minute one lesson ends and the next begins belongs to the next.
    expect(
      words("9:35", lesson(wednesday, "ma", "8:50-9:35"), lesson(wednesday, "bi", "9:35-10:20")),
    ).toEqual({
      now: "Jetzt, noch 45 Minuten | Biologie | Winter, Raum NW1",
      marker: 1,
      lessons: [
        "War um 8:50 | Mathematik | Brandt, Raum A101",
        "Jetzt, noch 45 Minuten | Biologie | Winter, Raum NW1",
      ],
      pauses: 0,
    });

    // Five minutes between two lessons.
    expect(
      words("8:47", lesson(wednesday, "de", "8:00-8:45"), lesson(wednesday, "ma", "8:50-9:35")),
    ).toMatchObject({
      now: "Pause bis 8:50 | Durchatmen | Dann Mathematik, Raum A101",
      lessons: [
        "War um 8:00 | Deutsch | Klein, Raum A102",
        "Um 8:50 | Mathematik | Brandt, Raum A101",
      ],
    });

    // Cancelled: the first lesson, and one beside a lesson that takes its place.
    expect([
      words("8:30", { ...german, ...off }, maths).lessons[0],
      words("8:30", { ...german, ...off }, lesson(wednesday, "ma", "8:00-9:30")).lessons,
    ]).toEqual([
      "Um 8:00 | ~Deutsch~ | Entfall",
      ["Um 8:00 | ~Deutsch~ | Entfall", "Jetzt, noch 60 Minuten | Mathematik | Brandt, Raum A101"],
    ]);

    // One long lesson beside two short ones: no break while it goes on, and the marker is at it.
    expect(
      words(
        "9:30",
        lesson(wednesday, "de", "8:00-11:00"),
        lesson(wednesday, "ma", "8:30-9:15"),
        lesson(wednesday, "bi", "9:45-10:30"),
      ),
    ).toMatchObject({
      now: "Jetzt, noch 90 Minuten | Deutsch | Klein, Raum A102",
      marker: 0,
      pauses: 0,
    });
  });

  it("leaves a break's marker between the lessons around it, whichever of them ended last", () => {
    // Mathe ended an hour before Deutsch beside it.
    const { parts, at: marker } = dayAt(
      [
        lesson(wednesday, "de", "8:00-10:00"),
        lesson(wednesday, "ma", "8:00-9:00"),
        lesson(wednesday, "bi", "10:15-11:00"),
      ],
      wednesday,
      "10:07",
    );

    expect(read(parts.find(({ to }) => marker < to)?.words ?? { title: "", line: [] })).toBe(
      "Pause bis 10:15 | Durchatmen | Dann Biologie, Raum NW1",
    );
  });

  it("calls it the weekend after the last school day before Monday, a Saturday's too", () => {
    const saturday = "2026-12-19";
    const monday = lesson("2026-12-21", "de", "8:00-9:30");
    const week = [fridays, lesson(saturday, "bi", "8:00-9:30"), monday];

    expect([
      dayAt(week, friday, "12:00").rest.title,
      dayAt(week, saturday, "12:00").rest.title,
      dayAt([fridays, monday], friday, "12:00").rest.title,
    ]).toEqual(["Feierabend!", "Wochenende!", "Wochenende!"]);
  });

  it("strikes a teacher whom nobody replaces, without a comma", () => {
    expect(read(dayAt([{ ...maths, ...voss, teacherIds: [] }], wednesday, "10:24").rest)).toBe(
      "Jetzt, noch 56 Minuten | Mathematik | ~Brandt~ Raum A101",
    );
  });

  it("moves the marker forward with every minute of the day, from its start to its end", () => {
    const stops = [german, maths, lesson(wednesday, "sp", "9:50-11:20"), biology].map(
      ({ start, end }, index): DayLine.Stop => ({
        kind: "free",
        id: String(index),
        start,
        end,
        over: false,
      }),
    );

    const places = Array.from({ length: 8 * 60 }, (_, minute) =>
      DayLine.place(stops, at("7:00") + minute * 60_000),
    );

    expect(places[0]).toBe(0);
    expect(places.at(-1)).toBe(1);
    expect(places).toEqual([...places].sort((a, b) => a - b));
  });

  it("keeps the marker in the middle between two lessons at once, so both stand equally large", () => {
    const { stops } = dayAt(
      [german, maths, lesson(wednesday, "sp", "9:50-11:20"), biology],
      wednesday,
      "10:24",
    );

    // Four stickers, and the second and the third of them run.
    expect(["9:50", "10:24", "11:19"].map((time) => DayLine.place(stops, at(time)))).toEqual([
      0.5, 0.5, 0.5,
    ]);
  });
});
