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

const row = (at: string, table: string, id: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`
      insert into sync_row (space_id, tbl, id, version, data) values (${at}, ${table}, ${id}, 1, '{}')
    `,
  );

const outcome = <A, E, R>(write: Effect.Effect<A, E, R>) =>
  Effect.match(write, { onFailure: () => "refused", onSuccess: () => "written" });

describe.skipIf(Postgres18.socket === null)("The tests' database", () => {
  layer(database)((it) => {
    it.effect("refuses the spaces and rows no server makes, and takes the ones it does", () =>
      Effect.gen(function* () {
        const course = `course-${"0f".repeat(16)}`;
        yield* space("demo", "school");
        yield* space("nb", "notebook");

        expect({
          "a course's space under the course's id": yield* outcome(space("ma", "course", "ma")),
          "a course's space": yield* outcome(space(course, "course", "ma")),
          "a lesson in the school's space": yield* outcome(row("demo", "Lesson", "l-1")),
          "a lesson": yield* outcome(row(course, "Lesson", "l-1")),
          "a subject": yield* outcome(row("demo", "Subject", "s-ma")),
          "a course with its subject's id": yield* outcome(row("demo", "Course", "s-ma")),
          "a course": yield* outcome(row("demo", "Course", "ma")),
          "a school and its last import": yield* outcome(
            Effect.andThen(row("demo", "School", "demo"), row("demo", "ImportStatus", "demo")),
          ),
        }).toEqual({
          "a course's space under the course's id": "refused",
          "a course's space": "written",
          "a lesson in the school's space": "refused",
          "a lesson": "written",
          "a subject": "written",
          "a course with its subject's id": "refused",
          "a course": "written",
          "a school and its last import": "written",
        });
      }),
    );
  });
});
