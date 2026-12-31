import { expect, expectTypeOf, it, layer } from "@effect/vitest";
import { and, eq } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Cases } from "../conformance/Cases.ts";
import ProbeMigrations from "../conformance/migrations/migrations.js";
import { Sync } from "../definition/Sync.ts";
import { Command } from "../protocol/Command.ts";
import { Engines } from "../testing/Engines.ts";
import { Probe } from "../conformance/Probe.ts";
import { ProbeDevice } from "../conformance/ProbeDevice.ts";
import { Tx } from "../transaction/Tx.ts";
import { DeviceDatabase } from "./DeviceDatabase.ts";
import { DeviceSchema } from "./DeviceSchema.ts";
import { Devices } from "./fixture/Devices.ts";
import NotesMigrations from "./fixture/migrations/migrations.js";
import { Notes } from "./fixture/Notes.ts";
import { NotesDevice } from "./fixture/NotesDevice.ts";
import { Outbox } from "./Outbox.ts";
import { SyncClient } from "./SyncClient.ts";
import { Ids } from "../protocol/Ids.ts";

/**
 * What the typed view returns for a row the `Tx` returns: its JSON encoding, so `NaN` reads as the
 * string the row codec stored, and an absent field reads as `null`.
 */
const asViewRow = (space: string, id: string, row: Probe.Row) =>
  Effect.map(Probe.encode(row), (json) => ({
    space,
    id,
    // The row codec's encoded side is typed unknown; for the probe it's the row's JSON object.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see above
    ...(json as Probe.Row),
    note: row.note ?? null,
  }));

const decodeProbes = DeviceSchema.decodeView(Probe.table);

layer(Engines.deviceLayer)("Drizzle on the device", (it) => {
  it.effect("typed reads through the views return the rows the Tx returns", () =>
    Effect.gen(function* () {
      for (const engine of yield* Engines.Service) {
        const space = Probe.freshSpace();

        const steps = Cases.all.flatMap((each) =>
          each.steps.filter((step) => step.op === "put" || step.op === "seed"),
        );

        yield* Probe.run(engine, space, steps);

        const expected = yield* engine.transaction(
          Effect.flatMap(Tx.Service, (tx) => tx.list(Probe.table, space)),
        );

        const rows = yield* engine.sql(
          Effect.flatMap(DeviceDatabase.make, (db) =>
            db
              .select()
              .from(ProbeDevice.ProbeView)
              .where(eq(ProbeDevice.ProbeView.space, Ids.SpaceId.make(space)))
              .orderBy(ProbeDevice.ProbeView.id),
          ),
        );

        expect(rows, engine.name).toEqual(
          yield* Effect.forEach(expected, ({ id, row }) => asViewRow(space, id, row), {
            concurrency: 1,
          }),
        );
        // The view can't tell an absent `note` from a `null` one, so both decode as absent.
        expect(yield* decodeProbes(rows), engine.name).toEqual(
          expected.map(({ id, row }) => ({ space, id, ...row, note: row.note ?? undefined })),
        );

        const grouped = yield* engine.sql(
          Effect.flatMap(DeviceDatabase.make, (db) =>
            db
              .select({
                id: ProbeDevice.ProbeView.id,
                amount: ProbeDevice.ProbeView.amount,
                flag: ProbeDevice.ProbeView.flag,
              })
              .from(ProbeDevice.ProbeView)
              .where(
                and(
                  eq(ProbeDevice.ProbeView.space, Ids.SpaceId.make(space)),
                  eq(ProbeDevice.ProbeView.group, "é"),
                ),
              )
              .orderBy(ProbeDevice.ProbeView.id),
          ),
        );

        const inGroup = yield* engine.transaction(
          Effect.flatMap(Tx.Service, (tx) =>
            tx.list(Probe.table, space, { index: "group", equals: "é" }),
          ),
        );

        expect(grouped, engine.name).toEqual(
          inGroup.map(({ id, row }) => ({ id, amount: row.amount, flag: row.flag })),
        );
      }
    }),
  );

  it.effect("a read by a declared index uses its partial index on both row tables", () =>
    Effect.gen(function* () {
      for (const engine of yield* Engines.Service) {
        const db = yield* engine.sql(DeviceDatabase.make);

        const query = db
          .select()
          .from(ProbeDevice.ProbeView)
          .where(
            and(
              eq(ProbeDevice.ProbeView.space, Ids.SpaceId.make("s")),
              eq(ProbeDevice.ProbeView.group, "é"),
            ),
          )
          .toSQL();

        const plan = yield* engine.sql(
          Effect.flatMap(SqlClient.SqlClient, (sql) =>
            sql.unsafe<{ readonly detail: string }>(
              `explain query plan ${query.sql}`,
              query.params,
            ),
          ),
        );

        const details = plan.map((step) => step.detail).join("\n");
        expect(details, engine.name).toContain("USING INDEX pending_row_Probe_group");
        expect(details, engine.name).toContain("USING INDEX base_row_Probe_group");
      }
    }),
  );
});

