import { describe, expect, it } from "@effect/vitest";
import { type CivilTime, Course, Room, Teacher, Timetable } from "@stu/core";
import * as Option from "effect/Option";
import * as Calendar from "temporal-polyfill/fns/Calendar";
import * as PlainDateFns from "temporal-polyfill/fns/PlainDate";

import { AgendaItem } from "./AgendaItem.ts";
import { WeekItem } from "./WeekItem.ts";
import { WeekLayout } from "./WeekLayout.ts";

const date = (iso: string) => PlainDateFns.fromString(iso, Calendar.getISO);

/** "08:00" as a lesson's `start`. */
const at = (time: string) => {
  const [hours = 0, minutes = 0] = time.split(":").map(Number);

  return (hours * 60 + minutes) * 60_000;
};

const moment = (day: string, time: string): CivilTime.Moment => ({
  date: date(day),
  time: at(time),
});

// The mocks' week, KW 47.
const monday = date("2026-11-16");

const names: AgendaItem.Names = {
  teachers: new Map([["bra", "Brandt"]]),
  rooms: new Map([["a101", "A101"]]),
};

/** A lesson as `"2026-11-18 09:50-11:20"`, Mathematik with Brandt in A101. */
const lesson = (text: string, more: Partial<AgendaItem.Source> = {}): AgendaItem.Source => {
  const [day = "", times = ""] = text.split(" ");
  const [start = "", end = ""] = times.split("-");

  return {
    id: text,
    courseId: Course.Id.make("ma"),
    course: "MA-1",
    subject: Option.some({ name: "Mathematik", shortName: "MA" }),
    date: date(day),
    start: at(start),
    end: at(end),
    teacherIds: [Teacher.Id.make("bra")],
    roomIds: [Room.Id.make("a101")],
    status: "Regular",
    ...more,
  };
};

const plan = (
  more: Partial<Timetable.Plan<AgendaItem.Source>> = {},
): Timetable.Plan<AgendaItem.Source> => ({
  lessons: [lesson("2026-11-16 08:00-09:30"), lesson("2026-11-18 09:50-11:20")],
  closures: [],
  coveredUntil: date("2026-11-20"),
  ...more,
});

const ferien = (name: string, start: string, end: string) => ({
  name,
  dates: [{ start: date(start), end: date(end) }],
});

