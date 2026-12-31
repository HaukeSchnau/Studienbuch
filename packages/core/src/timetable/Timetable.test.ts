import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import { CivilTime } from "../civil-time/CivilTime.ts";
import { DateText } from "../civil-time/DateText.ts";
import { Course } from "../school/Course.ts";
import type { Lesson } from "../school/Lesson.ts";
import { Room } from "../school/Room.ts";
import { School } from "../school/School.ts";
import { Teacher } from "../school/Teacher.ts";
import { Fixture } from "../testing/Fixture.ts";
import { Timetable } from "./Timetable.ts";

const { date } = Fixture;

/** "08:00" as a lesson's `start`. */
const at = (time: string) => {
  const [hours = 0, minutes = 0] = time.split(":").map(Number);

  return (hours * 60 + minutes) * 60_000;
};

const moment = (day: string, time: string): CivilTime.Moment => ({
  date: date(day),
  time: at(time),
});

interface Listed extends Timetable.Timed {
  readonly id: string;
}

/** A lesson as `"2026-11-18 9:50-11:20 ma"`, Mathematik with BRA in A101 unless `more` says otherwise. */
const lesson = (text: string, more: Partial<Timetable.Timed> = {}): Listed => {
  const [day = "", times = "", course = "ma"] = text.split(" ");
  const [start = "", end = ""] = times.split("-");

  return {
    id: text,
    courseId: Course.Id.make(course),
    date: date(day),
    start: at(start),
    end: at(end),
    teacherIds: [Teacher.Id.make("bra")],
    roomIds: [Room.Id.make("a101")],
    status: "Regular",
    ...more,
  };
};

const cancelled: Partial<Timetable.Timed> = {
  status: "Cancelled",
  change: { kind: "Cancelled", previousTeacherIds: [], previousRoomIds: [] },
};

/** The rows of what the card shows, as `"Day 2026-11-18: ma 09:50, free 11:40"`. */
const describeShown = (shown: Timetable.Shown<Listed>) => {
  switch (shown._tag) {
    case "Day":
      return `Day ${CivilTime.format(shown.date)}: ${shown.rows
        .map((row) =>
          row._tag === "Lesson"
            ? `${row.lesson.courseId} ${DateText.time(row.lesson.start)}-${DateText.time(row.lesson.end)}`
            : `free ${DateText.time(row.start)}-${DateText.time(row.end)}`,
        )
        .join(", ")}`;
    case "Unpublished":
      return `Unpublished ${CivilTime.format(shown.date)}`;
    case "Closed":
      return `Closed ${shown.name} until ${CivilTime.format(shown.until)}, resumes ${CivilTime.format(shown.resumes)} with ${Option.match(
        shown.first,
        { onNone: () => "nothing known", onSome: (first) => first.courseId },
      )}`;
    case "Unsure":
      return `Unsure ${CivilTime.format(shown.date)}`;
    case "None":
      return "None";
  }
};

// The mocks' week, KW 47: Monday 16 to Friday 20 November 2026.
const week: ReadonlyArray<Listed> = [
  lesson("2026-11-16 8:00-9:30 ma"),
  lesson("2026-11-16 9:50-11:20 de"),
  lesson("2026-11-17 8:00-9:30 en"),
  lesson("2026-11-17 13:50-14:35 sf"),
  lesson("2026-11-18 8:00-9:30 de"),
  lesson("2026-11-18 9:50-11:20 ma"),
  lesson("2026-11-18 11:40-13:10 bi"),
  lesson("2026-11-18 13:50-15:20 sp", cancelled),
  lesson("2026-11-19 8:00-9:30 ku"),
  lesson("2026-11-19 11:40-13:10 ge"),
  lesson("2026-11-20 8:00-9:30 ma"),
];

const plan = (more: Partial<Timetable.Plan<Listed>> = {}): Timetable.Plan<Listed> => ({
  lessons: week,
  closures: [],
  coveredUntil: date("2026-11-20"),
  ...more,
});

describe("Timetable.phase", () => {
  const math = lesson("2026-11-18 9:50-11:20 ma");

  it.each([
    { name: "before it starts", now: moment("2026-11-18", "09:49"), phase: "Later" },
    { name: "as it starts", now: moment("2026-11-18", "09:50"), phase: "Running" },
    { name: "as it ends", now: moment("2026-11-18", "11:20"), phase: "Over" },
    { name: "the day before", now: moment("2026-11-17", "12:00"), phase: "Later" },
    { name: "the day after", now: moment("2026-11-19", "08:00"), phase: "Over" },
  ])("puts a lesson $name: $phase", ({ now, phase }) => {
    expect(Timetable.phase(math, now)).toBe(phase);
  });

  it("never runs a lesson that is off", () => {
    const off = lesson("2026-11-18 9:50-11:20 ma", cancelled);

    expect(
      [moment("2026-11-18", "10:30"), moment("2026-11-18", "11:30")].map((now) =>
        Timetable.phase(off, now),
      ),
    ).toEqual(["Later", "Over"]);
  });

  it("counts the minute begun as left", () => {
    const math = lesson("2026-11-18 9:50-11:20 ma");

    expect([
      Timetable.minutesLeft(math, moment("2026-11-18", "10:30")),
      Timetable.minutesLeft(math, { date: date("2026-11-18"), time: at("11:19") + 30_000 }),
    ]).toEqual([50, 1]);
  });
});

