import { describe, expect, it } from "@effect/vitest";
import { type CivilTime, Course, DateText, type Lesson, Room, Teacher, Timetable } from "@stu/core";
import * as Option from "effect/Option";
import * as Calendar from "temporal-polyfill/fns/Calendar";
import * as PlainDateFns from "temporal-polyfill/fns/PlainDate";

import { AgendaItem } from "./AgendaItem.ts";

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

// Wednesday, 18 November 2026, the mocks' day.
const wednesday = "2026-11-18";

const names: AgendaItem.Names = {
  teachers: new Map([
    ["bra", "Brandt"],
    ["vos", "Voss"],
  ]),
  rooms: new Map([
    ["a101", "A101"],
    ["nw1", "NW1"],
    ["nw3", "NW3"],
  ]),
};

/** Mathematik from 09:50 to 11:20 with Brandt in A101, unless `more` says otherwise. */
const lesson = (more: Partial<AgendaItem.Source> = {}): AgendaItem.Source => ({
  id: "ma",
  courseId: Course.Id.make("ma"),
  course: "MA-1",
  subject: Option.some({ name: "Mathematik", shortName: "MA" }),
  date: date(wednesday),
  start: at("09:50"),
  end: at("11:20"),
  teacherIds: [Teacher.Id.make("bra")],
  roomIds: [Room.Id.make("a101")],
  status: "Regular",
  ...more,
});

const changed = (
  kind: Lesson.ChangeKind,
  previous: { readonly teachers?: ReadonlyArray<string>; readonly rooms?: ReadonlyArray<string> },
  text?: string,
): Pick<AgendaItem.Source, "status" | "change"> => {
  const change = {
    kind,
    previousTeacherIds: (previous.teachers ?? []).map((id) => Teacher.Id.make(id)),
    previousRoomIds: (previous.rooms ?? []).map((id) => Room.Id.make(id)),
  };

  return {
    status: kind === "Cancelled" ? "Cancelled" : "Changed",
    change: text === undefined ? change : { ...change, text },
  };
};

const day = (on: string, rows: ReadonlyArray<Timetable.Row<AgendaItem.Source>> = []) =>
  Timetable.Shown.Day({ date: date(on), rows });

