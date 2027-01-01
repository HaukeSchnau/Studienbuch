import { assert, it } from "@effect/vitest";

import { meant } from "./useChosenCourse.ts";

const english = { id: "en-12", subjectId: "en" };
const art = { id: "ku-12", subjectId: "ku" };
const club = { id: "ag-12", subjectId: undefined };

const before = [
  { id: "en-11", subjectId: "en" },
  { id: "ag-11", subjectId: undefined },
];

it.each([
  ["the course itself", "ku-12", art],
  ["in another Halbjahr the course of its subject", "en-11", english],
  ["none for a course without a subject", "ag-11", undefined],
  ["none for an unknown one", "gone", undefined],
  ["none before the student chose", undefined, undefined],
])("beside the list stands %s", (_, asked, expected) => {
  const courses = [art, english, club];

  assert.strictEqual(meant(courses, [...courses, ...before], asked), expected);
});
