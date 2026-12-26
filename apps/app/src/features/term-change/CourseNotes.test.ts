import { expect, it } from "@effect/vitest";
import { CivilTime, Notebook } from "@stu/core";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";

import { Onboarding } from "../onboarding/Onboarding.ts";
import { CourseNotes } from "./CourseNotes.ts";

const date = Schema.decodeSync(CivilTime.PlainDate);
const summer = { start: date("2027-02-01"), end: date("2027-07-31") };
const student = AsyncResult.success(Onboarding.Reading.NoSchool());

it("says under an unanswered Halbjahr's days what only an answer brings, and opens its courses", () => {
  const line = (hasMore: boolean, today: string) =>
    CourseNotes.of(
      { plan: {}, carried: [{ termId: "summer", dates: summer, hasMore }], ungranted: [] },
      student,
      false,
      date(today),
    ).notes.map(({ text, answers }) => [text, answers]);

  const last = ["Noch mit deinen bisherigen Kursen.", undefined];

  expect(line(false, "2027-03-31")).toEqual([last]);
  expect(line(true, "2027-07-31")).toEqual([
    ["Für deinen Jahrgang steht noch etwas im Plan. Es fehlt hier, bis du antwortest.", "summer"],
  ]);
  // Nobody can answer for a Halbjahr that is over.
  expect(line(true, "2027-08-01")).toEqual([last]);
});

// The project days may fall into any gap, or on a day without another lesson.
it("calls no gap free while something for the whole Jahrgang is missing", () => {
  const lacking = (
    carried: Parameters<typeof CourseNotes.of>[0]["carried"],
    subjects?: ReadonlyArray<string>,
    onSlip = false,
  ) =>
    CourseNotes.of(
      { plan: {}, carried, ungranted: subjects === undefined ? [] : [{ dates: summer, subjects }] },
      student,
      true,
      date("2027-03-31"),
      onSlip,
    );

  const carried = { termId: "summer", dates: summer };

  expect(lacking([{ ...carried, hasMore: true }]).lacking).toEqual(summer);
  expect(lacking([{ ...carried, hasMore: false }]).lacking).toBeUndefined();
  // The slip on the Übersicht says it, and the gaps there stay open all the same.
  expect(lacking([{ ...carried, hasMore: true }], undefined, true)).toEqual({
    notes: [],
    lacking: summer,
  });
  // A new device holds the Kurswahl before the lessons.
  expect(
    CourseNotes.of(
      { plan: { unsure: summer }, carried: [], ungranted: [] },
      student,
      false,
      date("2027-03-31"),
    ),
  ).toEqual({ notes: [], lacking: summer });
  // The winter's lessons are on their way, and the summer still lacks something.
  const winter = { start: date("2026-08-01"), end: date("2027-01-31") };

  const both = CourseNotes.of(
    { plan: { unsure: winter }, carried: [{ ...carried, hasMore: true }], ungranted: [] },
    student,
    false,
    date("2027-01-28"),
  ).lacking;

  // Vitest takes any two dates for equal.
  expect(both && [both.start, both.end].map(CivilTime.format)).toEqual([
    "2026-08-01",
    "2027-07-31",
  ]);

  // A course taken offline for the winter waits for its lessons, beside the summer's project days.
  const project = CourseNotes.of(
    {
      plan: {},
      carried: [{ ...carried, hasMore: true }],
      ungranted: [{ dates: winter, subjects: ["Musik"] }],
    },
    student,
    false,
    date("2027-01-28"),
  ).lacking;

  expect(project && [project.start, project.end].map(CivilTime.format)).toEqual([
    "2026-08-01",
    "2027-07-31",
  ]);

  // The same beside a summer whose plan is still too short.
  const beside = CourseNotes.of(
    { plan: {}, carried: [], ungranted: [{ dates: winter, subjects: ["Musik"] }] },
    AsyncResult.success(
      Onboarding.Reading.Ready({
        snapshot: {
          id: Notebook.Id.make("nb-lena"),
          schoolName: "Demoschule am Wiesengrund",
          profile: {},
          refused: Option.none(),
          examSubjects: new Map(),
          term: Option.none(),
          asked: Option.none(),
          lacking: summer,
          ahead: Option.none(),
          refusedAhead: Option.none(),
        },
      }),
    ),
    false,
    date("2027-01-08"),
  ).lacking;

  expect(beside && [beside.start, beside.end].map(CivilTime.format)).toEqual([
    "2026-08-01",
    "2027-07-31",
  ]);
  // Answered offline: nothing to name, as a project has no subject.
  expect(lacking([], [])).toEqual({ notes: [], lacking: summer });
});

it("names a course chosen offline only while offline, and calls no gap free until it is there", () => {
  const held = { plan: {}, carried: [], ungranted: [{ dates: summer, subjects: ["Musik"] }] };
  const offline = CourseNotes.of(held, student, true, date("2027-02-03"));
  const online = CourseNotes.of(held, student, false, date("2027-02-03"));

  expect(offline.notes.map(({ text, awaits }) => [text, awaits])).toEqual([
    ["Die Stunden von Musik fehlen hier noch. Dafür muss dein Gerät einmal online sein.", true],
  ]);
  expect(online.notes).toEqual([]);
  expect([offline.lacking, online.lacking]).toEqual([summer, summer]);
});
