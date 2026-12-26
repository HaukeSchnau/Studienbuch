import { describe, expect, layer } from "@effect/vitest";
import { Postgres18 } from "@stu/sync/testing";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { DatabaseTesting } from "./DatabaseTesting.ts";

const database = DatabaseTesting.prepared.pipe(Layer.provideMerge(NodeServices.layer));

const space = (id: string, kind: string, key: string | null = null) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`
      insert into space (id, kind, parent_id, key)
      values (${id}, ${kind}, ${key === null ? null : "demo"}, ${key})
    `,
  );

const row = (at: string, table: string, id: string, data: Readonly<Record<string, string>> = {}) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`
      insert into sync_row (space_id, tbl, id, version, data)
      values (${at}, ${table}, ${id}, 1, ${JSON.stringify(data)}::jsonb)
    `,
  );

const outcome = <A, E, R>(write: Effect.Effect<A, E, R>) =>
  Effect.match(write, { onFailure: () => "refused", onSuccess: () => "written" });

describe.skipIf(Postgres18.socket === null)("The tests' database", () => {
  layer(database)((it) => {
    it.effect("refuses ids the server does not give, and takes the ones it does", () =>
      Effect.gen(function* () {
        // `Schools.courseSpace` of the school `demo` and its course `ma`.
        const course = "course-9d5221ed9bb47aeb12943879d3893c43";
        const sql = yield* SqlClient.SqlClient;
        yield* space("demo", "school");
        yield* space("nb", "notebook");

        expect({
          "a course's space under the course's id": yield* outcome(space("ma", "course", "ma")),
          "a course's space under another course's": yield* outcome(space(course, "course", "mu")),
          "a course's space": yield* outcome(space(course, "course", "ma")),
          "a course with its own space's id": yield* outcome(row("demo", "Course", course)),
          "a lesson in the school's space": yield* outcome(row("demo", "Lesson", "l-1")),
          "another course's lesson": yield* outcome(
            row(course, "Lesson", "l-1", { courseId: "mu" }),
          ),
          "a lesson": yield* outcome(row(course, "Lesson", "l-1", { courseId: "ma" })),
          "a lesson that moves": yield* outcome(
            sql`update sync_row set space_id = 'demo' where id = 'l-1'`,
          ),
          "a subject": yield* outcome(row("demo", "Subject", "s-ma")),
          "a course with its subject's id": yield* outcome(row("demo", "Course", "s-ma")),
          "a course": yield* outcome(row("demo", "Course", "ma")),
          "a notebook with the course's id": yield* outcome(space("ma", "notebook")),
          "a Kurswahl under another term": yield* outcome(
            row("nb", "Enrollment", "winter", { termId: "summer" }),
          ),
          "an offering with a made-up id": yield* outcome(
            row("demo", "CourseOffering", "ma-summer", { courseId: "ma", termId: "summer" }),
          ),
          "an offering": yield* outcome(
            row("demo", "CourseOffering", "ma@summer", { courseId: "ma", termId: "summer" }),
          ),
          "a grade in plaintext": yield* outcome(row("nb", "Grade", "g-1")),
          "a school under another id": yield* outcome(row("demo", "School", "other")),
          "a school and its last import": yield* outcome(
            Effect.andThen(row("demo", "School", "demo"), row("demo", "ImportStatus", "demo")),
          ),
        }).toEqual({
          "a course's space under the course's id": "refused",
          "a course's space under another course's": "refused",
          "a course's space": "written",
          "a course with its own space's id": "refused",
          "a lesson in the school's space": "refused",
          "another course's lesson": "refused",
          "a lesson": "written",
          "a lesson that moves": "refused",
          "a subject": "written",
          "a course with its subject's id": "refused",
          "a course": "written",
          "a notebook with the course's id": "refused",
          "a Kurswahl under another term": "refused",
          "an offering with a made-up id": "refused",
          "an offering": "written",
          "a grade in plaintext": "refused",
          "a school under another id": "refused",
          "a school and its last import": "written",
        });
      }),
    );
  });
});
