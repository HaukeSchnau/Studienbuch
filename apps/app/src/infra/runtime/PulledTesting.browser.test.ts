import { expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { Layers } from "./Layers.ts";
import { PulledTesting } from "./PulledTesting.ts";

const maths = PulledTesting.courseSpace("ma");

const music = PulledTesting.courseSpace("mu");

const lesson = { courseId: "ma" };

/** What the gate says of `write` on a device with a notebook, its school and a course's space. */
const saysOf = (name: string, write: Effect.Effect<void, SqlError.SqlError, SqlClient.SqlClient>) =>
  PulledTesting.spaces({ nb: "notebook", demo: "school", [maths]: "course" }).pipe(
    Effect.andThen(PulledTesting.rows([["demo", "Subject", "s-ma", { name: "Mathematik" }]])),
    Effect.andThen(write),
    Effect.exit,
    Effect.map(
      Exit.match({
        onSuccess: () => "written",
        onFailure: (cause) => String(Cause.squash(cause)).split(". No server")[0],
      }),
    ),
    Effect.provide(
      Layers.account(name, true).pipe(
        Layer.provideMerge(Layers.device({ name: `pulled-${name}` })),
      ),
    ),
  );

it.effect.each([
  {
    name: "a course's space under the course's id",
    write: PulledTesting.spaces({ mu: "course" }),
    says: "The course space mu has an id of another kind",
  },
  {
    name: "a lesson in the school's space",
    write: PulledTesting.rows([["demo", "Lesson", "l-1", {}]]),
    says: "Lesson l-1 in demo doesn't lie in a course's space",
  },
  {
    name: "homework without a UUID",
    write: PulledTesting.waiting([["nb", "Homework", "hw-1", {}]]),
    says: "Homework hw-1 in nb has an id that isn't a UUIDv4",
  },
  {
    name: "a second row of a table that has one",
    write: PulledTesting.rows([["nb", "ExamSubjects", "mine", {}]]),
    says: "ExamSubjects mine in nb has the id exam-subjects on the server",
  },
  {
    name: "a course with its subject's id",
    write: PulledTesting.rows([["demo", "Course", "s-ma", { name: "MA1" }]]),
    says: "Course s-ma in demo has the id of a Subject",
  },
  {
    name: "a course with the id of its own space",
    write: PulledTesting.rows([["demo", "Course", maths, { name: "MA1" }]]),
    says: `Course ${maths} in demo has the id of a course space`,
  },
  {
    name: "a space with the id of its course",
    write: Effect.andThen(
      PulledTesting.rows([["demo", "Course", music, { name: "MU1" }]]),
      PulledTesting.spaces({ [music]: "course" }),
    ),
    says: `The course space ${music} has the id of a Course`,
  },
  {
    name: "a lesson in a missing space named after its course",
    write: PulledTesting.rows([["ma", "Lesson", "l-1", lesson]]),
    says: "Lesson l-1 in ma doesn't lie in a course's space",
  },
  {
    name: "a lesson in another course's space",
    write: PulledTesting.rows([[music, "Lesson", "l-1", lesson]]),
    says: `Lesson l-1 in ${music} lies in the space of another course than ma`,
  },
  {
    name: "a Kurswahl under another term's id",
    write: PulledTesting.rows([["nb", "Enrollment", "winter", { termId: "summer" }]]),
    says: "Enrollment winter in nb has the id summer on the server",
  },
  {
    name: "an offering with a made-up id",
    write: PulledTesting.rows([
      ["demo", "CourseOffering", "ma-summer", { courseId: "ma", termId: "summer" }],
    ]),
    says: "CourseOffering ma-summer in demo has the id ma@summer on the server",
  },
  {
    name: "a school's row under another id",
    write: PulledTesting.rows([["demo", "School", "other", {}]]),
    says: "School other in demo has the id demo on the server",
  },
  {
    name: "a device's name without its session's prefix",
    write: PulledTesting.rows([["nb", "DeviceName", "session", { name: "iPhone" }]]),
    says: "DeviceName session in nb isn't named after a session (DeviceName.idOf)",
  },
  {
    name: "an id that is too long",
    write: PulledTesting.rows([["demo", "Room", "r".repeat(65), {}]]),
    says: `Room ${"r".repeat(65)} in demo has an empty id or one that is too long`,
  },
  {
    name: "one row twice",
    write: PulledTesting.rows([
      ["demo", "Room", "r-1", {}],
      ["demo", "Room", "r-1", {}],
    ]),
    says: "Room r-1 in demo came at version 1 before",
  },
  {
    name: "a later version of a row",
    write: Effect.andThen(
      PulledTesting.rows([["demo", "Room", "r-1", {}]]),
      PulledTesting.rows([["demo", "Room", "r-1", {}]], 2),
    ),
    says: "written",
  },
  {
    name: "what a server sends",
    write: PulledTesting.rows([
      ["demo", "Course", "ma", { name: "MA1", subjectId: "s-ma" }],
      [maths, "Lesson", "l-1", { courseId: "ma" }],
      ["nb", "Homework", PulledTesting.entryId(1), { courseId: "ma" }],
    ]),
    says: "written",
  },
])("on $name", ({ name, write, says }) =>
  Effect.gen(function* () {
    expect(yield* saysOf(name.replaceAll(/\W+/gu, "-"), write)).toBe(says);
  }),
);

it("two courses never share a space, however alike their names are", () => {
  const long = "a course with a name longer than its space's id";

  expect(PulledTesting.courseSpace(`${long} 1`)).not.toBe(PulledTesting.courseSpace(`${long} 2`));
  expect(maths).toMatch(/^course-[\da-f]{32}$/u);
});