describe("WeekItem.week", () => {
  it.each([
    {
      name: "joins neighbouring days of one closure, and of the days not published",
      plan: plan({
        closures: [ferien("Brückentag", "2026-11-17", "2026-11-17")],
        coveredUntil: date("2026-11-18"),
      }),
      spans: ["closure 1-1 Brückentag bis 17.\u00A0November", "unpublished 3-4"],
    },
    {
      name: "joins neighbouring days the server no longer keeps",
      today: "2026-12-17",
      plan: plan({ lessons: [lesson("2026-11-19 08:00-09:30")] }),
      spans: ["expired 0-2"],
    },
    {
      name: "keeps two closures that meet apart",
      plan: plan({
        closures: [
          ferien("Studientag", "2026-11-18", "2026-11-18"),
          ferien("Weihnachtsferien", "2026-11-19", "2027-01-09"),
        ],
      }),
      spans: [
        "closure 2-2 Studientag bis 18.\u00A0November",
        "closure 3-4 Weihnachtsferien bis 9.\u00A0Januar",
      ],
    },
  ])("$name", ({ plan, spans, today = "2026-11-16" }) => {
    const shown = WeekItem.week(
      Timetable.week(plan, monday, date(today)),
      names,
      moment("2026-11-16", "10:00"),
      [],
    );

    expect(
      shown.spans.map((span) =>
        span.kind === "closure"
          ? `closure ${String(span.from)}-${String(span.to)} ${span.name} ${span.until}`
          : `${span.kind} ${String(span.from)}-${String(span.to)}`,
      ),
    ).toEqual(spans);
  });

  it.each([
    { week: "2026-12-21", name: "Weihnachtsferien", art: "snowman" },
    { week: "2026-12-28", name: "Weihnachtsferien", art: "rocket" },
    { week: "2027-01-04", name: "Weihnachtsferien", art: "sled" },
    // Some schools call every holiday this.
    { week: "2026-12-21", name: "Ferien", art: "snowman" },
    { week: "2027-03-22", name: "Osterferien", art: "sun" },
  ])("draws the $name in the week from $week with a $art", ({ week, name, art }) => {
    const until = week < "2027-02" ? "2027-01-09" : "2027-04-03";
    const closed = plan({ closures: [ferien(name, week, until)], coveredUntil: date(until) });

    const shown = WeekItem.week(
      Timetable.week(closed, date(week), date("2026-12-14")),
      names,
      moment("2026-12-14", "10:00"),
      [],
    );

    expect(shown.spans.map((span) => span.kind === "closure" && span.art)).toEqual([art]);
  });

  it.each([
    {
      name: "in today's column while lessons run",
      now: moment("2026-11-18", "10:30"),
      line: { day: 2, time: at("10:30") },
    },
    { name: "none before the first start", now: moment("2026-11-18", "07:59"), line: undefined },
    { name: "none after the last end", now: moment("2026-11-18", "11:21"), line: undefined },
    { name: "none in another week", now: moment("2026-11-23", "10:30"), line: undefined },
    {
      name: "none on a closed day",
      now: moment("2026-11-17", "10:30"),
      plan: plan({ closures: [ferien("Brückentag", "2026-11-17", "2026-11-17")] }),
      line: undefined,
    },
  ])("draws the line at now $name", ({ now, plan: given, line }) => {
    expect(
      WeekItem.week(Timetable.week(given ?? plan(), monday, now.date), names, now, []).now,
    ).toEqual(line);
  });

  it.each([
    { time: "09:49", shades: ["off later", "new later", "art later", "alone later"] },
    { time: "09:50", shades: ["off later", "new 27 of 27", "art 27 of 27", "alone later"] },
    { time: "11:19", shades: ["off later", "new 27 of 27", "art 27 of 27", "alone later"] },
    { time: "11:20", shades: ["off past", "new past", "art past", "alone later"] },
    { time: "12:00", shades: ["off past", "new past", "art past", "alone 20 of 87 to now"] },
  ])(
    "shades lessons at one time whole while they run, and one alone up to now, at $time",
    (row) => {
      const now = moment("2026-11-18", row.time);
      const times = "2026-11-18 09:50-11:20";

      const lessons = [
        lesson(times, { id: "off", status: "Cancelled" }),
        lesson(times, { id: "new" }),
        lesson(times, { id: "art" }),
        lesson("2026-11-18 11:40-13:10", { id: "alone" }),
      ];

      const { cells, hours } = WeekItem.week(
        Timetable.week(plan({ lessons }), monday, now.date),
        names,
        now,
        [],
      );

      // A point a minute, on a day wide enough for all three.
      const { y, slots } = WeekLayout.of({ hours: hours ?? WeekLayout.span([]), cells }, 1).place(
        300,
        () => true,
      );

      expect(
        slots.map((slot) => {
          if (slot.kind === "more") return "more";

          const shade = WeekLayout.shade(slot, y(now.time));

          return shade === undefined
            ? `${slot.cell.id} ${slot.cell.phase}`
            : `${slot.cell.id} ${shade.height.toFixed(0)} of ${slot.height.toFixed(0)}${shade.toNow ? " to now" : ""}`;
        }),
      ).toEqual(row.shades);
    },
  );

  it("writes a cell's subject short, or the course's name without a subject", () => {
    const shown = WeekItem.week(
      Timetable.week(
        plan({
          lessons: [
            lesson("2026-11-16 08:00-09:30"),
            lesson("2026-11-17 08:00-09:30", { course: "AST-1", subject: Option.none() }),
          ],
        }),
        monday,
        monday,
      ),
      names,
      moment("2026-11-16", "10:00"),
      [],
    );

    expect(shown.cells.map((cell) => [cell.subject, cell.short])).toEqual([
      ["Mathematik", "Mathe"],
      ["AST-1", "AST-1"],
    ]);
  });

  it("marks a lesson ahead whose course has homework due that day, in the grid and the day list", () => {
    const homework = [{ id: "h", courseId: "ma", dueOn: date("2026-11-18") }];
    const now = moment("2026-11-16", "10:00");
    const shown = Timetable.week(plan(), monday, now.date);

    expect(WeekItem.week(shown, names, now, homework).cells.map((cell) => cell.homework)).toEqual([
      false,
      true,
    ]);
    expect(
      WeekItem.day(shown, 2, names, now, homework).items.map(
        (item) => item.kind === "lesson" && item.homework,
      ),
    ).toEqual([true]);
  });
});