describe("AgendaItem", () => {
  it("dims a lesson that is over, counts down the running one, and leaves a later one as it is", () => {
    const word = (time: string) => {
      const item = AgendaItem.lesson(lesson(), names, moment(wednesday, time), []);

      return item.kind === "lesson" ? [item.time, item.phase, item.remaining] : [];
    };

    expect([word("09:00"), word("09:50"), word("10:30"), word("11:19"), word("11:20")]).toEqual([
      ["9:50 bis 11:20", "later", undefined],
      ["9:50 bis 11:20", "now", "Noch 90 Minuten"],
      ["9:50 bis 11:20", "now", "Noch 50 Minuten"],
      ["9:50 bis 11:20", "now", "Noch 1 Minute"],
      ["9:50 bis 11:20", "past", undefined],
    ]);
  });

  it("says Hausaufgabe offen on a lesson ahead whose course has homework due that day", () => {
    const homework = [
      { id: "h", courseId: "ma", dueOn: date(wednesday) },
      { id: "g", courseId: "de", dueOn: date("2026-11-19") },
    ];

    const open = (source: Partial<AgendaItem.Source>, time: string) => {
      const item = AgendaItem.lesson(lesson(source), names, moment(wednesday, time), homework);

      return item.kind === "lesson" && item.homework === true;
    };

    expect([
      open({}, "08:00"),
      open({}, "10:30"),
      open({}, "11:20"),
      open({ courseId: Course.Id.make("de") }, "08:00"),
      open({ courseId: Course.Id.make("de"), date: date("2026-11-19") }, "08:00"),
    ]).toEqual([true, true, false, false, true]);
  });

  it("writes out a lesson's sheet: its day, the change, the phrase, and the next lesson", () => {
    const sheet = (source: Partial<AgendaItem.Source>, next = Option.none<AgendaItem.Source>()) => {
      const { day, hours, note, off, phrase, due } = AgendaItem.detail(
        lesson(source),
        names,
        next,
        date(wednesday),
      );

      return { day, hours, note, off, phrase, due };
    };

    expect(
      sheet(
        { teacherIds: [Teacher.Id.make("vos")], ...changed("Substitution", { teachers: ["bra"] }) },
        Option.some(lesson({ date: date("2026-11-20"), start: at("08:00") })),
      ),
    ).toEqual({
      day: "Mittwoch, 18.\u00A0November",
      hours: "9:50 bis 11:20",
      note: "Vertretung",
      off: undefined,
      phrase: undefined,
      due: "Fällig zur nächsten Stunde: Fr,\u00A020.11., 8:00",
    });

    expect([
      sheet({ roomIds: [Room.Id.make("nw3")], ...changed("RoomChange", { rooms: ["nw1"] }) }).note,
      sheet(changed("Other", {}, "Exkursion")).phrase,
      sheet(changed("Moved", {}, "Exkursion")).phrase,
      sheet(changed("Substitution", { teachers: ["bra"] }, "Vertretung")).phrase,
      sheet(changed("Cancelled", {}, "Klassenfahrt")).off,
      sheet({}).due,
    ]).toEqual([
      "Raumänderung",
      undefined,
      "Exkursion",
      undefined,
      "Entfall",
      "Die nächste Stunde steht noch nicht im Plan.",
    ]);
  });

  it("says in the sheet that the school wrote more than the import may show", () => {
    const told = (source: Partial<AgendaItem.Source>) =>
      AgendaItem.detail(lesson(source), names, Option.none(), date(wednesday)).elsewhere;

    expect([
      told({ ...changed("Cancelled", {}), hasOtherText: true }),
      told({ ...changed("RoomChange", {}), hasOtherText: true }),
      told(changed("Cancelled", {})),
    ]).toEqual([
      "Deine Schule hat etwas dazugeschrieben. Du findest es in WebUntis.",
      "Deine Schule hat etwas dazugeschrieben. Du findest es in WebUntis.",
      undefined,
    ]);
  });

  it("names the exam written in a lesson on its row, and on its sheet with its time where that isn't the lesson's", () => {
    const unnamed: Timetable.Written = {
      courseId: Course.Id.make("ma"),
      date: date(wednesday),
      start: at("09:50"),
      end: at("10:35"),
    };

    const exam = (kind?: string, end = "10:35") =>
      lesson({
        exam: { ...unnamed, end: at(end), ...(kind === undefined ? undefined : { kind }) },
      });

    const onSheet = (source: AgendaItem.Source) =>
      AgendaItem.detail(source, names, Option.none(), date(wednesday)).exam;

    const now = moment(wednesday, "08:00");

    expect({
      row: AgendaItem.lesson(exam("Klausur Sek2"), names, now, []).exam,
      sheet: onSheet(exam("Lernkontrolle")),
      wholeLesson: onSheet(exam("Lernkontrolle", "11:20")),
      unnamed: AgendaItem.lesson(exam(), names, now, []).exam,
      none: AgendaItem.lesson(lesson(), names, now, []).exam,
    }).toEqual({
      row: "Klausur Sek2",
      sheet: "Lernkontrolle, 9:50 bis 10:35",
      wholeLesson: "Lernkontrolle",
      unnamed: "Klausur",
      none: undefined,
    });
  });

  it("names a change in the note, or beside the subject it strikes", () => {
    const word = (source: Partial<AgendaItem.Source>) => {
      const item = AgendaItem.lesson(lesson(source), names, moment(wednesday, "08:00"), []);

      return item.kind === "lesson" ? `${item.note ?? "-"} / ${item.off ?? "-"}` : "";
    };

    expect([
      word({}),
      word(changed("Cancelled", {})),
      word({ status: "Cancelled" }),
      word(changed("Cancelled", {}, "Aufgaben")),
      word(changed("Cancelled", {}, "Entfall")),
      // Its pill says "Klausur" already.
      word({ ...changed("Cancelled", {}, "Klausur"), exam: { ...lesson({}), kind: "Klausur" } }),
      word(changed("Released", {})),
      word(changed("Substitution", { teachers: ["bra"] })),
      word(changed("Supervised", {})),
      word(changed("RoomChange", { rooms: ["nw1"] })),
      word(changed("Moved", {})),
      word({ status: "Added", change: changed("Other", {}).change }),
      word(changed("Other", {}, "Exkursion")),
      word(changed("Other", {})),
      word({ teacherIds: [], ...changed("Other", { teachers: ["bra"] }) }),
      word({ teacherIds: [], ...changed("Other", { teachers: ["bra"] }, "EVA") }),
    ]).toEqual([
      "- / -",
      "- / Entfall",
      "- / Entfall",
      "Aufgaben / Entfall",
      "- / Entfall",
      "- / Entfall",
      "- / Freisetzung",
      "Vertretung / -",
      "Betreuung / -",
      "Raumänderung / -",
      "Verlegt / -",
      "Extra / -",
      "Exkursion / -",
      "Geändert / -",
      "Vertretung offen / -",
      "EVA / -",
    ]);
  });

  it("shows a teacher or room that changed beside the one before, and leaves out unknown ids", () => {
    const who = (source: Partial<AgendaItem.Source>) => {
      const item = AgendaItem.lesson(lesson(source), names, moment(wednesday, "08:00"), []);

      return item.kind === "lesson" ? { teacher: item.teacher, room: item.room } : {};
    };

    expect(who({})).toEqual({ teacher: { now: "Brandt" }, room: { now: "A101" } });

    expect(
      who({
        teacherIds: [Teacher.Id.make("vos")],
        ...changed("Substitution", { teachers: ["bra"] }),
      }),
    ).toEqual({ teacher: { now: "Voss", was: "Brandt" }, room: { now: "A101" } });

    expect(
      who({ roomIds: [Room.Id.make("nw3")], ...changed("RoomChange", { rooms: ["nw1"] }) }),
    ).toEqual({ teacher: { now: "Brandt" }, room: { now: "NW3", was: "NW1" } });

    // Supervision without a teacher named, and a room the device doesn't know.
    expect(
      who({
        teacherIds: [],
        roomIds: [Room.Id.make("gone")],
        ...changed("Supervised", { teachers: ["bra"] }),
      }),
    ).toEqual({ teacher: { now: "", was: "Brandt" }, room: undefined });
  });

  it("heads the card with the day it shows, and fills a free period", () => {
    const heading = (on: string) =>
      AgendaItem.agenda(day(on), names, moment(wednesday, "16:00"), []).heading;

    expect(
      [wednesday, "2026-11-19", "2026-11-23", "2026-11-25", "2027-01-04"].map(heading),
    ).toEqual([
      "Das steht heute an:",
      "Das steht morgen an:",
      "Das steht am Montag an:",
      "Das steht am Mi,\u00A025.11. an:",
      "Das steht am Mo,\u00A04.1. an:",
    ]);

    const rows = AgendaItem.agenda(
      day(wednesday, [Timetable.Row.Free({ start: at("11:40"), end: at("13:10") })]),
      names,
      moment(wednesday, "08:00"),
      [],
    ).card?.items;

    expect(rows).toEqual([{ kind: "free", id: "free-42000000", time: "11:40 bis 13:10" }]);
  });

  it("says when the school hasn't published the next school day yet", () => {
    const unpublished = (on: string) =>
      AgendaItem.agenda(
        Timetable.Shown.Unpublished({ date: date(on) }),
        names,
        moment(wednesday, "16:00"),
        [],
      );

    expect(unpublished("2026-11-23")).toEqual({
      heading: "Das steht am Montag an:",
      card: { items: [], notice: { lines: ["Für Montag steht hier noch nichts."] } },
    });

    expect(unpublished("2026-11-19").card?.notice?.lines).toEqual([
      "Für morgen steht hier noch nichts.",
    ]);
  });

  it("names the closure in the card alone, and says when and how school resumes", () => {
    const closed = (
      today: string,
      name: string,
      until: string,
      resumes: string,
      first: Option.Option<AgendaItem.Source>,
      opens = true,
    ) =>
      AgendaItem.agenda(
        Timetable.Shown.Closed({
          name,
          since: date("2026-10-12"),
          until: date(until),
          resumes: date(resumes),
          first,
          opens,
        }),
        names,
        moment(today, "09:00"),
        [],
      );

    const resumesWith = lesson({ date: date("2026-11-02"), start: at("08:00") });

    expect(
      closed("2026-10-28", "Herbstferien", "2026-10-30", "2026-11-02", Option.some(resumesWith)),
    ).toEqual({
      heading: undefined,
      card: {
        items: [],
        notice: {
          title: "Herbstferien bis Freitag, 30.\u00A0Oktober",
          lines: [
            "Weiter geht’s am Montag, 2.\u00A0November.",
            "Um 8:00 mit Mathematik, Raum\u00A0A101.",
          ],
        },
      },
    });

    // On its last day the closure needs no end, and a lesson without a room is named alone.
    expect(
      closed(
        wednesday,
        "Buß- und Bettag",
        wednesday,
        "2026-11-19",
        Option.some(lesson({ roomIds: [] })),
      ),
    ).toEqual({
      heading: undefined,
      card: {
        items: [],
        notice: {
          title: "Buß- und Bettag",
          lines: ["Weiter geht’s morgen.", "Um 9:50 mit Mathematik."],
        },
      },
    });

    // A missing course may meet before it, so the day isn't said to begin with it.
    expect(
      closed(wednesday, "Buß- und Bettag", wednesday, "2026-11-19", Option.some(lesson({})), false)
        .card?.notice?.lines,
    ).toEqual(["Weiter geht’s morgen.", "Um 9:50 Mathematik, Raum\u00A0A101."]);

    const written = { ...lesson({}), exam: { ...lesson({}), kind: "Klausur Sek2" } };

    expect(
      closed(wednesday, "Buß- und Bettag", wednesday, "2026-11-19", Option.some(written)).card
        ?.notice?.lines,
    ).toEqual(["Weiter geht’s morgen.", "Um 9:50 mit Mathematik, Klausur."]);

    // Not yet published: when, but not with what.
    expect(
      closed("2026-12-28", "Weihnachtsferien", "2027-01-08", "2027-01-11", Option.none()).card
        ?.notice,
    ).toEqual({
      title: "Weihnachtsferien bis Freitag, 8.\u00A0Januar",
      lines: ["Weiter geht’s am Montag, 11.\u00A0Januar."],
    });
  });

  it("hides the card without a timetable and names today in the hero", () => {
    expect(
      AgendaItem.agenda(Timetable.Shown.None(), names, moment(wednesday, "09:00"), []),
    ).toEqual({
      heading: "Mittwoch, 18.\u00A0November",
      card: undefined,
    });
  });

  it("dates the Stand and says what an old one may miss, online and offline", () => {
    const today = date(wednesday);

    expect([
      AgendaItem.stand(moment(wednesday, "07:40"), today, false),
      AgendaItem.stand(moment("2026-11-17", "15:05"), today, true),
      AgendaItem.stand(moment("2026-11-13", "06:30"), today, true),
    ]).toEqual([
      { title: "Stand: heute, 7:40", hint: "Neuere Vertretungen fehlen vielleicht." },
      {
        title: "Stand: gestern, 15:05",
        hint: "Neuere Vertretungen siehst du erst, wenn du wieder online bist.",
      },
      {
        title: "Stand: Fr,\u00A013.11., 6:30",
        hint: "Neuere Vertretungen siehst du erst, wenn du wieder online bist.",
      },
    ]);
  });
});

