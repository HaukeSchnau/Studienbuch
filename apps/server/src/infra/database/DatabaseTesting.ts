import * as PgClient from "@effect/sql-pg/PgClient";
import { SyncEpoch } from "@stu/sync/server";
import { Postgres18 } from "@stu/sync/testing";
import * as Cause from "effect/Cause";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";
import { Database } from "./Database.ts";
import { Migrations } from "./Migrations.ts";

export * as DatabaseTesting from "./DatabaseTesting.ts";

/**
 * Waits until `count` transactions in this database wait for another's lock. It asks again at
 * once, because nothing else could tell.
 */
export const waiting = (count: number) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    sql<{ readonly waiting: number }>`
      select count(*)::int as waiting from pg_stat_activity
      where datname = current_database() and wait_event_type = 'Lock'
    `.pipe(Effect.repeat({ until: ([row]) => (row?.waiting ?? 0) >= count })),
  );

/** Waits until a transaction in this database waits for another's lock. */
export const someoneWaits = waiting(1);

/**
 * Waits until `count` statements in this database have each waited `millis` for another's lock,
 * by the server's clock, so a test can outlast a lock timeout without sleeping.
 */
export const waitedFor = (count: number, millis: number) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    sql<{ readonly waited: number }>`
      select count(*)::int as waited from pg_stat_activity
      where datname = current_database() and wait_event_type = 'Lock'
        and clock_timestamp() - query_start > ${millis} * interval '1 millisecond'
    `.pipe(Effect.repeat({ until: ([row]) => (row?.waited ?? 0) >= count })),
  );

/**
 * Runs `held` in a transaction on the test's own connection, which has no limits, and keeps it
 * open until `release` runs.
 */
export const holding = Effect.fnUntraced(function* <E, R>(held: Effect.Effect<unknown, E, R>) {
  const sql = yield* SqlClient.SqlClient;
  const holds = yield* Deferred.make<void>();
  const done = yield* Deferred.make<void>();

  const holder = yield* Effect.forkChild(
    sql.withTransaction(
      Effect.gen(function* () {
        yield* held;
        yield* Deferred.succeed(holds, undefined);
        yield* Deferred.await(done);
      }),
    ),
  );

  yield* Deferred.await(holds);

  return { release: Effect.andThen(Deferred.succeed(done, undefined), Fiber.join(holder)) };
});

/**
 * Holds `held` in a transaction of its own, starts `first`, which waits for it, then `second`,
 * which waits for it or for `first`, then lets both go, so each has taken its first locks before
 * either takes the rest (`docs/internals/sign-up-locks.md`).
 */
export const behind = Effect.fn("DatabaseTesting.behind")(function* <A, E, R, B, E2, R2>(
  held: Effect.Effect<unknown, SqlError.SqlError, SqlClient.SqlClient>,
  first: Effect.Effect<A, E, R>,
  second: Effect.Effect<B, E2, R2>,
) {
  const { release } = yield* holding(held);
  const one = yield* Effect.forkChild(Effect.exit(first));
  yield* waiting(1);
  const other = yield* Effect.forkChild(Effect.exit(second));
  yield* waiting(2);
  yield* release;

  return [yield* Fiber.join(one), yield* Fiber.join(other)] as const;
});

/** What an attempt answered, or why it failed, such as the database's `DeadlockError`. */
export const settled = <A, E extends { readonly _tag: string }>(exit: Exit.Exit<A, E>) =>
  Exit.isSuccess(exit)
    ? exit.value
    : Option.match(Exit.findErrorOption(exit), {
        onNone: () => Cause.pretty(exit.cause),
        onSome: (error) => (SqlError.isSqlError(error) ? error.reason._tag : error._tag),
      });

/**
 * Waits until the database has answered every query of this test. A test that moves its clock only
 * then makes no running query overdue under `Database.limits`.
 */
export const idle = Effect.flatMap(
  SqlClient.SqlClient,
  (sql) => sql<{ readonly busy: number }>`
    select count(*)::int as busy from pg_stat_activity
    where datname = current_database() and state <> 'idle' and pid <> pg_backend_pid()
  `,
).pipe(Effect.repeat({ until: ([row]) => row?.busy === 0 }));

/** `serve`'s pool with its limits (`Database.layer`), on this test's database. */
export const serving = Layer.unwrap(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ readonly name: string }>`select current_database() as name`;
    const host = Postgres18.socket ?? "";
    const env = { DATABASE_URL: `postgresql://postgres@localhost/${row?.name}?host=${host}` };

    return Database.layer.pipe(
      Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))),
    );
  }),
);

/**
 * A pool on this test's database whose commits hang, as they do while the disk stalls
 * (`Postgres18.setup.ts`). One at `synchronous_commit=off` ends at once. So does one at `local`,
 * though that one waits for a real disk.
 */
export const stalled = Layer.unwrap(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ readonly name: string }>`select current_database() as name`;

    return PgClient.layer({
      host: Postgres18.socket ?? "",
      username: "postgres",
      database: row?.name,
      startupOptions: "-c synchronous_commit=on",
      startupParameters: { lock_timeout: `${Database.limits.lock}` },
    });
  }),
);

/**
 * A fresh database on the test run's PostgreSQL 18 at the release's schema, as `prepare` leaves it
 * before any seed. Each build is a database of its own.
 */
export const prepared = Layer.effectDiscard(
  Effect.gen(function* () {
    const path = yield* Path.Path;
    yield* Migrations.apply(
      yield* Migrations.read(path.join(import.meta.dirname, "../../../migrations")),
    );
    yield* SyncEpoch.start(Option.none());
  }),
).pipe(Layer.provideMerge(Postgres18.database(Postgres18.socket ?? "")));
