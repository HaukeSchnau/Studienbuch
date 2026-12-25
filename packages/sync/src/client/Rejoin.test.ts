import { expect, it } from "@effect/vitest";
import { AccountKey, type CryptoSuite } from "@stu/e2ee";
import { TestCrypto } from "@stu/e2ee/testing";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Reactivity from "effect/reactivity/Reactivity";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { DeviceDatabase } from "./DeviceDatabase.ts";
import { Devices } from "./fixture/Devices.ts";
import NotesMigrations from "./fixture/migrations/migrations.js";
import { Notes } from "./fixture/Notes.ts";
import { Scripted } from "./fixture/Scripted.ts";
import { Outbox } from "./Outbox.ts";
import { Rejoin } from "./Rejoin.ts";
import { Replication } from "./Replication.ts";
import { SyncClient } from "./SyncClient.ts";

type Database = Context.Context<SqlClient.SqlClient | Reactivity.Reactivity>;

/** Runs `body` on one of Lena's devices, whose engine on `database` stops when it ends. */
const withEngine = <A, E>(
  database: Database,
  body: Effect.Effect<A, E, SyncClient.Service | SqlClient.SqlClient>,
) =>
  Effect.provide(
    body,
    SyncClient.layer(Notes.schema).pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          Devices.session,
          Devices.unlocked,
          TestCrypto.layer("a"),
          Devices.disconnected,
          Layer.succeedContext(database),
        ),
      ),
    ),
  );

const onEachDriver = <E>(
  body: (database: Database) => Effect.Effect<void, E, CryptoSuite.Service>,
) =>
  Effect.forEach(
    Devices.drivers,
    (driver) =>
      Effect.flatMap(Layer.build(Devices.database(driver)), body).pipe(
        Effect.provide(TestCrypto.layer("rejoin")),
        Effect.scoped,
      ),
    { concurrency: 1, discard: true },
  );

const bytes = (fill: number) => new Uint8Array(32).fill(fill);

const create = (id: string) =>
  Effect.flatMap(SyncClient.Service, (sync) =>
    sync.mutate(Notes.create, { notebook: "nb-lena", id: Notes.NoteId.make(id), title: "Bio" }),
  );

const replicate = (remote: Parameters<SyncClient.Interface["replicate"]>[0]) =>
  Effect.flatMap(SyncClient.Service, (sync) => sync.replicate(remote));

const held = Effect.flatMap(SyncClient.Service, (sync) =>
  Effect.map(sync.status.get, (status) => status.held),
);

/**
 * A device that refuses the server's chain: a choice and a note wait, the note sealed, and it keeps
 * a renewal, a key and the box that delivered it, and its cursors, all of the chain it leaves.
 */
const refusing = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const sync = yield* SyncClient.Service;

  yield* Devices.space("igs", "school", "reader");
  yield* Devices.baseRow("igs", "Course", "ma", '{"name":"Mathe"}');
  yield* Devices.space("nb-lena", "notebook", "owner");
  yield* sync.mutate(Notes.choose, { notebook: "nb-lena", school: "igs", course: "ma" });
  yield* create("n1");

  // Both went out once, and the answer was lost.
  yield* Effect.exit(
    replicate(
      Scripted.scripted({ push: [() => Effect.fail(Replication.Disconnected.make())] }).remote,
    ),
  );
  expect((yield* Outbox.pending).map((command) => command.sealed !== null)).toEqual([false, true]);
  yield* sync.keep([{ generation: 1, operation: { renewal: "taken back" } }]);
  yield* sql`
    insert into sync_space_key (space, key_epoch, key, made_here)
    values ('nb-lena', 1, ${bytes(7)}, 0)
  `;
  yield* sql`
    insert into sync_key_box (space, key_epoch, signature, key)
    values ('nb-lena', 1, 'box-1', ${bytes(7)})
  `;
  yield* sql`update sync_space set version = 3, synced_at = 1`;

  return (yield* Outbox.meta).clientId;
});