// A student who never answered for the Halbjahr finds the way to the courses here, once no lesson is left.
it("keeps the line that explains a day without lessons, and its list, while they may be missing", () => {
  const unsure = { start: date("2027-02-01"), end: date("2027-03-31") };
  const now = moment("2027-02-10", "09:00");
  const plan = { lessons: [], closures: [], coveredUntil: date("2027-02-26"), unsure };
  const shown = Timetable.shown<AgendaItem.Source>(plan, now);
  const notes = [{ dates: unsure, text: "Es fehlt etwas.", answers: "summer", explains: true }];

  expect(AgendaItem.lastCoursesOf(shown, notes)?.answers).toBe("summer");
  expect(AgendaItem.lastCoursesOf(shown, [{ dates: unsure, text: "Bisher." }])).toBeUndefined();
  expect(AgendaItem.agenda(shown, names, now, [])).toEqual({
    heading: DateText.long(now.date),
    card: { items: [] },
  });
});

// Musik was added offline: the page withholds what may be wrong, and says why.
it("says which lessons are awaited wherever it withholds the next ones for them", () => {
  const year = { start: date("2026-08-01"), end: date("2027-07-31") };
  const later = { start: date("2027-02-01"), end: date("2027-07-31") };
  const ferien = { start: date("2027-01-27"), end: date("2027-01-31") };

  const says = (
    lessons: ReadonlyArray<AgendaItem.Source>,
    unsure: CivilTime.DateRange,
    more: Partial<Timetable.Plan<AgendaItem.Source>> = {},
  ) => {
    const plan = { lessons, closures: [], coveredUntil: date("2027-02-26"), unsure, ...more };
    const shown = Timetable.shown(plan, moment("2027-01-28", "09:00"));
    const notes = [{ dates: unsure, text: "Musik fehlt.", awaits: true }];

    return [shown._tag, AgendaItem.lastCoursesOf(shown, notes)?.text];
  };

  const on = (day: string) => lesson({ date: date(day) });

  expect([
    says([on("2027-01-29")], year),
    // Only the later Halbjahr misses something, so the note's dates don't hold today.
    says([on("2027-02-03")], later),
    says([on("2027-02-01")], year, { closures: [{ name: "Halbjahresferien", dates: [ferien] }] }),
    // After an offline first start everything is missing, and the page names the day alone.
    says([], year),
  ]).toEqual([
    ["Unsure", "Musik fehlt."],
    ["Unsure", "Musik fehlt."],
    ["Closed", "Musik fehlt."],
    ["Unsure", undefined],
  ]);
});

