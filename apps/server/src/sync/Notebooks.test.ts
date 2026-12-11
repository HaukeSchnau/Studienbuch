import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, layer } from "@effect/vitest";
import { Notebook, School, Studienbuch } from "@stu/core";
import { Spaces, SyncServer, SyncWriter } from "@stu/sync/server";
import { Postgres18 } from "@stu/sync/testing";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { Database } from "../infra/database/Database.ts";
import { DatabaseTesting } from "../infra/database/DatabaseTesting.ts";
import { Schools } from "../school/Schools.ts";
import { Notebooks } from "./Notebooks.ts";

const writers = SyncServer.writers(Studienbuch.schema).pipe(
  Layer.provideMerge(DatabaseTesting.prepared),
  Layer.provideMerge(NodeServices.layer),
);

describe.skipIf(Postgres18.socket === null)("Notebooks on PostgreSQL 18", () => {
  layer(writers)((it) => {
    it.effect("verify finds a notebook whose space and row name different schools, or no row", () =>
      Effect.gen(function* () {
        const spaces = yield* Spaces.Service;
        const writer = yield* SyncWriter.Service;
        const [here, there] = [School.Id.make("here"), School.Id.make("there")];
        const lena = Notebook.Id.make("lena");
        const tom = Notebook.Id.make("tom");
        const mia = Notebook.Id.make("mia");

        for (const school of [here, there]) yield* spaces.create(school, School.Space);

        for (const notebook of [lena, tom]) yield* Notebooks.create(notebook, here);
        const agreed = yield* Notebooks.mismatched;
        yield* writer.reconcile(tom, Notebook.Row, [{ id: tom, row: { schoolId: there } }]);
        yield* spaces.create(mia, Notebook.Space, { parent: here });

        expect([agreed, yield* Notebooks.mismatched]).toEqual([[], [mia, tom]]);
      }),
    );

    it.effect("a notebook waits out a publish that holds its school past the pool's limits", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const spaces = yield* Spaces.Service;
        const school = School.Id.make("held");
        const notebook = Notebook.Id.make("held-lena");
        yield* spaces.create(school, School.Space);
        const { release } = yield* DatabaseTesting.holding(Schools.holdSpaces(school, "update"));

        const creating = yield* Effect.forkChild(
          Notebooks.create(notebook, school).pipe(
            Effect.provide(
              SyncServer.writers(Studienbuch.schema).pipe(
                Layer.provideMerge(DatabaseTesting.serving),
              ),
            ),
          ),
        );

        // A notebook that gave up fails the race with the pool's lock timeout.
        yield* Effect.raceFirst(
          DatabaseTesting.waitedFor(1, Database.limits.lock + 1_000),
          Fiber.join(creating),
        );
        yield* release;
        yield* Fiber.join(creating);

        const [created] = yield* sql<{ readonly parent: string }>`
          select parent_id as parent from space where id = ${notebook}
        `;

        expect(created?.parent).toBe(school);
      }),
    );
  });
});