describe("WeekItem words", () => {
  it.each([
    { label: "A", name: "KW 47, A-\u2060Woche" },
    { label: "Woche 2", name: "KW 47, Woche 2" },
    { label: undefined, name: "KW 47" },
  ])("names the week with the label $label", ({ label, name }) => {
    expect(WeekItem.name(monday, label)).toBe(name);
  });

  it.each([
    { monday: "2026-11-16", days: 5, heading: "16. bis 20.\u00A0November", short: "16.–20. Nov." },
    { monday: "2026-11-16", days: 6, heading: "16. bis 21.\u00A0November", short: "16.–21. Nov." },
    { monday: "2026-11-30", days: 5, heading: "30. Nov. bis 4. Dez.", short: "30. Nov.–4. Dez." },
    { monday: "2026-12-28", days: 5, heading: "28. Dez. bis 1. Jan.", short: "28. Dez.–1. Jan." },
  ])("heads the week from $monday as $heading", ({ monday: first, days, heading, short }) => {
    expect(WeekItem.heading(date(first), days)).toBe(heading);
    expect(WeekItem.short(date(first), days)).toBe(short);
  });
});

it("shows a Klausur without a lesson in its day and never as a free period", () => {
  const klausur = lesson("2026-11-16 09:50-11:20", { teacherIds: [], roomIds: [] });

  const shown = Timetable.week(
    plan({
      lessons: [
        lesson("2026-11-16 08:00-09:30"),
        lesson("2026-11-16 11:40-13:10"),
        lesson("2026-11-18 09:50-11:20"),
      ],
      exams: [{ ...klausur, exam: { ...klausur, kind: "Klausur Sek2" } }],
    }),
    monday,
    monday,
  );

  const now = moment("2026-11-16", "07:00");

  expect(
    WeekItem.day(shown, 0, names, now, []).items.map((item) => [
      item.kind,
      item.time,
      item.kind === "lesson" ? item.exam : undefined,
    ]),
  ).toEqual([
    ["lesson", "8:00 bis 9:30", undefined],
    ["lesson", "9:50 bis 11:20", "Klausur Sek2"],
    ["lesson", "11:40 bis 13:10", undefined],
  ]);
  expect(
    WeekItem.week(shown, names, now, []).cells.flatMap(({ day, exam }) =>
      exam === undefined ? [] : [[day, exam]],
    ),
  ).toEqual([[0, "Klausur Sek2"]]);
});

it("says that a day has no lessons only where no course of it may be missing", () => {
  const notice = (lacking?: CivilTime.DateRange) => {
    const shown = Timetable.week(
      {
        ...plan({ lessons: [lesson("2027-02-03 08:00-09:30")], coveredUntil: date("2027-02-26") }),
        lacking,
      },
      date("2027-02-01"),
      date("2027-01-30"),
    );

    return WeekItem.day(shown, 1, names, { date: date("2027-01-30"), time: 0 }, []).notice;
  };

  expect(notice()).toEqual({ lines: ["Kein Unterricht."] });
  expect(notice({ start: date("2027-02-01"), end: date("2027-07-31") })).toBeUndefined();
});

describe("WeekItem.lastCourses", () => {
  const summer = [
    {
      dates: { start: date("2027-02-01"), end: date("2027-07-31") },
      text: AgendaItem.lastCoursesLine,
    },
  ];

  /** Which of the week's lines show: the whole week's, then each day's for the day list. */
  const lines = (first: string, coveredUntil: string) => {
    const { columns } = Timetable.week(
      plan({
        lessons: [lesson("2027-02-03 08:00-09:30")],
        closures: [ferien("Halbjahresferien", "2027-02-01", "2027-02-02")],
        coveredUntil: date(coveredUntil),
      }),
      date(first),
      date("2027-01-30"),
    );

    return [columns, ...columns.map((column) => [column])].map(
      (each) => WeekItem.lastCourses(each, summer) !== undefined,
    );
  };

  it("stands under the days that rest on last Halbjahr's courses, also those without a lesson", () => {
    expect(lines("2027-02-01", "2027-02-04")).toEqual([true, false, false, true, true, false]);
  });

  it("doesn't stand under a week before them or one not in the plan yet", () => {
    expect(lines("2027-01-25", "2027-02-04")).toEqual([false, false, false, false, false, false]);
    expect(lines("2027-02-08", "2027-02-04")).toEqual([false, false, false, false, false, false]);
  });
});
