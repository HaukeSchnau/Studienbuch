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

// Every commit with a `NOTIFY` takes one lock (`object`) for the whole PostgreSQL, which all test files
// share. A commit may wait for it for a moment, and that isn't the wait a test looks for.
const forLock = "wait_event_type = 'Lock' and wait_event <> 'object'";

/**
 * Waits until `count` transactions in this database wait for another's lock. It asks again at
 * once, because nothing else could tell.
 */
export const waiting = (count: number) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    sql<{ readonly waiting: number }>`
      select count(*)::int as waiting from pg_stat_activity
      where datname = current_database() and ${sql.literal(forLock)}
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
      where datname = current_database() and ${sql.literal(forLock)}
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

const schoolTables = [
  "School",
  "SchoolYear",
  "Term",
  "Subject",
  "SchoolClass",
  "Course",
  "CourseOffering",
  "Teacher",
  "Room",
  "Closure",
  "WeekLabel",
  "ImportStatus",
  "SchoolEnd",
];

/**
 * Refuses spaces and rows under ids the server doesn't give: such an id once hid a fault from every
 * test, since a course's space and the course had the same one. Stricter than the server in one point,
 * a test gives no two things one id. Two transactions at once can still do that.
 */
const refuseImpossible = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // The tables whose rows carry another's id on purpose.
  const whose = (table: string) => `case ${table}
    when 'ImportStatus' then 'School' when 'SchoolEnd' then 'School'
    when 'NotebookProfile' then 'Notebook' when 'Enrollment' then 'Term' else ${table} end`;

  const listed = schoolTables.map((table) => `'${table}'`).join(", ");

  yield* sql.unsafe(`create index test_row_id on sync_row (id)`);
  yield* sql.unsafe(`
    create function test_space() returns trigger language plpgsql as $$ declare
      other text := (select tbl from sync_row where id = new.id and tbl ~ '^[A-Z]'
        and ${whose("tbl")} is distinct from initcap(new.kind) limit 1);
    begin
      if new.kind = 'course' and new.id is distinct from 'course-' || left(encode(sha256(
        convert_to(new.parent_id, 'UTF8') || '\\x00'::bytea || convert_to(new.key, 'UTF8')
      ), 'hex'), 32) then
        raise exception 'The course space % isn''t the one of Schools.courseSpace', new.id;
      end if;
      if other is not null then
        raise exception 'The % space % has the id of a %', new.kind, new.id, other;
      end if;
      return new;
    end $$
  `);
  yield* sql.unsafe(`
    create trigger test_space before insert or update of id, kind, parent_id, key on space
    for each row execute function test_space()
  `);
  yield* sql.unsafe(`
    create function test_row() returns trigger language plpgsql as $$ declare
      held space := (select s from space s where s.id = new.space_id);
      wanted text := case when new.tbl in (${listed}) then 'school'
        when new.tbl in ('Lesson', 'Exam') then 'course' else 'notebook' end;
      only_id text := case
        when ${whose("new.tbl")} in ('School', 'Notebook') then new.space_id
        when new.tbl = 'Enrollment' then new.data ->> 'termId'
        when new.tbl = 'CourseOffering' then (new.data ->> 'courseId') || '@' || (new.data ->> 'termId')
      end;
      other text := (select tbl from sync_row where id = new.id and tbl ~ '^[A-Z]'
        and ${whose("tbl")} <> ${whose("new.tbl")} limit 1);
    begin
      if new.tbl !~ '^[A-Z]' or held.kind is null or held.kind not in ('school', 'course', 'notebook') then
        return new;
      end if;
      if length(new.id) not between 1 and 64 then
        raise exception 'The % % has an id outside Ids.Id', new.tbl, new.id;
      end if;
      if held.kind <> wanted then
        raise exception 'The % % doesn''t lie in a %''s space', new.tbl, new.id, wanted;
      end if;
      if wanted = 'course' and new.data ->> 'courseId' <> held.key then
        raise exception 'The % % lies in the space of another course', new.tbl, new.id;
      end if;
      if new.id <> only_id then
        raise exception 'The % % has the id % on the server', new.tbl, new.id, only_id;
      end if;
      if new.data is not null and new.tbl in
        ('Homework', 'Grade', 'Absence', 'ExamSubjects', 'CourseHistory', 'DeviceName', 'NotebookProfile') then
        raise exception 'The server never holds a % in plaintext', new.tbl;
      end if;
      if other is not null or (${whose("new.tbl")} not in ('School', 'Notebook')
        and exists (select 1 from space where id = new.id)) then
        raise exception 'The % % has the id of a %', new.tbl, new.id, coalesce(other, 'space');
      end if;
      return new;
    end $$
  `);
  yield* sql.unsafe(`
    create trigger test_row before insert or update of space_id, tbl, id on sync_row
    for each row execute function test_row()
  `);
});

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
    yield* refuseImpossible;
    yield* SyncEpoch.start(Option.none());
  }),
).pipe(Layer.provideMerge(Postgres18.database(Postgres18.socket ?? "")));