/**
 * A newer build of the notes domain, as a rollback leaves its database behind: one more migration,
 * which adds a column to the outbox, and notes that lost `done` and gained `color`.
 */
const newer = {
  migrations: {
    ...NotesMigrations.migrations,
    "20991231000000_origin": "ALTER TABLE `sync_outbox` ADD `origin` text;",
  },
  tables: [
    Sync.table("Note", {
      class: "encrypted",
      ids: "random",
      fields: { title: Schema.String, color: Schema.optional(Schema.String) },
      indexes: ["title", "color"],
      writableBy: { notebook: ["owner"] },
    }),
    Notes.Pin,
    Notes.Choice,
    Notes.Course,
  ],
};

const columnsOf = (tables: ReadonlyArray<Sync.Any>) =>
  Effect.forEach(
    tables,
    (table) =>
      Effect.flatMap(SqlClient.SqlClient, (sql) =>
        sql<{ readonly name: string }>`select name from pragma_table_info(${table.name})`.pipe(
          Effect.map((columns) => [table.name, columns.map((column) => column.name)]),
        ),
      ),
    { concurrency: 1 },
  );

const expectedColumns = (tables: ReadonlyArray<Sync.Any>) =>
  tables.map((table) => [table.name, ["space", "id", ...Object.keys(table.fields)]]);

const schemaVersion = Effect.flatMap(SqlClient.SqlClient, (sql) =>
  Effect.map(
    sql<{ readonly schema_version: number }>`pragma schema_version`,
    ([row]) => row?.schema_version,
  ),
);

it.effect(
  "a build opens a database an older or newer build migrated, and reads its own views",
  () =>
    Effect.forEach(
      Devices.drivers,
      (driver) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          yield* DeviceDatabase.migrate(newer.migrations, newer.tables);
          yield* sql`
          insert into base_row (space, tbl, id, version, data)
          values ('nb-lena', 'Note', 'n1', 1, '{"color":"rot","done":true,"title":"Mathe"}')
        `;
          // A command the newer build queued offline, with a field this build's decoder doesn't know.
          yield* Outbox.start("client-a");
          yield* Outbox.append([
            {
              name: Notes.rename.name,
              version: Notes.rename.version,
              args: { notebook: "nb-lena", id: "n1", title: "Bio" },
              at: 0,
              mode: "Seal",
              writes: [
                {
                  space: "nb-lena",
                  table: "Note",
                  id: "n1",
                  data: `{"color":"rot","title":"Bio"}`,
                  base: Command.AtVersion.make({ version: 1 }),
                },
              ],
              failure: null,
              sealed: null,
              refused: null,
              saw: null,
              lost: null,
            },
          ]);
          yield* sql`
          update sync_outbox
          set origin = 'newer', writes = json_set(writes, '$[0].lens', 'newer')
        `;

          // Rolled back: the older build runs no migration and reads its own views.
          yield* DeviceDatabase.migrate(NotesMigrations.migrations, Notes.schema.tables);
          expect(yield* columnsOf(Notes.schema.tables), driver).toEqual(
            expectedColumns(Notes.schema.tables),
          );

          const db = yield* DeviceDatabase.make;
          expect(yield* db.select().from(NotesDevice.Note), driver).toEqual([
            { space: "nb-lena", id: "n1", title: "Mathe", done: true, signed: null },
          ]);
          expect(
            (yield* Outbox.pending).map((command) => [command.name, command.writes?.[0]?.data]),
            driver,
          ).toEqual([[Notes.rename.name, `{"color":"rot","title":"Bio"}`]]);

          // Opening again with the same build changes no schema.
          const opened = yield* schemaVersion;
          yield* DeviceDatabase.migrate(NotesMigrations.migrations, Notes.schema.tables);
          expect(yield* schemaVersion, driver).toBe(opened);

          // Rolled forward: the newer build's views come back.
          yield* DeviceDatabase.migrate(newer.migrations, newer.tables);
          expect(yield* columnsOf(newer.tables), driver).toEqual(expectedColumns(newer.tables));
        }).pipe(Effect.provide(Devices.client(driver))),
      { concurrency: 1, discard: true },
    ),
);

it.effect("a view's row read again unchanged comes back without decoding again", () =>
  Effect.gen(function* () {
    const decode = DeviceSchema.decodeView(Notes.Note);

    const row = (id: string, title: string) => ({ space: "nb-lena", id, title, done: null });

    const [mathe, bio] = yield* decode([row("n1", "Mathe"), row("n2", "Bio")]);

    const [again, renamed, added] = yield* decode([
      row("n1", "Mathe"),
      row("n2", "Chemie"),
      row("n3", "Kunst"),
    ]);

    expect(again).toBe(mathe);
    expect(renamed).not.toBe(bio);
    expect([renamed, added]).toEqual([
      { space: "nb-lena", id: "n2", title: "Chemie" },
      { space: "nb-lena", id: "n3", title: "Kunst" },
    ]);
  }),
);

