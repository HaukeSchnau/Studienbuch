import * as PgClient from "@effect/sql-pg/PgClient";
import { assert, describe, expect, it, layer } from "@effect/vitest";
import { Postgres18 } from "@stu/sync/testing";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { DatabaseError } from "pg";
import { Database } from "./Database.ts";
import { DatabaseTesting } from "./DatabaseTesting.ts";

const connections = (env: Record<string, string>) =>
  Effect.exit(
    Database.connections.pipe(
      Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv({ env })),
    ),
  );

describe("Database.connections", () => {
  it.effect("keeps serve, Better Auth, prepare and a console within the role's limit", () =>
    Effect.gen(function* () {
      for (const [env, total, auth] of [
        [{ DATABASE_CONNECTIONS: "9" }, 9, 2],
        [{ DATABASE_CONNECTIONS: "11" }, 11, 2],
        [{}, 40, 8],
      ] as const) {
        const pools = yield* Effect.flatten(connections(env));

        assert.strictEqual(pools.serve + pools.auth + 2 * pools.command, total);
        assert.strictEqual(pools.auth, auth);
        assert.isAtLeast(pools.serve, 3);
      }
    }),
  );

  it.effect("refuses a limit that leaves serve no connection beside the two it holds", () =>
    Effect.gen(function* () {
      assert.isTrue(Exit.isFailure(yield* connections({ DATABASE_CONNECTIONS: "8" })));
      assert.isTrue(Exit.isSuccess(yield* connections({ DATABASE_CONNECTIONS: "9" })));
    }),
  );
});

describe.skipIf(Postgres18.socket === null)("Database's pools", () => {
  layer(Postgres18.database(Postgres18.socket ?? ""))((it) => {
    it.effect("read a day as ISO text whatever DateStyle the database sets", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const [row] = yield* sql<{ readonly name: string }>`select current_database() as name`;
        const name = row?.name ?? "";
        yield* sql.unsafe(`alter database ${name} set datestyle = 'German, DMY'`);

        const host = Postgres18.socket ?? "";
        const env = { DATABASE_URL: `postgresql://postgres@localhost/${name}?host=${host}` };
        const config = ConfigProvider.layer(ConfigProvider.fromEnv({ env }));
        const day = "select date '2026-11-28'::text as day";
        const read = Effect.flatMap(SqlClient.SqlClient, (sql) => sql.unsafe(day));

        // node-postgres parses a timestamp from its text, too.
        const auth = Effect.flatMap(Database.authPool, (pool) =>
          Effect.promise(() =>
            pool.query<{ readonly day: string; readonly at: Date }>(
              `${day}, timestamptz '2026-11-28 06:30Z' as at`,
            ),
          ),
        ).pipe(
          Effect.map(({ rows }) => rows.map(({ day, at }) => ({ day, at: at.toISOString() }))),
          Effect.scoped,
          Effect.provide(config),
        );

        expect({
          // A connection without the pin follows the database, so the pin is what reads ISO.
          unpinned: yield* read.pipe(
            Effect.provide(PgClient.layer({ host, username: "postgres", database: name })),
          ),
          server: yield* read.pipe(Effect.provide(Database.layer.pipe(Layer.provide(config)))),
          auth: yield* auth,
        }).toEqual({
          unpinned: [{ day: "28.11.2026" }],
          server: [{ day: "2026-11-28" }],
          auth: [{ day: "2026-11-28", at: "2026-11-28T06:30:00.000Z" }],
        });
      }),
    );

    it.effect("a serve or auth session gives up on a row another transaction holds", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`create table held (id int primary key)`;
        yield* sql`insert into held values (1)`;
        const lock = "select id from held where id = 1 for no key update";
        const { release } = yield* DatabaseTesting.holding(sql.unsafe(lock));

        const serve = Effect.gen(function* () {
          const serve = yield* SqlClient.SqlClient;
          const waited = yield* Effect.flip(serve.unsafe(lock));

          // The pool goes on after the timeout.
          return { reason: waited.reason._tag, after: yield* serve`select 1 as one` };
        }).pipe(Effect.provide(DatabaseTesting.serving));

        const [row] = yield* sql<{ readonly name: string }>`select current_database() as name`;
        const host = Postgres18.socket ?? "";
        const env = { DATABASE_URL: `postgresql://postgres@localhost/${row?.name}?host=${host}` };

        const auth = Effect.flatMap(Database.authPool, (pool) =>
          Effect.flip(
            Effect.tryPromise({
              try: () => pool.query(lock),
              catch: (error) => (error instanceof DatabaseError ? error.code : "not Postgres's"),
            }),
          ),
        ).pipe(
          Effect.scoped,
          Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))),
        );

        const outcome = { serve: yield* serve, auth: yield* auth };

        yield* release;

        expect(outcome).toEqual({
          serve: { reason: "LockTimeoutError", after: [{ one: 1 }] },
          auth: "55P03",
        });
      }),
    );
  });
});