describe("AgendaItem.lastCoursesOf", () => {
  const line = AgendaItem.lastCoursesLine;
  const dates = { start: date("2027-02-01"), end: date("2027-07-31") };
  const summer = [{ dates, text: line }];

  const holidays = (first: Option.Option<AgendaItem.Source>) =>
    Timetable.Shown.Closed({
      name: "Halbjahresferien",
      since: date("2027-01-28"),
      until: date("2027-02-02"),
      resumes: date("2027-02-03"),
      first,
      opens: true,
    });

  it.each([
    {
      name: "a day of the Halbjahr read with them",
      shown: day("2027-02-03"),
      notes: summer,
      line,
    },
    { name: "a day before it", shown: day("2027-01-29"), notes: summer, line: undefined },
    {
      name: "a day once courses are chosen",
      shown: day("2027-02-03"),
      notes: [],
      line: undefined,
    },
    {
      name: "holidays that name its first lesson",
      shown: holidays(Option.some(lesson())),
      notes: summer,
      line,
    },
    {
      name: "holidays that name none",
      shown: holidays(Option.none()),
      notes: summer,
      line: undefined,
    },
    {
      name: "a day not in the plan yet",
      shown: Timetable.Shown.Unpublished({ date: date("2027-03-01") }),
      notes: summer,
      line: undefined,
    },
    {
      name: "a day without a lesson because no course is chosen",
      shown: Timetable.Shown.Unpublished({ date: date("2027-03-01") }),
      notes: [{ dates, text: AgendaItem.noCoursesLine, explains: true }],
      line: AgendaItem.noCoursesLine,
    },
  ])("$name", ({ shown, notes, line: expected }) => {
    expect(AgendaItem.lastCoursesOf(shown, notes)?.text).toBe(expected);
  });
});

it.each([
  [["Musik"], "Musik"],
  [["Kunst", "Musik"], "Kunst und Musik"],
  [["Bio", "Kunst", "Musik"], "Bio, Kunst und Musik"],
])("names the courses whose lessons wait for the server", (subjects, named) => {
  expect(AgendaItem.awaited(subjects)).toBe(
    `Die Stunden von ${named} fehlen hier noch. Dafür muss dein Gerät einmal online sein.`,
  );
});
