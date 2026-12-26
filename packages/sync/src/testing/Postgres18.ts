import { PgClient } from "@effect/sql-pg";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as SqlClient from "effect/sql/SqlClient";
import { inject } from "vite-plus/test";

declare module "vitest" {
  export interface ProvidedContext {
    /** The socket directory of the throwaway server, or `null` when PostgreSQL 18 is missing. */
    postgres18: string | null;
  }
}

/**
 * The socket directory of the run's PostgreSQL 18, which `Postgres18.setup.ts` started, or `null`
 * when it isn't available. Tests that need it skip on `null`.
 */
export const socket = inject("postgres18");

/** The server's log file, where a failed statement's `DETAIL` may quote values, or `null`. */
export const log = socket === null ? null : `${socket}/log`;

/** A fresh database on the run's PostgreSQL 18, so test files running in parallel stay apart. */
export const database = (socket: string) =>
  Layer.unwrap(
    Effect.gen(function* () {
      // Names one throwaway database. Effect's Crypto service would have to reach every layer
      // that builds one.
      // oxlint-disable-next-line effecttsgo/crypto-random-uuid-in-effect -- see above
      const database = `stu_${crypto.randomUUID().replaceAll("-", "")}`;

      const admin = yield* Layer.build(
        PgClient.layer({ host: socket, username: "postgres", database: "postgres" }),
      );

      yield* Effect.provide(
        Effect.flatMap(SqlClient.SqlClient, (sql) => sql.unsafe(`create database ${database}`)),
        admin,
      );

      return PgClient.layer({ host: socket, username: "postgres", database, maxConnections: 20 });
    }),
  );

/** Runs one of PostgreSQL's own tools against the server, such as `pg_dump`, and dies if it fails. */
export const run = Effect.fn("Postgres18.run")(function* (
  command: string,
  args: ReadonlyArray<string>,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  const code = yield* Effect.orDie(
    spawner.exitCode(ChildProcess.make(command, ["-h", socket ?? "", "-U", "postgres", ...args])),
  );

  if (code !== 0) return yield* Effect.die(`${command} answered ${code}`);
});

export * as Postgres18 from "./Postgres18.ts";
