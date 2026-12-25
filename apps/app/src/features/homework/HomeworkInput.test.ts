import { assert, describe, expect, it } from "@effect/vitest";
import { CivilTime, Course, type Lesson, type Timetable } from "@stu/core";
import type { CourseChoice } from "@stu/domain-ui/homework/HomeworkForm";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { HomeworkInput } from "./HomeworkInput.ts";

const date = Schema.decodeSync(CivilTime.PlainDate);

// Monday, 16 November 2026.
const today = date("2026-11-16");

const filled = {
  courseId: "course-ma",
  title: "S. 112, Nr. 4 bis 7",
  description: "",
  dueOn: date("2026-11-18"),
};

const context: HomeworkInput.Context = { today, offered: ["course-ma", "course-de"] };

const current: HomeworkInput.Current = {
  courseId: "course-ph",
  title: "Versuchsprotokoll",
  description: "Mit Skizze",
  dueOn: date("2026-11-09"),
};

describe("HomeworkInput.decode", () => {
  it("decodes a filled sheet, with a blank description as none", () => {
    const valid = HomeworkInput.decode(filled, context);

    assert.deepStrictEqual(
      Option.map(valid, (v) => [v.courseId, v.title, v.description, v.dueOn.day]),
      Option.some(["course-ma", "S. 112, Nr. 4 bis 7", undefined, 18]),
    );
  });

  it.each([
    ["no Fach", { ...filled, courseId: null }],
    ["a course not chosen this term", { ...filled, courseId: "course-ph" }],
    ["no title", { ...filled, title: "" }],
    ["a title of spaces", { ...filled, title: "   " }],
    ["a title over 200", { ...filled, title: "x".repeat(201) }],
    ["a description over 4,000", { ...filled, description: "x".repeat(4001) }],
    ["no due date", { ...filled, dueOn: null }],
    ["yesterday", { ...filled, dueOn: date("2026-11-15") }],
    ["a year and a day ahead", { ...filled, dueOn: date("2027-11-17") }],
  ])("saves nothing with %s", (_, values) => {
    assert.isTrue(Option.isNone(HomeworkInput.decode(values, context)));
  });

  it.each([
    ["today", "2026-11-16"],
    ["a year ahead", "2027-11-16"],
  ])("takes %s as due date", (_, dueOn) => {
    assert.isTrue(Option.isSome(HomeworkInput.decode({ ...filled, dueOn: date(dueOn) }, context)));
  });

  it("keeps an edited homework's own past due date and dropped course valid, but no others", () => {
    const editing = { ...context, current };
    const unchanged = HomeworkInput.fromCurrent(current);

    assert.isTrue(Option.isSome(HomeworkInput.decode(unchanged, editing)));
    assert.isTrue(
      Option.isNone(HomeworkInput.decode({ ...unchanged, dueOn: date("2026-11-10") }, editing)),
    );
    assert.isTrue(
      Option.isNone(HomeworkInput.decode({ ...unchanged, courseId: "course-ku" }, editing)),
    );
  });
});

const choice = (id: string): CourseChoice => ({
  id: `course-${id}`,
  subject: id,
  short: id,
  mark: { slot: "blue", art: undefined, letters: id, seed: 1 },
});

const lesson = (id: string, day: string, hour: number, status: Lesson.Status = "Regular") => ({
  id: `${id}-${day}-${String(hour)}`,
  courseId: Course.Id.make(`course-${id}`),
  date: date(day),
  start: hour * 3_600_000,
  end: (hour + 1) * 3_600_000,
  teacherIds: [],
  roomIds: [],
  status,
});

// Monday's lessons are German, a cancelled Art, Mathematics and Biology.
const plan: Timetable.Plan<Timetable.Timed> = {
  lessons: [
    lesson("bi", "2026-11-16", 13),
    lesson("de", "2026-11-16", 8),
    lesson("ku", "2026-11-16", 9, "Cancelled"),
    lesson("ma", "2026-11-16", 10),
    lesson("de", "2026-11-18", 8),
    lesson("ma", "2026-11-20", 10),
    lesson("ma", "2026-12-02", 10),
  ],
  closures: [],
  coveredUntil: undefined,
};

const choices = ["bi", "de", "en", "ku", "ma"].map(choice);