/** What the swap touches and keeps on the device. */
const state = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  return {
    meta: yield* sql`
      select client_id, last_mutation_id, settled_mutation_id, key_generation, opened_with
      from sync_meta
    `,
    outbox: yield* sql`select mutation_id, name, sealed from sync_outbox order by mutation_id`,
    spaces: yield* sql`select id, version, synced_at from sync_space order by id`,
    rows: yield* sql`select space, tbl, id, version from base_row order by space, tbl, id`,
    keys: yield* sql`select space, key_epoch from sync_space_key`,
    boxes: yield* sql`select space, key_epoch from sync_key_box`,
    kept: yield* sql`select generation from sync_key_operation`,
    hold: yield* sql`select kept, renewal from sync_rejoin`,
  };
});

it.effect("the swap keeps every command under its id, without seals or the chain it left", () =>
  onEachDriver((database) =>
    Effect.gen(function* () {
      const clientId = yield* withEngine(database, refusing);
      yield* Effect.provide(Rejoin.swap(4), database);
      const swapped = yield* Effect.provide(state, database);

      expect(swapped.meta).toEqual([
        {
          client_id: clientId,
          last_mutation_id: 2,
          settled_mutation_id: 0,
          key_generation: 4,
          opened_with: null,
        },
      ]);
      expect(swapped.outbox).toEqual([
        { mutation_id: 1, name: Notes.choose.name, sealed: null },
        { mutation_id: 2, name: Notes.create.name, sealed: null },
      ]);
      expect(swapped.spaces).toEqual([
        { id: "igs", version: null, synced_at: null },
        { id: "nb-lena", version: null, synced_at: null },
      ]);
      expect(swapped.rows).toEqual([{ space: "igs", tbl: "Course", id: "ma", version: 0 }]);
      expect([swapped.keys, swapped.boxes, swapped.kept]).toEqual([[], [], []]);

      expect(yield* Effect.provide(Rejoin.hold, database)).toEqual(
        Option.some({ kept: [{ generation: 1, operation: { renewal: "taken back" }, keptAt: 0 }] }),
      );

      // The choice goes out under its own id, and the note waits for the student's review.
      yield* withEngine(
        database,
        Effect.gen(function* () {
          const server = Scripted.scripted({
            push: [Scripted.applyAll],
            pull: [Scripted.page({ lastMutationId: 1 })],
          });

          expect(yield* replicate(server.remote)).toBe("retry");
          expect(server.pushes.map((push) => [push.clientId, Scripted.ids(push)])).toEqual([
            [clientId, [1]],
          ]);
          expect(yield* held).toEqual(Option.some("rejoined"));
        }),
      );
    }),
  ),
);

it.effect("a swap run again changes nothing, and keeps what the device kept since", () =>
  onEachDriver((database) =>
    Effect.gen(function* () {
      yield* withEngine(database, refusing);
      yield* Effect.provide(Rejoin.swap(4), database);
      const once = yield* Effect.provide(state, database);

      yield* Effect.provide(Rejoin.swap(4), database);
      expect(yield* Effect.provide(state, database)).toEqual(once);

      // Unlocked on the server's chain, the device kept its renewals, and refuses again.
      yield* withEngine(
        database,
        Effect.flatMap(SyncClient.Service, (sync) =>
          sync.keep([{ generation: 5, operation: { renewal: "the server's" } }]),
        ),
      );
      yield* Effect.provide(Rejoin.swap(5), database);

      expect(yield* Effect.provide(Rejoin.hold, database)).toEqual(
        Option.some({
          kept: [
            { generation: 1, operation: { renewal: "taken back" }, keptAt: 0 },
            { generation: 5, operation: { renewal: "the server's" }, keptAt: 0 },
          ],
        }),
      );
    }),
  ),
);

