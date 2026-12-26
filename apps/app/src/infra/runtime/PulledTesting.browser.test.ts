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
    says: "Lesson l-1 in demo is a school's space, and its rows lie in a course's",
  },
  {
    name: "homework without a UUID",
    write: PulledTesting.waiting([["nb", "Homework", "hw-1", {}]]),
    says: "Homework hw-1 in nb has an id that isn't a UUIDv4",
  },
  {
    name: "a second row of a table that has one",
    write: PulledTesting.rows([["nb", "ExamSubjects", "mine", {}]]),
    says: "ExamSubjects mine in nb is the space's only one, under exam-subjects",
  },
  {
    name: "a course with its subject's id",
    write: PulledTesting.rows([["demo", "Course", "s-ma", { name: "MA1" }]]),
    says: "Course s-ma in demo has the id of a Subject",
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