describe("Timetable.change", () => {
  const bra = Teacher.Id.make("bra");

  const changed = (kind: Lesson.ChangeKind, text?: string) => {
    const change = { kind, previousTeacherIds: [], previousRoomIds: [] };

    return text === undefined ? change : { ...change, text };
  };

  it.each([
    { name: "a regular lesson", status: "Regular", change: undefined, shown: "none" },
    {
      name: "a cancelled lesson",
      status: "Cancelled",
      change: changed("Cancelled"),
      shown: "Off Cancelled",
    },
    {
      name: "a cancelled lesson without a change",
      status: "Cancelled",
      change: undefined,
      shown: "Off Cancelled",
    },
    { name: "a release", status: "Changed", change: changed("Released"), shown: "Off Released" },
    {
      name: "a substitution",
      status: "Changed",
      change: changed("Substitution"),
      shown: "Note Substitution",
    },
    {
      name: "a room change",
      status: "Changed",
      change: changed("RoomChange"),
      shown: "Note RoomChange",
    },
    { name: "an added lesson", status: "Added", change: changed("Other"), shown: "Note Added" },
    {
      name: "another change with the school's phrase",
      status: "Changed",
      change: changed("Other", "Klausuraufsicht"),
      shown: "Note Other Klausuraufsicht",
    },
    { name: "another change", status: "Changed", change: changed("Other"), shown: "Note Other" },
    {
      name: "a teacher who is gone, and nobody instead",
      status: "Changed",
      change: { ...changed("Other"), previousTeacherIds: [bra] },
      shown: "Note Unfilled",
    },
    {
      name: "the same with the school's phrase",
      status: "Changed",
      change: { ...changed("Other", "EVA"), previousTeacherIds: [bra] },
      shown: "Note Unfilled EVA",
    },
    {
      name: "a substitute whom the school's list lacks",
      status: "Changed",
      change: { ...changed("Substitution"), previousTeacherIds: [bra] },
      shown: "Note Substitution",
    },
  ] as const)("names $name: $shown", ({ status, change, shown: named }) => {
    const lesson = { status, teacherIds: [] };
    const shown = Timetable.change(change === undefined ? lesson : { ...lesson, change });

    expect(
      Option.match(shown, {
        onNone: () => "none",
        onSome: Timetable.Change.$match({
          Off: ({ kind }) => `Off ${kind}`,
          Note: ({ kind, text }) => (text === undefined ? `Note ${kind}` : `Note ${kind} ${text}`),
        }),
      }),
    ).toBe(named);
  });
});

/** An exam as `"2026-11-18 9:50-11:20 ma"`, a Klausur unless `kind` says otherwise. */
const written = (text: string, kind = "Klausur"): Timetable.Written => {
  const { courseId, date: day, start, end } = lesson(text);

  return { courseId, date: day, start, end, kind };
};

describe("Timetable.examOf", () => {
  const exams = [
    written("2026-11-18 8:00-9:30 de"),
    written("2026-11-18 9:50-11:20 ma", "Lernkontrolle"),
  ];

  it.each([
    {
      name: "an exam of its course at its time",
      text: "2026-11-18 10:35-11:20 ma",
      kind: "Lernkontrolle",
    },
    { name: "no exam of another course", text: "2026-11-18 8:00-9:30 en", kind: undefined },
    { name: "no exam on another day", text: "2026-11-19 9:50-11:20 ma", kind: undefined },
    { name: "no exam that ends as it starts", text: "2026-11-18 11:20-12:05 ma", kind: undefined },
  ])("gives a lesson $name", ({ text, kind }) => {
    expect(Option.getOrUndefined(Timetable.examOf(exams, lesson(text)))?.kind).toBe(kind);
  });
});

describe("Timetable.takingPlace", () => {
  const off = { previousTeacherIds: [], previousRoomIds: [] };

  const plan: Timetable.Plan<Listed> = {
    lessons: [
      lesson("2026-11-13 8:00-8:45 ma"),
      lesson("2026-11-16 8:00-8:45 ma"),
      lesson("2026-11-16 8:45-9:30 ma"),
      lesson("2026-11-16 9:50-11:20 bi", cancelled),
      lesson("2026-11-17 8:00-8:45 ge", {
        status: "Changed",
        change: { kind: "Released", ...off },
      }),
      lesson("2026-11-17 9:50-11:20 de", {
        status: "Changed",
        change: { kind: "Substitution", ...off },
      }),
      lesson("2026-11-18 8:00-8:45 ku"),
      lesson("2026-11-19 8:00-8:45 sp"),
      lesson("2026-11-23 8:00-8:45 ma"),
    ],
    closures: [
      { name: "Studientag", dates: [{ start: date("2026-11-18"), end: date("2026-11-18") }] },
    ],
    coveredUntil: date("2026-11-20"),
  };

  it.each([
    {
      rule: "the halves of a double period apart, and no Entfall",
      from: "2026-11-16",
      to: "2026-11-16",
      is: ["ma", "ma"],
    },
    {
      rule: "a substitution, but no Freisetzung",
      from: "2026-11-17",
      to: "2026-11-17",
      is: ["de"],
    },
    { rule: "nothing in a closure", from: "2026-11-18", to: "2026-11-18", is: [] },
    { rule: "nothing after the Stand", from: "2026-11-19", to: "2026-11-27", is: ["sp"] },
  ])("counts $rule", ({ from, to, is }) => {
    expect(
      Timetable.takingPlace(plan, { start: date(from), end: date(to) }).map(
        ({ courseId }) => courseId,
      ),
    ).toEqual(is);
  });
});

describe("Timetable.teachers", () => {
  it("names who gives most of a course's lessons as planned, not who stands in", () => {
    const by = (...ids: ReadonlyArray<string>) => ids.map((id) => Teacher.Id.make(id));

    const standsIn: Partial<Timetable.Timed> = {
      teacherIds: by("vos"),
      status: "Changed",
      change: { kind: "Substitution", previousTeacherIds: by("bra"), previousRoomIds: [] },
    };

    const teachers = Timetable.teachers([
      lesson("2026-11-16 8:00-8:45 ma", standsIn),
      lesson("2026-11-17 8:00-8:45 ma", standsIn),
      lesson("2026-11-18 8:00-8:45 ma", { teacherIds: by("vos") }),
      lesson("2026-11-16 9:50-10:35 de", { teacherIds: by("kle", "hof") }),
      lesson("2026-11-16 11:40-12:25 sf", { teacherIds: [] }),
    ]);

    expect([...teachers]).toEqual([
      ["ma", "bra"],
      ["de", "kle"],
    ]);
  });
});