const offer = (
  time: number,
  params: HomeworkInput.Params = {},
  held: Timetable.Plan<Timetable.Timed> | undefined = plan,
  edited?: HomeworkInput.Current,
) => {
  const moment = { date: today, time: time * 3_600_000 };

  return HomeworkInput.offer(choices, held, moment, params, edited);
};

describe("HomeworkInput.offer", () => {
  it.each([
    ["the lesson that runs, then today's before and after it", offer(10.5), "ma de bi en ku"],
    ["the lesson that ended last", offer(12), "ma de bi en ku"],
    ["today's first lesson before school", offer(7), "de ma bi en ku"],
    ["a lesson's own course", offer(12, { courseId: "course-en" }), "en ma de bi ku"],
    [
      "an edited homework's course",
      offer(12, {}, plan, { ...filled, courseId: "course-ku" }),
      "ku ma de bi en",
    ],
  ])("starts with %s", (_, { courses, course }, order) => {
    expect(courses.map(({ subject }) => subject).join(" ")).toBe(order);
    expect(course).toBe(courses[0]?.id);
  });

  it("chooses no course without a lesson today or a timetable, or for one that isn't offered", () => {
    const weekend = { ...plan, lessons: plan.lessons.slice(4) };

    expect([
      offer(10, {}, weekend).course,
      HomeworkInput.offer(choices, undefined, { date: today, time: 0 }, {}, undefined).course,
      offer(10, { courseId: "course-ph" }, weekend).course,
    ]).toEqual([undefined, undefined, undefined]);
  });

  it("knows each course's next lesson, after the lesson the homework was given in", () => {
    expect(offer(10).next).toEqual(
      new Map([
        ["course-de", date("2026-11-18")],
        ["course-ma", date("2026-11-20")],
      ]),
    );
    expect(offer(10, { givenOn: "2026-11-20" }).next.get("course-ma")).toEqual(date("2026-12-02"));
    // A param that isn't a date counts as today.
    expect(offer(10, { givenOn: "2026-13-40" }).next.get("course-ma")).toEqual(date("2026-11-20"));
  });
});

describe("HomeworkInput.values", () => {
  const held = offer(12);

  it("is ready to save once titled, due in the subject's next lesson", () => {
    const values = HomeworkInput.values(undefined, { title: "S. 112" }, held);

    expect([values.courseId, values.dueOn]).toEqual(["course-ma", date("2026-11-20")]);
    assert.isTrue(Option.isSome(HomeworkInput.decode(values, context)));
  });

  it("moves the date with the subject until a day is picked, and again after Nächste Stunde", () => {
    const touch = (draft: HomeworkInput.Draft, changes: HomeworkInput.Draft) =>
      HomeworkInput.touch(draft, changes, HomeworkInput.values(undefined, draft, held), undefined);

    const german = touch({}, { courseId: "course-de" });
    const picked = touch(german, { dueOn: date("2026-11-17") });
    const maths = touch(picked, { courseId: "course-ma" });
    const next = HomeworkInput.dueNext(maths, held.next.get("course-ma"), true);
    const due = (draft: HomeworkInput.Draft) => HomeworkInput.values(undefined, draft, held).dueOn;

    expect([german, picked, maths, next].map(due)).toEqual([
      date("2026-11-18"),
      date("2026-11-17"),
      date("2026-11-17"),
      date("2026-11-20"),
    ]);
  });

  it("keeps the subject a text was written for when the next lesson begins", () => {
    const shown = HomeworkInput.values(undefined, {}, held);
    const draft = HomeworkInput.touch({}, { title: "S. 112" }, shown, undefined);

    expect(HomeworkInput.values(undefined, draft, offer(13.5)).courseId).toBe("course-ma");
  });

  it("touches nothing but the input in an edit, whose Nächste Stunde takes the lesson's day", () => {
    const shown = HomeworkInput.values(current, {}, held);

    expect(HomeworkInput.touch({}, { title: "Neu" }, shown, current)).toEqual({
      title: "Neu",
      base: { title: current.title },
    });
    expect(HomeworkInput.dueNext({}, date("2026-11-20"), false)).toEqual({
      dueOn: date("2026-11-20"),
    });
  });
});