// The renewals name the sessions a removal ended, which a device keeps no longer than the server.
it.effect("the hold forgets a renewal 35 days after the device kept it, and still stands", () =>
  onEachDriver((database) =>
    Effect.gen(function* () {
      yield* withEngine(database, refusing);
      yield* TestClock.adjust("20 days");
      yield* withEngine(
        database,
        Effect.flatMap(SyncClient.Service, (sync) =>
          sync.keep([{ generation: 2, operation: { renewal: "later" } }]),
        ),
      );
      yield* Effect.provide(Rejoin.swap(4), database);

      const generations = Effect.map(
        Effect.provide(Rejoin.hold, database),
        Option.map(({ kept }) => kept.map((each) => each.generation)),
      );

      const before = yield* generations;
      yield* TestClock.adjust("16 days");
      // The next start is enough: this device keeps and sends no renewal meanwhile.
      yield* withEngine(database, Effect.void);
      const past = yield* generations;
      yield* TestClock.adjust("20 days");
      yield* withEngine(database, Effect.void);

      expect({ before, past, empty: yield* generations }).toEqual({
        before: Option.some([1, 2]),
        past: Option.some([2]),
        empty: Option.some([]),
      });
    }),
  ),
);

it.effect("only the keys of the renewal the student reviewed lift the hold", () =>
  onEachDriver((database) =>
    Effect.gen(function* () {
      const keys0 = yield* AccountKey.derive(Redacted.make(Devices.rootKey), Devices.actor, 0);
      const record0 = yield* AccountKey.record(keys0, "first");
      const keys1 = yield* AccountKey.derive(Redacted.make(bytes(1)), Devices.actor, 1);
      const record1 = yield* AccountKey.record(keys1, { keys: keys0, record: record0 });
      const keys2 = yield* AccountKey.derive(Redacted.make(bytes(2)), Devices.actor, 2);
      const record2 = yield* AccountKey.record(keys2, { keys: keys1, record: record1 });

      yield* withEngine(
        database,
        Effect.andThen(Devices.space("nb-lena", "notebook", "owner"), create("n1")),
      );
      yield* Effect.provide(Rejoin.swap(0), database);

      yield* withEngine(
        database,
        Effect.gen(function* () {
          const sync = yield* SyncClient.Service;

          const server = Scripted.scripted({
            push: [Scripted.applyAll],
            pull: [Scripted.page(), Scripted.page(), Scripted.page({ lastMutationId: 1 })],
          });

          expect(yield* replicate(server.remote)).toBe("retry");

          // Another device renewed, or the device itself for a renewal the server made due.
          yield* sync.unlock(keys1, [record0, record1]);
          expect(yield* replicate(server.remote)).toBe("retry");
          expect(server.pushes).toEqual([]);
          expect(yield* held).toEqual(Option.some("rejoined"));
          expect(Option.isSome(yield* SyncClient.rejoined.run())).toBe(true);

          yield* sync.reviewed(record2);
          yield* sync.unlock(keys2, [record0, record1, record2]);

          expect(yield* replicate(server.remote)).toBe("idle");
          expect(server.pushes.map(Scripted.ids)).toEqual([[1]]);
          expect(yield* SyncClient.rejoined.run()).toEqual(Option.none());
        }),
      );
    }),
  ),
);

it.effect("a database from before the hold opens and rejoins", () =>
  Effect.forEach(
    Devices.drivers,
    (driver) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        const before = Object.fromEntries(
          Object.entries(NotesMigrations.migrations).filter(
            ([name]) => !name.endsWith("_rejoin_hold"),
          ),
        );

        // The build before kept a renewal.
        yield* DeviceDatabase.migrate(before, Notes.schema.tables);
        yield* Outbox.start("client-1");
        yield* sql`
          insert into sync_key_operation (generation, operation, kept_at)
          values (1, '{"renewal":"kept"}', 5)
        `;

        yield* DeviceDatabase.migrate(NotesMigrations.migrations, Notes.schema.tables);
        yield* Rejoin.swap(2);

        expect(yield* Rejoin.hold, driver).toEqual(
          Option.some({ kept: [{ generation: 1, operation: { renewal: "kept" }, keptAt: 5 }] }),
        );
      }).pipe(Effect.provide(Devices.client(driver))),
    { concurrency: 1, discard: true },
  ),
);
