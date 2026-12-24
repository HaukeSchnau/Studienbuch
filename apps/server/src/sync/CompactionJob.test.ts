import { describe, expect, layer } from "@effect/vitest";
import { Postgres18 } from "@stu/sync/testing";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { Deletion } from "../account/Deletion.ts";
import { ImportTesting } from "../import/ImportTesting.ts";
import { SchoolTesting } from "../school/SchoolTesting.ts";
import { CompactionJob } from "./CompactionJob.ts";

const runAt = (at: string) => CompactionJob.runDue.pipe(ImportTesting.at(DateTime.makeUnsafe(at)));

/** The live clock from the invented school's morning, moved to each run (`ImportTesting.at`). */
const database = Layer.provideMerge(Deletion.accounts, SchoolTesting.database).pipe(
  Layer.merge(ImportTesting.clock),
);

describe.skipIf(Postgres18.socket === null)("CompactionJob on PostgreSQL 18", () => {
  layer(database, { excludeTestServices: true })((it) => {
    it.effect("runs once per UTC date from its hour and retries only a part that failed", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* SchoolTesting.account("ida");

        // A device of Ida's unseen since January, and a tombstone of the same day in a space of
        // its own.
        yield* sql`
          insert into sync_client (id, account_id, last_mutation_id, seen_on)
          values ('ida-phone', 'ida', 0, '2026-01-05')
        `;

        yield* sql`insert into space (id, kind, version) values ('old-space', 'school', 2)`;

        yield* sql`
          insert into sync_row (space_id, tbl, id, version, deleted_on)
          values ('old-space', 'Lesson', 'gone', 2, '2026-01-05')
        `;

        const runs = sql<{
          readonly ranOn: string;
          readonly clients: number | null;
          readonly tombstones: number | null;
          readonly failure: string | null;
        }>`
          select ran_on::text as "ranOn", clients, tombstones, failure from sync_compaction
          order by ran_on
        `;

        yield* runAt("2027-02-01T00:59:00Z");
        expect(yield* runs).toEqual([]);

        yield* runAt("2027-02-01T01:00:00Z");
        yield* runAt("2027-02-01T23:00:00Z");
        yield* runAt("2027-02-02T03:00:00Z");

        // The run at 01:00 on 3 February purged 5 tombstones, then met a publish's locks in its
        // other part. The next slot runs only that part.
        yield* sql`
          insert into sync_compaction (ran_on, ran_at, tombstones, failure)
          values ('2027-02-03', '2027-02-03T01:00:00Z', 5, 'SqlError')
        `;

        yield* runAt("2027-02-03T02:00:00Z");
        yield* runAt("2027-02-03T03:00:00Z");

        expect(yield* runs).toEqual([
          { ranOn: "2027-02-01", clients: 1, tombstones: 1, failure: null },
          { ranOn: "2027-02-02", clients: 0, tombstones: 0, failure: null },
          { ranOn: "2027-02-03", clients: 0, tombstones: 5, failure: null },
        ]);
      }),
    );
  });
});