describe("Timetable.blocks", () => {
  const times = (lessons: ReadonlyArray<Listed>) =>
    lessons.map(
      ({ courseId, start, end }) => `${courseId} ${DateText.time(start)}-${DateText.time(end)}`,
    );

  it("joins the halves of a double period, up to 10 minutes apart", () => {
    expect(
      times(
        Timetable.blocks([
          lesson("2026-11-18 10:35-11:20 ma"),
          lesson("2026-11-18 9:50-10:35 ma"),
          lesson("2026-11-18 8:00-8:45 de"),
          lesson("2026-11-18 8:55-9:40 de"),
          lesson("2026-11-18 11:40-12:25 bi"),
          lesson("2026-11-18 12:40-13:25 bi"),
        ]),
      ),
    ).toEqual(["de 8:00-9:40", "ma 9:50-11:20", "bi 11:40-12:25", "bi 12:40-13:25"]);
  });

  it("keeps a block split by a change as two lessons", () => {
    expect(
      times(
        Timetable.blocks([
          lesson("2026-11-18 9:50-10:35 ma"),
          lesson("2026-11-18 10:35-11:20 ma", cancelled),
          lesson("2026-11-18 11:40-12:25 bi"),
          lesson("2026-11-18 12:25-13:10 bi", { roomIds: [Room.Id.make("nw3")] }),
        ]),
      ),
    ).toEqual(["ma 9:50-10:35", "ma 10:35-11:20", "bi 11:40-12:25", "bi 12:25-13:10"]);
  });

  // The words stand beside one half only, and the block still says so whichever half it is.
  it.each([0, 1])("joins a double period the school wrote beside, in half %s", (half) => {
    const blocks = Timetable.blocks(
      ["9:50-10:35", "10:35-11:20"].map((hours, index) =>
        lesson(`2026-11-18 ${hours} ma`, {
          ...cancelled,
          ...(index === half ? { hasOtherText: true } : undefined),
        }),
      ),
    );

    expect([times(blocks), blocks[0]?.hasOtherText]).toEqual([["ma 9:50-11:20"], true]);
  });

  it("joins a double period an exam spans, and splits one it takes half of", () => {
    const exam = Timetable.examOf(
      [written("2026-11-18 9:50-11:20 ma")],
      lesson("2026-11-18 9:50-10:35 ma"),
    );

    const half = Timetable.examOf(
      [written("2026-11-18 10:35-11:20 bi")],
      lesson("2026-11-18 10:35-11:20 bi"),
    );

    expect(
      times(
        Timetable.blocks([
          lesson("2026-11-18 9:50-10:35 ma", { exam: Option.getOrUndefined(exam) }),
          lesson("2026-11-18 10:35-11:20 ma", { exam: Option.getOrUndefined(exam) }),
          lesson("2026-11-18 9:50-10:35 bi"),
          lesson("2026-11-18 10:35-11:20 bi", { exam: Option.getOrUndefined(half) }),
        ]),
      ),
    ).toEqual(["bi 9:50-10:35", "ma 9:50-11:20", "bi 10:35-11:20"]);
  });

  it("joins no lessons of different courses or days", () => {
    expect(
      times(
        Timetable.blocks([
          lesson("2026-11-18 9:50-10:35 ma"),
          lesson("2026-11-18 10:35-11:20 de"),
          lesson("2026-11-19 10:35-11:20 ma"),
        ]),
      ),
    ).toEqual(["ma 9:50-10:35", "de 10:35-11:20", "ma 10:35-11:20"]);
  });
});

