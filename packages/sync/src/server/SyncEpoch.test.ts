/**
 * Restores by PostgreSQL's own tools, since which numbers a dump keeps and which it changes is
 * PostgreSQL's to decide.
 */
import { NodeServices } from "@effect/platform-node";
import { PgClient } from "@effect/sql-pg";
import { describe, expect, layer } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as SqlClient from "effect/sql/SqlClient";
import type { Protocol } from "../protocol/Protocol.ts";
import { Fixture } from "../testing/Fixture.ts";
import { Postgres18 } from "../testing/Postgres18.ts";
import { Pull } from "./Pull.ts";
import { SyncEpoch } from "./SyncEpoch.ts";
import { SyncWriter } from "./SyncWriter.ts";

const socket = Postgres18.socket ?? "";

/** The last heartbeat the backup holds. */
const heartbeat = Option.some(DateTime.makeUnsafe("2026-12-24T22:45:00Z"));

/** The school's terms as an import writes them, one row under the next version. */
const imported = (school: string, name: string) =>
  SyncWriter.Service.use((writer) =>
    writer.reconcile(school, Fixture.Term, [{ id: "term-1", row: { name } }]),
  );

/** What Lena's device, which only reads, gets from a pull at its cursors. */
const pull = (
  account: string,
  syncEpoch: string,
  cursors: ReadonlyArray<typeof Protocol.Cursor.Type>,
) =>
  Pull.Service.use((service) =>
    service.pull(account, {
      clientId: "reader",
      syncEpoch,
      contract: Fixture.definition.contract,
      cursors,
      settledMutationId: 0,
      limit: 1000,
    }),
  );

const run = Effect.fn("SyncEpochTest.run")(function* (
  command: string,
  args: ReadonlyArray<string>,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const connected = ["-h", socket, "-U", "postgres", ...args];

  expect(yield* spawner.exitCode(ChildProcess.make(command, connected)), command).toBe(0);
});

/** How a dump comes back: each writes `dump` back and answers the database that holds it then. */
const ways = {
  "over the same database": (dump: string, database: string) =>
    Effect.as(
      run("pg_restore", ["--clean", "--if-exists", "--single-transaction", "-d", database, dump]),
      database,
    ),
  "into a new database": (dump: string, database: string) =>
    Effect.gen(function* () {
      const fresh = `${database}_new`;
      yield* run("createdb", [fresh]);
      yield* run("pg_restore", ["--single-transaction", "-d", fresh, dump]);

      return fresh;
    }),
  "as rows into the same tables": (dump: string, database: string) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const [tables] = yield* sql<{ readonly names: string }>`
        select string_agg(quote_ident(tablename), ', ') as names from pg_tables
        where schemaname = 'public'
      `;

      yield* sql.unsafe(`truncate ${tables?.names}`);
      yield* run("pg_restore", ["--data-only", "--disable-triggers", "-d", database, dump]);

      return database;
    }),
};

/** Three starts at once, as when the host runs `prepare` again, and how many noticed a restore. */
const starts = Effect.map(
  Effect.all(
    Array.from({ length: 3 }, () => SyncEpoch.start(heartbeat)),
    { concurrency: "unbounded" },
  ),
  (noticed) => noticed.filter(Boolean).length,
);

/** How the server stands on this copy of the database. */
const server = Effect.match(SyncEpoch.closed, {
  onSuccess: Option.match({ onNone: () => "open", onSome: () => "closed" }),
  onFailure: ({ _tag }) => _tag,
});

