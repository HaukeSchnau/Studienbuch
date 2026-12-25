import { expect, it } from "@effect/vitest";
import { CivilTime } from "@stu/core";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";

import { Onboarding } from "../onboarding/Onboarding.ts";
import { CourseNotes } from "./CourseNotes.ts";

const date = Schema.decodeSync(CivilTime.PlainDate);
const summer = { start: date("2027-02-01"), end: date("2027-07-31") };
const student = AsyncResult.success(Onboarding.Reading.NoSchool());

it("says under an unanswered Halbjahr's days when something for the whole Jahrgang is missing", () => {
  const texts = (hasMore: boolean) =>
    CourseNotes.of(
      { carried: [{ dates: summer, hasMore }], ungranted: [] },
      student,
      false,
    ).notes.map(({ text }) => text);

  expect(texts(false)).toEqual(["Noch mit deinen bisherigen Kursen."]);
  expect(texts(true)).toEqual([
    "Für deinen Jahrgang steht noch etwas im Plan. Es fehlt hier, bis du antwortest.",
  ]);
});

it("names a course chosen offline only while offline, and calls no gap free until it is there", () => {
  const held = { carried: [], ungranted: [{ dates: summer, subjects: ["Musik"] }] };
  const offline = CourseNotes.of(held, student, true);
  const online = CourseNotes.of(held, student, false);

  expect(offline.notes.map(({ text }) => text)).toEqual([
    "Die Stunden von Musik fehlen hier noch. Dafür muss dein Gerät einmal online sein.",
  ]);
  expect(online.notes).toEqual([]);
  expect([offline.lacking, online.lacking]).toEqual([summer, summer]);
});