describe("Timetable.shown", () => {
  it.each([
    {
      name: "today while a lesson is ahead, with a free period at a start the week uses and none at lunch",
      plan: plan({ lessons: week.filter(({ id }) => !id.includes("9:50-11:20 ma")) }),
      now: moment("2026-11-18", "10:30"),
      shown: "Day 2026-11-18: de 8:00-9:30, free 9:50-11:20, bi 11:40-13:10, sp 13:50-15:20",
    },
    {
      name: "the next day in the evening, once the lesson after the last is cancelled",
      plan: plan(),
      now: moment("2026-11-18", "13:10"),
      shown: "Day 2026-11-19: ku 8:00-9:30, free 9:50-11:20, ge 11:40-13:10",
    },
    {
      name: "the day itself after midnight",
      plan: plan(),
      now: moment("2026-11-19", "00:30"),
      shown: "Day 2026-11-19: ku 8:00-9:30, free 9:50-11:20, ge 11:40-13:10",
    },
    {
      name: "a day whose lessons are all off until its first lesson starts",
      plan: plan({
        lessons: [lesson("2026-11-18 8:00-9:30 de", cancelled), lesson("2026-11-19 8:00-9:30 ku")],
      }),
      now: moment("2026-11-18", "07:30"),
      shown: "Day 2026-11-18: de 8:00-9:30",
    },
    {
      name: "Monday after the last lesson on Friday",
      plan: plan({
        lessons: [...week, lesson("2026-11-23 8:00-9:30 ma")],
        coveredUntil: date("2026-11-27"),
      }),
      now: moment("2026-11-20", "16:00"),
      shown: "Day 2026-11-23: ma 8:00-9:30",
    },
    {
      name: "the first day after a closure",
      plan: plan({
        lessons: [...week, lesson("2026-11-23 8:00-9:30 ma"), lesson("2026-11-24 8:00-9:30 de")],
        closures: [
          {
            name: "Brückentag",
            dates: [{ start: date("2026-11-23"), end: date("2026-11-23") }],
          },
        ],
        coveredUntil: date("2026-11-27"),
      }),
      now: moment("2026-11-20", "16:00"),
      shown: "Day 2026-11-24: de 8:00-9:30",
    },
    {
      name: "the closure, with the day school resumes and its first lesson that takes place",
      plan: plan({
        lessons: [lesson("2027-01-11 8:00-9:30 de", cancelled), lesson("2027-01-11 9:50-11:20 ma")],
        closures: [
          {
            name: "Weihnachtsferien",
            dates: [{ start: date("2026-12-23"), end: date("2027-01-09") }],
          },
        ],
        coveredUntil: date("2027-01-15"),
      }),
      now: moment("2026-12-28", "10:00"),
      shown: "Closed Weihnachtsferien until 2027-01-09, resumes 2027-01-11 with ma",
    },
    {
      name: "holidays written in pieces as one, by the longest one's name: on a day of the first piece",
      plan: plan({
        lessons: [lesson("2027-01-12 8:00-9:30 ma")],
        closures: [
          {
            name: "Weihnachtsferien",
            dates: [
              { start: date("2026-12-23"), end: date("2026-12-31") },
              { start: date("2027-01-02"), end: date("2027-01-08") },
            ],
          },
          { name: "Neujahr", dates: [{ start: date("2027-01-01"), end: date("2027-01-01") }] },
          {
            name: "Pädagogischer Tag",
            dates: [{ start: date("2027-01-11"), end: date("2027-01-11") }],
          },
        ],
        coveredUntil: date("2027-01-15"),
      }),
      now: moment("2026-12-28", "10:00"),
      shown: "Closed Weihnachtsferien until 2027-01-11, resumes 2027-01-12 with ma",
    },
    {
      name: "holidays written in pieces as one, by the longest one's name: on the day between them",
      plan: plan({
        lessons: [lesson("2027-01-12 8:00-9:30 ma")],
        closures: [
          {
            name: "Weihnachtsferien",
            dates: [
              { start: date("2026-12-23"), end: date("2026-12-31") },
              { start: date("2027-01-02"), end: date("2027-01-08") },
            ],
          },
          { name: "Neujahr", dates: [{ start: date("2027-01-01"), end: date("2027-01-01") }] },
          {
            name: "Pädagogischer Tag",
            dates: [{ start: date("2027-01-11"), end: date("2027-01-11") }],
          },
        ],
        coveredUntil: date("2027-01-15"),
      }),
      now: moment("2027-01-01", "10:00"),
      shown: "Closed Weihnachtsferien until 2027-01-11, resumes 2027-01-12 with ma",
    },
    {
      name: "holidays written in pieces as one: on the weekend between them",
      plan: plan({
        lessons: [lesson("2027-01-12 8:00-9:30 ma")],
        closures: [
          {
            name: "Weihnachtsferien",
            dates: [{ start: date("2026-12-23"), end: date("2027-01-08") }],
          },
          {
            name: "Pädagogischer Tag",
            dates: [{ start: date("2027-01-11"), end: date("2027-01-11") }],
          },
        ],
        coveredUntil: date("2027-01-15"),
      }),
      now: moment("2027-01-09", "10:00"),
      shown: "Closed Weihnachtsferien until 2027-01-11, resumes 2027-01-12 with ma",
    },
    {
      name: "a Saturday's lesson between two closures",
      plan: plan({
        lessons: [lesson("2027-01-09 8:00-9:30 ma")],
        closures: [
          {
            name: "Weihnachtsferien",
            dates: [{ start: date("2026-12-23"), end: date("2027-01-08") }],
          },
          {
            name: "Pädagogischer Tag",
            dates: [{ start: date("2027-01-11"), end: date("2027-01-11") }],
          },
        ],
        coveredUntil: date("2027-01-15"),
      }),
      now: moment("2027-01-09", "07:30"),
      shown: "Day 2027-01-09: ma 8:00-9:30",
    },
    {
      name: "the holidays' name, though the days inside them have their own and come first",
      plan: plan({
        lessons: [lesson("2027-01-11 8:00-9:30 ma")],
        closures: [
          { name: "Heiligabend", dates: [{ start: date("2026-12-23"), end: date("2026-12-31") }] },
          {
            name: "Neujahrswoche",
            dates: [{ start: date("2027-01-01"), end: date("2027-01-08") }],
          },
          {
            name: "Weihnachtsferien",
            dates: [{ start: date("2026-12-23"), end: date("2027-01-08") }],
          },
        ],
        coveredUntil: date("2027-01-15"),
      }),
      now: moment("2026-12-28", "10:00"),
      shown: "Closed Weihnachtsferien until 2027-01-08, resumes 2027-01-11 with ma",
    },
    {
      name: "the closure, and nothing of the day school resumes before it is published",
      plan: plan({
        lessons: [lesson("2027-01-11 8:00-9:30 ma")],
        closures: [
          {
            name: "Weihnachtsferien",
            dates: [{ start: date("2026-12-23"), end: date("2027-01-09") }],
          },
        ],
        coveredUntil: date("2027-01-08"),
      }),
      now: moment("2026-12-28", "10:00"),
      shown: "Closed Weihnachtsferien until 2027-01-09, resumes 2027-01-11 with nothing known",
    },
    {
      name: "a free period at a single period's start, though the week joins it into a double",
      plan: plan({
        lessons: [
          lesson("2026-11-16 8:00-8:45 ma"),
          lesson("2026-11-16 8:50-9:35 ma"),
          lesson("2026-11-17 8:00-8:45 de"),
          lesson("2026-11-17 9:40-10:25 en"),
        ],
      }),
      now: moment("2026-11-17", "07:30"),
      shown: "Day 2026-11-17: de 8:00-8:45, free 8:50-9:35, en 9:40-10:25",
    },
    {
      name: "free periods that end at the next start, so none overlaps another",
      plan: plan({
        lessons: [
          lesson("2026-11-16 8:00-9:30 ma"),
          lesson("2026-11-17 8:45-9:30 de"),
          lesson("2026-11-18 7:15-8:00 en"),
          lesson("2026-11-18 9:45-10:30 bi"),
        ],
      }),
      now: moment("2026-11-18", "07:00"),
      shown: "Day 2026-11-18: en 7:15-8:00, free 8:00-8:45, free 8:45-9:30, bi 9:45-10:30",
    },
    {
      name: "no free period at a start only lessons after the last day published use",
      plan: plan({
        lessons: [
          lesson("2026-11-18 8:00-9:30 de"),
          lesson("2026-11-18 11:40-13:10 bi"),
          lesson("2026-11-19 9:50-11:20 ma"),
        ],
        coveredUntil: date("2026-11-18"),
      }),
      now: moment("2026-11-18", "07:30"),
      shown: "Day 2026-11-18: de 8:00-9:30, bi 11:40-13:10",
    },
    {
      name: "the closure, though the device still holds a lesson of it",
      plan: plan({
        lessons: [lesson("2026-11-18 9:50-11:20 ma"), lesson("2026-11-19 8:00-9:30 ku")],
        closures: [
          { name: "Studientag", dates: [{ start: date("2026-11-18"), end: date("2026-11-18") }] },
        ],
      }),
      now: moment("2026-11-18", "08:00"),
      shown: "Closed Studientag until 2026-11-18, resumes 2026-11-19 with ku",
    },
    {
      name: "today after the last day published, though the device still holds a lesson of it",
      plan: plan({ lessons: [...week, lesson("2026-11-23 8:00-9:30 ma")] }),
      now: moment("2026-11-23", "07:00"),
      shown: "Unpublished 2026-11-23",
    },
    {
      name: "the first school day after the last one published",
      plan: plan({ lessons: [...week, lesson("2026-11-23 8:00-9:30 ma")] }),
      now: moment("2026-11-20", "16:00"),
      shown: "Unpublished 2026-11-23",
    },
    {
      name: "today when the Stand stopped before it",
      plan: plan(),
      now: moment("2026-11-23", "07:00"),
      shown: "Unpublished 2026-11-23",
    },
    {
      name: "nothing without a lesson ahead or a Stand",
      plan: plan({ coveredUntil: undefined }),
      now: moment("2026-11-20", "16:00"),
      shown: "None",
    },
  ])("shows $name", ({ plan, now, shown }) => {
    expect(describeShown(Timetable.shown(plan, now))).toBe(shown);
  });
});