describe.skipIf(Postgres18.socket === null)("SyncEpoch on PostgreSQL 18", () => {
  layer(NodeServices.layer)("", (it) => {
    // After the backup, the school changes a term, which a device that only reads pulls. The restore
    // takes the change back, and the next one gets its version number.
    it.effect.each(Object.entries(ways))("a dump restored %s is one restore", ([, restore]) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const { school, lena } = yield* Fixture.school("restored");
        const files = yield* FileSystem.FileSystem;
        const dump = `${yield* files.makeTempDirectoryScoped()}/dump`;
        const [row] = yield* sql<{ readonly name: string }>`select current_database() as name`;
        const database = row?.name ?? "";
        const before = yield* SyncEpoch.current;
        yield* run("pg_dump", ["-Fc", "-f", dump, database]);
        yield* imported(school, "taken back");
        const { spaces } = yield* pull(lena.account, before, []);
        const cursors = spaces.map(({ id, version }) => ({ space: id, version }));
        const restored = yield* restore(dump, database);

        yield* Effect.gen(function* () {
          const copy = yield* SqlClient.SqlClient;

          yield* imported(school, "next");

          expect(yield* SyncEpoch.current, "PostgreSQL kept the epoch").toBe(before);
          // Nobody noticed yet: the device believes it holds the next change.
          expect((yield* pull(lena.account, before, cursors)).patches).toEqual([]);
          expect(yield* server).toBe("SyncEpoch.NotStarted");
          expect([yield* starts, yield* starts]).toEqual([1, 0]);
          expect(yield* SyncEpoch.current).not.toBe(before);
          expect(yield* server).toBe("closed");
          expect(yield* SyncEpoch.closed).toEqual(Option.some({ dataUntil: heartbeat }));

          yield* SyncEpoch.open;

          expect((yield* Effect.flip(pull(lena.account, before, cursors)))._tag).toBe(
            "Sync.EpochChanged",
          );
          expect([yield* server, yield* starts, yield* server]).toEqual(["open", 0, "open"]);
          expect(yield* copy`select from restore_start`).toHaveLength(2);
        }).pipe(
          Effect.provide(
            Fixture.engineWith().pipe(
              Layer.provideMerge(
                PgClient.layer({ host: socket, username: "postgres", database: restored }),
              ),
            ),
            // Otherwise it would reuse the outer engine's layers, on the database the dump came from.
            { local: true },
          ),
        );
      }).pipe(Effect.provide(Fixture.server)),
    );

    // Recovery to a point in time copies the files, mark and all, and ends on a new timeline, which
    // the recorded epoch then lacks.
    it.effect("a database on a new timeline is one restore", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`update restore_start set epoch = epoch || '0'`;

        expect(yield* server).toBe("SyncEpoch.NotStarted");
        expect([yield* starts, yield* starts, yield* server]).toEqual([1, 0, "closed"]);
      }).pipe(Effect.provide(Fixture.database)),
    );

    // The table came on 12.12.2026, and the oldest backups are 31 days old. An older start has to
    // stand before the restore's, or key renewals don't wait (`KeyStore.quarantined`).
    it.effect("a backup from before starts were recorded is one restore", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const before = yield* SyncEpoch.current;
        yield* sql`truncate restore_start`;

        expect([yield* starts, yield* starts, yield* server]).toEqual([1, 0, "closed"]);
        expect(
          yield* sql`select epoch from restore_start where started_at < now() - interval '35 days'`,
        ).toEqual([{ epoch: before }]);
      }).pipe(Effect.provide(Fixture.database)),
    );

    it.effect("a start that stops halfway leaves the restore for the next one", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const before = yield* SyncEpoch.current;
        yield* sql`update sync_epoch set id = id`;
        yield* sql`alter table restore_start add constraint stops check (data_until is null)`;

        expect((yield* Effect.exit(SyncEpoch.start(heartbeat)))._tag).toBe("Failure");
        expect([yield* SyncEpoch.current, yield* server]).toEqual([before, "SyncEpoch.NotStarted"]);

        yield* sql`alter table restore_start drop constraint stops`;

        expect([yield* starts, yield* starts]).toEqual([1, 0]);
      }).pipe(Effect.provide(Fixture.database)),
    );

    it.effect("a start, a full vacuum and a release before the mark are no restore", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const before = yield* SyncEpoch.current;
        const again = yield* starts;
        yield* sql`vacuum (full, freeze)`;
        const vacuumed = [yield* server, yield* starts];
        // As the release before left beta: started once, on 12.12.2026.
        yield* sql`
          update restore_start
          set mark = null, opened_at = null, started_at = '2026-12-12 05:53:46Z'
        `;
        const unmarked = [yield* server, yield* starts, yield* server];

        expect({ again, vacuumed, unmarked, epoch: yield* SyncEpoch.current }).toEqual({
          again: 0,
          vacuumed: ["open", 0],
          unmarked: ["SyncEpoch.NotStarted", 0, "open"],
          epoch: before,
        });
      }).pipe(Effect.provide(Fixture.database)),
    );

    it.effect("starts on an empty database write one id", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`truncate sync_epoch, restore_start`;

        expect(yield* starts).toBe(0);
        const ids = yield* sql<{ readonly id: string }>`select id::text as id from sync_epoch`;
        expect(ids).toEqual([{ id: (yield* SyncEpoch.current).split(":")[0] }]);
      }).pipe(Effect.provide(Fixture.database)),
    );
  });
});
