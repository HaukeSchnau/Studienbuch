import * as BunCrypto from "@effect/platform-bun/BunCrypto";
import { assert, describe, it, layer } from "@effect/vitest";
import { Postgres18 } from "@stu/sync/testing";
import * as ClusterCron from "effect/cluster/ClusterCron";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Cron from "effect/Cron";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { DatabaseTesting } from "../database/DatabaseTesting.ts";
import { Jobs } from "./Jobs.ts";

const enabled = (env: Record<string, string>) =>
  Jobs.enabled.pipe(
    Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv({ env })),
  );

describe("Jobs.enabled", () => {
  it.effect("reads STUDIENBUCH_JOBS, and runs every job when it is unset", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* enabled({}), [
        "heartbeat",
        "import",
        "retention",
        "expiry",
        "compaction",
        "inactive-accounts",
        "admissions",
        "blobs",
      ]);
      assert.deepStrictEqual(yield* enabled({ STUDIENBUCH_JOBS: "none" }), []);
      assert.deepStrictEqual(yield* enabled({ STUDIENBUCH_JOBS: "heartbeat" }), ["heartbeat"]);
    }),
  );

  it.effect("refuses a job it doesn't know, instead of silently running fewer", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(enabled({ STUDIENBUCH_JOBS: "heartbeat,heartbeet" }));
      assert.include(error.cause.message, '["STUDIENBUCH_JOBS"][1]');
    }),
  );
});

describe.skipIf(Postgres18.socket === null)("Jobs.layer", () => {
  layer(Layer.merge(Postgres18.database(Postgres18.socket ?? ""), BunCrypto.layer))((it) => {
    it.effect("starts each slot once, also when the database stalls or cannot record a run", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const starts: Array<string> = [];
        const running = yield* Deferred.make<void>();
        const finish = yield* Deferred.make<void>();

        const job = ClusterCron.make({
          name: "expiry",
          cron: Cron.parseUnsafe("* * * * *"),
          execute: Effect.gen(function* () {
            starts.push(DateTime.formatIso(yield* ClusterCron.CurrentScheduledTime));
            yield* Deferred.succeed(running, undefined);
            yield* Deferred.await(finish);
            // This database has no `job_run` table, so no run can be recorded.
            yield* Jobs.recordRun("expiry");
          }),
        });

        yield* Layer.build(
          Jobs.layer({
            import: Layer.empty,
            retention: Layer.empty,
            expiry: job,
            compaction: Layer.empty,
            "inactive-accounts": Layer.empty,
            admissions: Layer.empty,
            blobs: Layer.empty,
          }).pipe(
            Layer.provide(DatabaseTesting.serving),
            Layer.provide(
              ConfigProvider.layer(ConfigProvider.fromEnv({ env: { STUDIENBUCH_JOBS: "expiry" } })),
            ),
          ),
        );

        // A second at a time, once the database has answered, so only a stall makes a query overdue.
        const idle = sql<{ readonly busy: number }>`
          select count(*)::int as busy from pg_stat_activity
          where datname = current_database() and state <> 'idle' and pid <> pg_backend_pid()
        `.pipe(Effect.repeat({ until: ([row]) => row?.busy === 0 }));

        const second = Effect.andThen(TestClock.adjust("1 second"), idle);

        yield* Effect.repeat(second, { until: () => Deferred.isDone(running) });

        const { release } = yield* DatabaseTesting.holding(sql`
          do $$ declare name text; begin
            for name in select tablename from pg_tables where tablename like 'cluster_%' loop
              execute format('lock table %I', name);
            end loop;
          end $$
        `);

        // Three of the runner's 10 s intervals, so whatever it asks in one is overdue in the next.
        yield* Effect.andThen(TestClock.adjust("10 seconds"), DatabaseTesting.someoneWaits).pipe(
          Effect.repeat({ times: 2 }),
        );

        yield* release;
        yield* Deferred.succeed(finish, undefined);
        yield* Effect.repeat(second, {
          until: () => Effect.sync(() => starts.includes("1970-01-01T00:03:00.000Z")),
        });

        assert.deepStrictEqual(starts, [
          "1970-01-01T00:01:00.000Z",
          "1970-01-01T00:02:00.000Z",
          "1970-01-01T00:03:00.000Z",
        ]);
      }),
    );
  });
});