describe("Timetable.goodNews", () => {
  const day = "2026-11-18";

  const said = (text: string): Partial<Timetable.Timed> => ({
    ...cancelled,
    change: { kind: "Cancelled", previousTeacherIds: [], previousRoomIds: [], text },
  });

  const wroteMore: Partial<Timetable.Timed> = { ...cancelled, hasOtherText: true };

  const released: Partial<Timetable.Timed> = {
    status: "Changed",
    change: { kind: "Released", previousTeacherIds: [], previousRoomIds: [], text: "Freisetzung" },
  };

  const chemistry = (more: Partial<Timetable.Timed> = cancelled) =>
    lesson(`${day} 8:00-9:30 ch`, more);

  const english = (more: Partial<Timetable.Timed> = cancelled) =>
    lesson(`${day} 9:50-11:20 en`, more);

  const german = lesson(`${day} 11:40-13:10 de`);
  const exam = { ...chemistry({}), kind: "Klausur" };

  const afternoon = lesson(`${day} 15:00-16:30 ma`, {
    exam: { ...lesson(`${day} 15:00-16:30 ma`), kind: "Klausur" },
  });

  const winter = { start: date("2026-08-01"), end: date("2027-01-31") };

  it.each<{
    readonly name: string;
    readonly lessons: ReadonlyArray<Listed>;
    readonly plan?: Partial<Timetable.Plan<Listed>>;
    readonly news: string;
  }>([
    { name: "every lesson off", lessons: [chemistry(), english()], news: "Off" },
    { name: "one lesson, and it is off", lessons: [chemistry()], news: "Off" },
    {
      name: "every lesson off, one by Freisetzung",
      lessons: [chemistry(released), english()],
      news: "Off",
    },
    {
      name: "every lesson off with the word Entfall",
      lessons: [chemistry(said("Entfall"))],
      news: "Off",
    },
    {
      name: "every lesson off, one with work to do",
      lessons: [chemistry(said("Aufgaben")), english()],
      news: "none",
    },
    {
      name: "every lesson off, one with a text the import dropped",
      lessons: [chemistry(wroteMore), english()],
      news: "none",
    },
    {
      name: "the first off, a later one off with a text the import dropped",
      lessons: [chemistry(), english({}), lesson(`${day} 11:40-13:10 de`, wroteMore)],
      news: "Late ch",
    },
    {
      name: "every lesson off, and an exam without one before them",
      lessons: [english()],
      plan: { exams: [chemistry({ exam })] },
      news: "none",
    },
    {
      name: "every lesson off, and an exam without one after them",
      lessons: [chemistry(), english()],
      plan: { exams: [afternoon] },
      news: "Late ch, en",
    },
    { name: "the first lesson off", lessons: [chemistry(), english({}), german], news: "Late ch" },
    { name: "the first two off", lessons: [chemistry(), english(), german], news: "Late ch, en" },
    {
      name: "the first off, an exam takes its time",
      lessons: [chemistry({ ...cancelled, exam }), german],
      news: "none",
    },
    {
      name: "the first off, with work to do",
      lessons: [chemistry(said("EVA")), german],
      news: "none",
    },
    {
      name: "the first off, another at its time",
      lessons: [chemistry(), lesson(`${day} 8:00-9:30 sp`), german],
      news: "none",
    },
    {
      name: "the first off, another beginning within it",
      lessons: [chemistry(), lesson(`${day} 8:45-9:30 sp`)],
      news: "none",
    },
    { name: "one in the middle off", lessons: [chemistry({}), english(), german], news: "none" },
    { name: "the last off", lessons: [chemistry({}), english()], news: "none" },
    { name: "nothing off", lessons: [chemistry({}), german], news: "none" },
    { name: "no lesson", lessons: [], news: "none" },
    {
      name: "every lesson off, others on their way",
      lessons: [chemistry()],
      plan: { unsure: winter },
      news: "none",
    },
    {
      name: "the first off, a course missing",
      lessons: [chemistry(), german],
      plan: { lacking: winter },
      news: "none",
    },
  ])("$name: $news", ({ lessons, plan, news }) => {
    const held = { lessons, closures: [], coveredUntil: date("2026-11-27"), ...plan };

    expect(
      Option.match(Timetable.goodNews(held, date(day)), {
        onNone: () => "none",
        onSome: (each) =>
          each._tag === "Off"
            ? "Off"
            : `Late ${each.missed.map(({ courseId }) => courseId).join(", ")}`,
      }),
    ).toBe(news);
  });

  it.each([
    { name: "every lesson off", last: cancelled, exams: [], end: "11:20" },
    { name: "the last lesson off", last: cancelled, exams: [], taught: true, end: "9:30" },
    { name: "an exam without a lesson", taught: true, last: {}, exams: [afternoon], end: "16:30" },
    {
      name: "a lesson off for its exam",
      taught: true,
      last: { ...cancelled, exam },
      exams: [],
      end: "11:20",
    },
    {
      name: "every lesson off, the first for its exam",
      start: { ...cancelled, exam },
      last: cancelled,
      exams: [],
      end: "9:30",
    },
  ])("keeps a day with $name on the page until $end", ({ taught, start, last, exams, end }) => {
    const plan = {
      lessons: [
        chemistry(start ?? (taught === true ? {} : cancelled)),
        english(last),
        lesson("2026-11-19 8:00-9:30 ma"),
      ],
      exams,
      closures: [],
      coveredUntil: date("2026-11-27"),
    };

    const at = (time: number) =>
      describeShown(Timetable.shown(plan, { date: date(day), time })).slice(0, 14);

    const { time } = moment(day, end);

    expect([at(time - 60_000), at(time)]).toEqual(["Day 2026-11-18", "Day 2026-11-19"]);
  });
});