it.effect("a database the migrations built before views left them rebuilds nothing", () =>
  Effect.forEach(
    Devices.drivers,
    (driver) =>
      Effect.gen(function* () {
        const before = Object.fromEntries(
          Object.entries(ProbeMigrations.migrations).filter(
            ([name]) => !name.endsWith("_views_from_code"),
          ),
        );

        yield* DeviceDatabase.migrate(before, []);
        const built = yield* schemaVersion;
        yield* DeviceDatabase.migrate(ProbeMigrations.migrations, [Probe.table]);
        expect(yield* schemaVersion, driver).toBe(built);
      }).pipe(Effect.provide(Devices.client(driver))),
    { concurrency: 1, discard: true },
  ),
);

it.effect(
  "a database from before earlier client ids' history keeps what settled for a restore and a renumber",
  () =>
    Effect.forEach(
      Devices.drivers,
      (driver) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          const before = Object.fromEntries(
            Object.entries(NotesMigrations.migrations).filter(
              ([name]) => !name.endsWith("_earlier_commands"),
            ),
          );

          // The build before settled two choices under its client id.
          yield* DeviceDatabase.migrate(before, Notes.schema.tables);
          yield* Outbox.start("client-1");

          for (const [mutationId, course] of [
            [1, "ma"],
            [2, "de"],
          ] as const) {
            yield* sql`
              insert into sync_settled_command (mutation_id, name, version, args, at, mode, settled_at)
              values (${mutationId}, ${Notes.choose.name}, 1,
                ${`{"course":"${course}","notebook":"nb-lena","school":"igs"}`}, 0, 'Mutate', 0)
            `;
          }

          yield* sql`update sync_meta set last_mutation_id = 2, settled_mutation_id = 2`;
          yield* DeviceDatabase.migrate(NotesMigrations.migrations, Notes.schema.tables);

          // The server comes back counting one of them, and the outbox takes a new client id.
          expect(yield* Outbox.restore(1, "epoch-2"), driver).toBe(true);
          yield* Outbox.renumber("client-2");

          expect(
            (yield* Outbox.pending).map((command) => command.mutationId),
            driver,
          ).toEqual([1]);
          expect(yield* Outbox.earlier, driver).toEqual(["client-1"]);

          // A later restore of a server that counts none of the old id's commands takes the first,
          // which can go again under its own id.
          expect(
            (yield* Outbox.takeEarlier(new Map([["client-1", 0]]))).map((taken) => [
              taken.clientId,
              taken.resumable,
              taken.commands.map((command) => [command.mutationId, command.args]),
            ]),
            driver,
          ).toEqual([
            ["client-1", true, [[1, { course: "ma", notebook: "nb-lena", school: "igs" }]]],
          ]);
          expect(yield* Outbox.earlier, driver).toEqual([]);
        }).pipe(Effect.provide(Devices.client(driver))),
      { concurrency: 1, discard: true },
    ),
);

// A phone that takes this build offline must still show the notebook it held.
it.effect(
  "a database from before first pulls were told apart counts only a cut first one as arriving",
  () =>
    Effect.forEach(
      Devices.drivers,
      (driver) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          const before = Object.fromEntries(
            Object.entries(NotesMigrations.migrations).filter(
              ([name]) => !name.endsWith("_first_synced"),
            ),
          );

          yield* DeviceDatabase.migrate(before, Notes.schema.tables);

          // `whole` was synced, `restoring` waits for a restore's snapshot, and `cut` lost the
          // connection during its first one.
          yield* sql`
          insert into sync_space (id, kind, role, version, synced_at) values
            ('whole', 'notebook', 'owner', 3, 5), ('restoring', 'notebook', 'owner', null, null),
            ('cut', 'notebook', 'owner', 1, null)
        `;
          yield* sql`
          insert into base_row (space, tbl, id, version, data) values
            ('restoring', 'Choice', 'ma', 0, '{}'), ('cut', 'Choice', 'ma', 1, '{}')
        `;
          yield* DeviceDatabase.migrate(NotesMigrations.migrations, Notes.schema.tables);

          // The build before, run again after an update rolled back, knows no `first_synced_at`.
          yield* sql`
            insert into sync_space (id, kind, role, version, synced_at)
            values ('rolled-back', 'notebook', 'owner', 2, 7)
          `;

          expect(
            (yield* SyncClient.spaces.run()).map((space) => [space.id, space.arriving]),
            driver,
          ).toEqual([
            ["cut", true],
            ["restoring", false],
            ["rolled-back", false],
            ["whole", false],
          ]);
        }).pipe(Effect.provide(Devices.client(driver))),
      { concurrency: 1, discard: true },
    ),
);

// So that no other id, such as the one a course has in its school, compares with a space's.
it("a device's rows and spaces carry the space's id as such", () => {
  type Row = Effect.Success<ReturnType<typeof decodeProbes>>[number];

  expectTypeOf<Row["space"]>().toEqualTypeOf<Ids.SpaceId>();
  expectTypeOf<(typeof ProbeDevice.ProbeView.space)["_"]["data"]>().toEqualTypeOf<Ids.SpaceId>();
  expectTypeOf<(typeof SyncClient.SyncedSpace.Type)["id"]>().toEqualTypeOf<Ids.SpaceId>();
});