it("HomeworkInput.draftKey keeps a lesson's draft apart from every other one", () => {
  expect([
    HomeworkInput.draftKey(undefined, {}),
    HomeworkInput.draftKey(undefined, { courseId: "course-ma", givenOn: "2026-11-18" }),
    HomeworkInput.draftKey(undefined, { courseId: "course-ma", givenOn: "2026-11-20" }),
    HomeworkInput.draftKey("8f6a1c2e-4b1d-4c3e-9a7b-2d5e6f708192", { courseId: "course-ma" }),
  ]).toEqual([
    "new",
    "new-course-ma-2026-11-18",
    "new-course-ma-2026-11-20",
    "8f6a1c2e-4b1d-4c3e-9a7b-2d5e6f708192",
  ]);
});

describe("HomeworkInput.changes", () => {
  it("sends only the fields an edit changed, and null to remove the description", () => {
    const touched = { title: "Versuchsprotokoll, sauber", description: " " };

    const edited = HomeworkInput.decode(HomeworkInput.values(current, touched, offer(12)), {
      ...context,
      current,
    });

    expect(Option.map(edited, (valid) => HomeworkInput.changes(valid, current, touched))).toEqual(
      Option.some({ title: "Versuchsprotokoll, sauber", description: null }),
    );
  });

  it("keeps a field the student didn't touch as another device changed it meanwhile", () => {
    // The student began editing the title while the due date was 9.11.; another device has since
    // moved it to 25.11.
    const live = { ...current, dueOn: date("2026-11-25") };
    const touched = { title: "Versuchsprotokoll, sauber" };

    expect(HomeworkInput.values(live, touched, offer(12)).dueOn).toEqual(live.dueOn);

    // Even values that still hold the old date send none: only touched fields go out.
    const stale = HomeworkInput.decode(
      { ...HomeworkInput.fromCurrent(current), ...touched },
      { ...context, current },
    );

    expect(Option.map(stale, (valid) => HomeworkInput.changes(valid, live, touched))).toEqual(
      Option.some({ title: "Versuchsprotokoll, sauber" }),
    );
  });
});

describe("HomeworkInput.typedSince", () => {
  const submitted = { title: "Versuchsprotokoll", dueOn: date("2026-11-20") };

  it("keeps nothing when the draft still holds what was saved, the same date read again included", () => {
    assert.deepStrictEqual(
      HomeworkInput.typedSince(submitted, {
        title: "Versuchsprotokoll",
        dueOn: date("2026-11-20"),
      }),
      {},
    );
  });

  // A saved field that stayed touched would overwrite another device's newer value at the next save.
  it.each([
    [
      "typed on after the press",
      { ...submitted, title: "Versuchsprotokoll, mit Skizze" },
      { title: "Versuchsprotokoll, mit Skizze", base: { title: "Versuchsprotokoll" } },
    ],
    [
      "touched another field after the press",
      { ...submitted, description: "Skizze" },
      { description: "Skizze", base: { description: "" } },
    ],
    [
      "picked another date",
      { ...submitted, dueOn: date("2026-11-21") },
      { dueOn: date("2026-11-21") },
    ],
  ])("keeps only what the student %s", (_, now, typed) => {
    assert.deepStrictEqual(HomeworkInput.typedSince(submitted, now), typed);
  });
});

describe("HomeworkInput.problem", () => {
  // A draft kept across a restart, from before the course left the choice or the day passed.
  it.each([
    [
      "a course no longer chosen",
      { ...filled, courseId: "course-ph" },
      "Dieser Kurs ist nicht mehr in deiner Kurswahl. Wähl einen anderen.",
    ],
    [
      "a day that has passed",
      { ...filled, dueOn: date("2026-11-15") },
      "Diesen Abgabetermin kannst du nicht mehr wählen. Wähl einen neuen.",
    ],
  ])("says why it can't save %s", (_, values, problem) => {
    assert.strictEqual(HomeworkInput.problem(values, context), problem);
  });

  it.each([
    ["a filled sheet", filled],
    ["a sheet still empty", { courseId: null, title: "", description: "", dueOn: null }],
    ["an edit's own dropped course and passed date", HomeworkInput.fromCurrent(current)],
  ])("says nothing for %s", (_, values) => {
    assert.isUndefined(HomeworkInput.problem(values, { ...context, current }));
  });
});