describe("Timetable.nextLesson", () => {
  const friday = (more: Partial<Timetable.Timed> = {}) => [
    ...week.filter(({ id }) => id !== "2026-11-20 8:00-9:30 ma"),
    lesson("2026-11-20 8:00-9:30 ma", more),
    lesson("2026-11-23 8:00-9:30 ma"),
  ];

  const nextWeek = { coveredUntil: date("2026-11-27") };

  it.each([
    {
      name: "the course's next lesson",
      plan: plan(),
      next: "2026-11-20 8:00-9:30 ma",
    },
    {
      name: "one on a later day, not a lesson later the same day",
      plan: plan({ lessons: [...week, lesson("2026-11-18 13:50-14:35 ma")] }),
      next: "2026-11-20 8:00-9:30 ma",
    },
    {
      name: "past a cancelled lesson",
      plan: plan({ lessons: friday(cancelled), ...nextWeek }),
      next: "2026-11-23 8:00-9:30 ma",
    },
    {
      name: "past a released one",
      plan: plan({
        lessons: friday({
          status: "Changed",
          change: { kind: "Released", previousTeacherIds: [], previousRoomIds: [] },
        }),
        ...nextWeek,
      }),
      next: "2026-11-23 8:00-9:30 ma",
    },
    {
      name: "past a closure",
      plan: plan({
        lessons: friday(),
        closures: [
          {
            name: "Brückentag",
            dates: [{ start: date("2026-11-20"), end: date("2026-11-20") }],
          },
        ],
        ...nextWeek,
      }),
      next: "2026-11-23 8:00-9:30 ma",
    },
    {
      name: "none past the last day published",
      plan: plan({ lessons: friday(cancelled) }),
      next: "none",
    },
    {
      name: "one from today on, when the lesson after has passed",
      plan: plan(),
      after: "2026-11-16",
      today: "2026-11-20",
      next: "2026-11-20 8:00-9:30 ma",
    },
  ])("finds $name", ({ plan: held, after = "2026-11-18", today = "2026-11-18", next }) => {
    expect(
      Option.match(Timetable.nextLesson(held, Course.Id.make("ma"), date(after), date(today)), {
        onNone: () => "none",
        onSome: ({ id }) => id,
      }),
    ).toBe(next);
  });
});

/** A week's columns as `"Mo: de 8:00-9:30 1/2, ma 8:45-9:30 2/2"`, `"Mi: Ferien until 2026-11-20"`. */
const describeWeek = (week: Timetable.Week<Listed>) => {
  const names = ["Mo", "Di", "Mi", "Do", "Fr", "Sa"];

  const columns = week.columns.map((column) => {
    const name = names[CivilTime.dayOfWeek(column.date) - 1] ?? "";

    switch (column._tag) {
      case "Open":
        return `${name}: ${column.lessons
          .map(
            ({ lesson, lane, lanes }) =>
              `${lesson.courseId} ${DateText.time(lesson.start)}-${DateText.time(lesson.end)}${
                lanes === 1 ? "" : ` ${String(lane + 1)}/${String(lanes)}`
              }`,
          )
          .join(", ")}`;
      case "Closed":
        return `${name}: ${column.name} until ${CivilTime.format(column.until)}`;
      case "Unpublished":
        return `${name}: unpublished`;
      case "Expired":
        return `${name}: expired`;
    }
  });

  const hours = Option.match(week.hours, {
    onNone: () => "no hours",
    onSome: ({ start, end, starts }) =>
      `${DateText.time(start)}-${DateText.time(end)} at ${starts.map(DateText.time).join(" ")}`,
  });

  return [...columns, hours];
};

