import { describe, expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { Fixture } from "../testing/Fixture.ts";
import { Postgres18 } from "../testing/Postgres18.ts";
import { Spaces } from "./Spaces.ts";

describe.skipIf(Postgres18.socket === null)("Membership on PostgreSQL 18", () => {
  layer(Fixture.server)((it) => {
    // A publish that adds a course applies the rules of every notebook of the school again. Once
    // the wanted grants outgrow `work_mem`, a `not in` over them compared row by row: 18.6 s for
    // these 20,000 grants at 64 kB, and over 11 minutes for 150,000.
    it.effect("a regrant over 20,000 memberships finishes under a small work_mem", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const spaces = yield* Spaces.Service;
        const notebooks = Array.from({ length: 200 }, (_, n) => `big-notebook-${n}`);
        const courses = Array.from({ length: 100 }, (_, n) => `c${n}`);
        yield* spaces.create("big-school", Fixture.School);

        yield* spaces.createMany(
          Fixture.Course,
          "big-school",
          courses.map((key) => ({ id: `big-${key}`, key })),
        );

        // Notebooks, owners and enrollments in bulk: a write each would regrant each.
        yield* sql`
          insert into space (id, kind, parent_id)
          select id, 'notebook', 'big-school' from unnest(${notebooks}::text[]) as n(id)
        `;

        yield* sql`
          insert into space_member (space_id, account_id, role, granted_by)
          select id, 'account-' || id, 'owner', null from unnest(${notebooks}::text[]) as n(id)
          union all
          select 'big-school', 'account-' || id, 'reader', null
          from unnest(${notebooks}::text[]) as n(id)
          union all
          select 'big-' || c, 'account-' || n, 'reader', n
          from unnest(${notebooks}::text[]) as n(n), unnest(${courses}::text[]) as c(c)
        `;

        yield* sql`
          insert into sync_row (space_id, tbl, id, version, data)
          select id, 'Enrollment', 'term', 1,
            jsonb_build_object('termId', 'term', 'courseIds', to_jsonb(${courses}::text[]))
          from unnest(${notebooks}::text[]) as n(id)
        `;

        // One more course regrants all 200 notebooks, and every membership stays wanted.
        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`set local work_mem = '64kB'`;
            yield* sql`set local statement_timeout = '3s'`;
            yield* spaces.createMany(Fixture.Course, "big-school", [{ id: "big-new", key: "new" }]);
          }),
        );

        const [count] = yield* sql<{ readonly granted: number }>`
          select count(*)::int as granted from space_member where granted_by is not null
        `;

        expect(count?.granted).toBe(20_000);
      }),
    );
  });
});