// The exam after the last lesson, alone on its day, and on a Saturday.
it("lets a day last until its last exam ends, also of one in a lesson that is off", () => {
  const exam = (text: string) => ({ ...lesson(text), exam: { ...lesson(text), kind: "Klausur" } });
  const first = lesson("2026-11-18 8:00-9:30 ma");
  const next = lesson("2026-11-19 8:00-9:30 ma");

  const until = (plan: Partial<Timetable.Plan<Listed>>, day: string, time: string) =>
    describeShown(
      Timetable.shown(
        { lessons: [first, next], closures: [], coveredUntil: date("2026-11-27"), ...plan },
        moment(day, time),
      ),
    ).slice(0, 14);

  const alone = { exams: [exam("2026-11-18 15:00-16:30 bi")] };
  const isOff = { status: "Cancelled" } as const;
  const held = { lessons: [first, { ...exam("2026-11-18 9:50-11:20 bi"), ...isOff }, next] };
  const weekend = { exams: [exam("2026-11-21 10:00-12:00 bi")] };

  expect([
    until(alone, "2026-11-18", "16:29"),
    until(alone, "2026-11-18", "16:30"),
    until(held, "2026-11-18", "11:19"),
    until(held, "2026-11-18", "11:20"),
    until(weekend, "2026-11-20", "12:00"),
  ]).toEqual([
    "Day 2026-11-18",
    "Day 2026-11-19",
    "Day 2026-11-18",
    "Day 2026-11-19",
    "Day 2026-11-21",
  ]);
});

describe("Timetable.week", () => {
  const monday = date("2026-11-16");

  it("draws Monday to Friday with the week's hours, labelled at each start", () => {
    expect(describeWeek(Timetable.week(plan(), monday, monday))).toEqual([
      "Mo: ma 8:00-9:30, de 9:50-11:20",
      "Di: en 8:00-9:30, sf 13:50-14:35",
      "Mi: de 8:00-9:30, ma 9:50-11:20, bi 11:40-13:10, sp 13:50-15:20",
      "Do: ku 8:00-9:30, ge 11:40-13:10",
      "Fr: ma 8:00-9:30",
      "8:00-15:20 at 8:00 9:50 11:40 13:50",
    ]);
  });

  it.each([
    {
      name: "joins double periods and puts overlapping lessons side by side",
      plan: plan({
        lessons: [
          lesson("2026-11-16 8:00-8:45 ma"),
          lesson("2026-11-16 8:45-9:30 ma"),
          lesson("2026-11-16 8:00-8:45 de"),
          lesson("2026-11-16 8:45-9:30 bi"),
          lesson("2026-11-16 9:50-11:20 en"),
          lesson("2026-11-16 9:50-10:35 ge"),
          lesson("2026-11-16 10:35-11:20 ku"),
        ],
      }),
      week: [
        "Mo: de 8:00-8:45 1/2, ma 8:00-9:30 2/2, bi 8:45-9:30 1/2, en 9:50-11:20 1/2, ge 9:50-10:35 2/2, ku 10:35-11:20 2/2",
        "Di: ",
        "Mi: ",
        "Do: ",
        "Fr: ",
        "8:00-11:20 at 8:00 8:45 9:50 10:35",
      ],
    },
    {
      name: "adds Saturday only when a lesson takes place on it",
      plan: plan({
        lessons: [
          lesson("2026-11-16 8:00-9:30 ma"),
          lesson("2026-11-21 9:50-11:20 sp"),
          lesson("2026-11-22 7:00-8:00 de"),
        ],
        coveredUntil: date("2026-11-27"),
      }),
      week: [
        "Mo: ma 8:00-9:30",
        "Di: ",
        "Mi: ",
        "Do: ",
        "Fr: ",
        "Sa: sp 9:50-11:20",
        "8:00-11:20 at 8:00 9:50",
      ],
    },
    {
      name: "closes the days of a closure and hides what the device still holds for them",
      plan: plan({
        closures: [
          {
            name: "Weihnachtsferien",
            dates: [{ start: date("2026-11-18"), end: date("2027-01-09") }],
          },
        ],
      }),
      week: [
        "Mo: ma 8:00-9:30, de 9:50-11:20",
        "Di: en 8:00-9:30, sf 13:50-14:35",
        "Mi: Weihnachtsferien until 2027-01-09",
        "Do: Weihnachtsferien until 2027-01-09",
        "Fr: Weihnachtsferien until 2027-01-09",
        "8:00-14:35 at 8:00 9:50 13:50",
      ],
    },
    {
      name: "marks the days after the last one published, lessons or not",
      plan: plan({ coveredUntil: date("2026-11-18") }),
      week: [
        "Mo: ma 8:00-9:30, de 9:50-11:20",
        "Di: en 8:00-9:30, sf 13:50-14:35",
        "Mi: de 8:00-9:30, ma 9:50-11:20, bi 11:40-13:10, sp 13:50-15:20",
        "Do: unpublished",
        "Fr: unpublished",
        "8:00-15:20 at 8:00 9:50 11:40 13:50",
      ],
    },
    {
      name: "has no hours in a week without lessons",
      plan: plan({ coveredUntil: date("2026-11-13") }),
      week: [
        "Mo: unpublished",
        "Di: unpublished",
        "Mi: unpublished",
        "Do: unpublished",
        "Fr: unpublished",
        "no hours",
      ],
    },
    {
      // Four weeks on, the server has removed Monday and Tuesday. A Wednesday without school
      // inside the four weeks stays an open day.
      name: "tells a closure, a day the server no longer keeps and a day without lessons apart",
      today: "2026-12-16",
      plan: plan({
        lessons: week.filter((each) => CivilTime.order(each.date, date("2026-11-19")) >= 0),
        closures: [
          { name: "Brückentag", dates: [{ start: date("2026-11-17"), end: date("2026-11-17") }] },
        ],
      }),
      week: [
        "Mo: expired",
        "Di: Brückentag until 2026-11-17",
        "Mi: ",
        "Do: ku 8:00-9:30, ge 11:40-13:10",
        "Fr: ma 8:00-9:30",
        "8:00-13:10 at 8:00 11:40",
      ],
    },
    {
      name: "shows what the device still holds from before the oldest day kept, as after a week offline",
      today: "2026-12-30",
      plan: plan(),
      week: [
        "Mo: ma 8:00-9:30, de 9:50-11:20",
        "Di: en 8:00-9:30, sf 13:50-14:35",
        "Mi: de 8:00-9:30, ma 9:50-11:20, bi 11:40-13:10, sp 13:50-15:20",
        "Do: ku 8:00-9:30, ge 11:40-13:10",
        "Fr: ma 8:00-9:30",
        "8:00-15:20 at 8:00 9:50 11:40 13:50",
      ],
    },
    {
      name: "expires a whole week the device no longer holds, also after an old Stand of a device offline for weeks",
      today: "2026-12-30",
      plan: plan({ lessons: [], coveredUntil: date("2026-11-13") }),
      week: ["Mo: expired", "Di: expired", "Mi: expired", "Do: expired", "Fr: expired", "no hours"],
    },
    {
      name: "keeps a day unpublished while the device holds lessons for it after its old Stand",
      today: "2026-12-30",
      plan: plan({ coveredUntil: date("2026-11-17") }),
      week: [
        "Mo: ma 8:00-9:30, de 9:50-11:20",
        "Di: en 8:00-9:30, sf 13:50-14:35",
        "Mi: unpublished",
        "Do: unpublished",
        "Fr: unpublished",
        "8:00-14:35 at 8:00 9:50 13:50",
      ],
    },
  ])("$name", ({ plan, week, today = "2026-11-16" }) => {
    expect(describeWeek(Timetable.week(plan, monday, date(today)))).toEqual(week);
  });

  it("keeps the halves of double periods apart for the day list's free periods", () => {
    const halves = [lesson("2026-11-16 8:00-8:45 ma"), lesson("2026-11-16 8:45-9:30 ma")];

    expect(Timetable.week(plan({ lessons: halves }), monday, monday).published).toEqual(halves);
  });
});

describe("Timetable.hours", () => {
  it.each([
    { name: "every week's lessons", more: {}, hours: "8:00-17:00" },
    {
      name: "none on a Sunday",
      more: { lessons: [lesson("2026-11-22 7:00-8:00 de")] },
      hours: "none",
    },
    {
      name: "none after the last day published or in a closure",
      more: {
        coveredUntil: date("2026-11-20"),
        closures: [
          { name: "Studientag", dates: [{ start: date("2026-11-18"), end: date("2026-11-18") }] },
        ],
      },
      hours: "8:00-14:35",
    },
  ])("spans $name", ({ more, hours }) => {
    const later = lesson("2026-11-27 15:30-17:00 sp");

    const spanned = Timetable.hours(
      plan({ lessons: [...week, later], coveredUntil: date("2026-11-27"), ...more }),
    );

    expect(
      Option.match(spanned, {
        onNone: () => "none",
        onSome: ({ start, end }) => `${DateText.time(start)}-${DateText.time(end)}`,
      }),
    ).toBe(hours);
  });
});

describe("Timetable.schoolWeek", () => {
  it.each([
    { day: "2026-11-16", monday: "2026-11-16" },
    { day: "2026-11-20", monday: "2026-11-16" },
    { day: "2026-11-21", monday: "2026-11-23" },
    { day: "2026-11-22", monday: "2026-11-23" },
  ])("opens $monday on $day", ({ day, monday }) => {
    expect(CivilTime.format(Timetable.schoolWeek(date(day)))).toBe(monday);
  });
});

describe("Timetable.age", () => {
  const zone = School.defaultTimeZone;

  // 18 November 2026 in Berlin is UTC+1.
  const berlin = (day: string, time: string, offset = "+01:00") =>
    Date.parse(`${day}T${time}:00${offset}`);

  it.each([
    {
      name: "is quiet up to an hour",
      read: berlin("2026-11-18", "09:30"),
      now: berlin("2026-11-18", "10:30"),
      age: "fresh",
    },
    {
      name: "says when it read after an hour",
      read: berlin("2026-11-18", "09:29"),
      now: berlin("2026-11-18", "10:30"),
      age: "2026-11-18 9:29",
    },
    {
      name: "is quiet at night, when the import sleeps",
      read: berlin("2026-11-18", "21:20"),
      now: berlin("2026-11-18", "23:30"),
      age: "fresh",
    },
    {
      name: "says at night what was old in the evening already",
      read: berlin("2026-11-18", "20:50"),
      now: berlin("2026-11-18", "22:00"),
      age: "2026-11-18 20:50",
    },
    {
      name: "says before the first bus that the last read is two days old",
      read: berlin("2026-11-16", "21:50"),
      now: berlin("2026-11-18", "05:50"),
      age: "2026-11-16 21:50",
    },
    {
      name: "is quiet until 06:00",
      read: berlin("2026-11-18", "21:50"),
      now: berlin("2026-11-19", "05:59"),
      age: "fresh",
    },
    {
      name: "is quiet after the nightly run",
      read: berlin("2026-11-19", "05:30"),
      now: berlin("2026-11-19", "05:40"),
      age: "fresh",
    },
    {
      name: "is quiet in the night that has an hour more",
      read: berlin("2026-10-24", "21:20", "+02:00"),
      now: berlin("2026-10-25", "05:20"),
      age: "fresh",
    },
    {
      name: "says yesterday's read from 06:00, when the nightly run failed",
      read: berlin("2026-11-18", "21:50"),
      now: berlin("2026-11-19", "06:00"),
      age: "2026-11-18 21:50",
    },
    {
      name: "allows a clock a few minutes behind",
      read: berlin("2026-11-18", "09:30"),
      now: berlin("2026-11-18", "09:20"),
      age: "fresh",
    },
    {
      name: "says that a clock is behind the last read",
      read: berlin("2026-11-18", "07:30"),
      now: berlin("2026-11-17", "07:35"),
      age: "clock behind",
    },
  ])("$name", ({ read, now, age }) => {
    expect(
      Option.match(Timetable.age(read, School.now({ timeZone: zone }, now)), {
        onNone: () => "fresh",
        onSome: Timetable.Age.$match({
          Old: ({ read: { date, time } }) => `${CivilTime.format(date)} ${DateText.time(time)}`,
          ClockBehind: () => "clock behind",
        }),
      }),
    ).toBe(age);
  });
});
