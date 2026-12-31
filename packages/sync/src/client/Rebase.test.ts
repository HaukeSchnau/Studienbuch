import { describe, expect, it } from "@effect/vitest";
import { SealedRow } from "@stu/e2ee";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import type * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { Sync } from "../definition/Sync.ts";
import { Command } from "../protocol/Command.ts";
import { Protocol } from "../protocol/Protocol.ts";
import { Refusal } from "../protocol/Refusal.ts";
import { Statements } from "../testing/Statements.ts";
import { Devices } from "./fixture/Devices.ts";
import { Notes } from "./fixture/Notes.ts";
import { Keyring } from "./Keyring.ts";
import { Outbox } from "./Outbox.ts";
import { Rebase } from "./Rebase.ts";

/** The server's rows as the device last pulled them, and one row it holds unopened. */
const pulled = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    insert into base_row (space, tbl, id, version, data) values
      ('nb-lena', 'Note', 'n1', 3, '{"title":"Mathe"}'),
      ('nb-lena', 'Note', 'n2', 4, '{"done":true,"title":"Bio"}'),
      ('nb-lena', 'Note', 'n4', 6, '{"title":"Kunst"}'),
      ('nb-lena', 'Choice', 'ma', 2, '{"course":"ma"}'),
      ('igs', 'Course', 'ma', 1, '{"name":"Mathe"}')
  `;
  yield* sql`
    insert into sync_sealed_row (space, id, version, tbl, envelope, ct) values
      ('nb-lena', 'n1', 3, 'Note', null, null),
      ('nb-lena', 'n2', 4, 'Note', null, null),
      ('nb-lena', 'n4', 6, 'Note', null, null),
      ('nb-lena', 'n3', 5, null, '{"format":9}', x'00')
  `;
  // The overlay of a command still waiting, which `holds` must leave as it found it.
  yield* sql`insert into pending_row (space, tbl, id, data) values ('nb-lena', 'Note', 'n1', null)`;
});

/** A command among the ids the server forgot, as the outbox holds it. */
const forgotten = (
  mutator: Sync.AnyMutator,
  args: Schema.Json,
  writes: ReadonlyArray<Outbox.Draft> | null = null,
): Outbox.Command => ({
  mutationId: 1,
  name: mutator.name,
  version: mutator.version,
  args,
  at: 0,
  mode: mutator.mode,
  writes,
  failure: null,
  sealed: null,
  refused: null,
  saw: null,
  lost: null,
});

const note = (id: string) => ({ notebook: "nb-lena", id });

const rename = (id: string, title: string) => forgotten(Notes.rename, { ...note(id), title });

interface Case {
  readonly command: Outbox.Command;
  /** The device's later commands: forgotten ones the rows hold, then those the server ran. */
  readonly after?: ReadonlyArray<Outbox.Command>;
  readonly held: boolean;
}

const cases = {
  "a patch whose value the row holds": { command: rename("n1", "Mathe"), held: true },
  "a patch whose value the row lacks": { command: rename("n1", "Neu"), held: false },
  // Another device ticked the note off since, which the rename leaves alone.
  "a patch after another field changed": { command: rename("n2", "Bio"), held: true },
  // The device renamed the note twice, and the rows hold the second.
  "a patch the device's own later patch replaced": {
    command: rename("n1", "Alt"),
    after: [rename("n1", "Mathe")],
    held: true,
  },
  // Another device renamed n4 since the device's later rename of it, which says nothing about n1.
  "a patch the device's later patch replaced, beside another row changed since": {
    command: rename("n1", "Alt"),
    after: [rename("n1", "Mathe"), rename("n4", "Werken")],
    held: true,
  },
  // The device's later rename replaced this one, and another device renamed the note since. A later
  // command runs on today's rows, not those it ran on, so only rows equal to the server's count.
  "a patch the device's later patch replaced, changed since": {
    command: rename("n2", "Alt"),
    after: [rename("n2", "Chemie")],
    held: false,
  },
  // The later rename fails once the delete ran, so the rows still lack the delete.
  "a delete a later held command can't follow": {
    command: forgotten(Notes.remove, note("n2")),
    after: [rename("n2", "Bio")],
    held: false,
  },
  // Only this command makes n2, so the row exists because it ran, though the title changed since
  // and the notebook is full, which the mutator checks before its insert.
  "a create whose row exists, edited since": {
    command: forgotten(Notes.create, { ...note("n2"), title: "Alt" }, [
      {
        space: "nb-lena",
        table: "Note",
        id: "n2",
        data: `{"title":"Alt"}`,
        base: Command.Absent.make({}),
      },
    ]),
    held: true,
  },
  "a delete of a row that is gone": { command: forgotten(Notes.remove, note("n9")), held: true },
  "a delete of a row that is there": { command: forgotten(Notes.remove, note("n1")), held: false },
  "a readable command whose row holds": {
    command: forgotten(Notes.choose, { notebook: "nb-lena", school: "igs", course: "ma" }),
    held: true,
  },
  "a refusal on the current rows": {
    command: forgotten(Notes.choose, { notebook: "nb-lena", school: "igs", course: "de" }),
    held: false,
  },
  // The device can't see n3, so the delete writes nothing here, though the row is on the server.
  "a row the command last wrote that the device holds unopened": {
    command: forgotten(Notes.remove, note("n3"), [
      { space: "nb-lena", table: "Note", id: "n3", data: null, base: Command.Absent.make({}) },
    ]),
    held: false,
  },
  "a mutator this build lacks": {
    command: { ...forgotten(Notes.remove, note("n9")), name: "note.archive" },
    held: false,
  },
} satisfies Record<string, Case>;

describe("Rebase.holds", () => {
  it.effect("says whether the server's rows hold a command's effect, and keeps the overlay", () =>
    Effect.forEach(
      Devices.drivers,
      (driver) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* pulled;

          for (const [name, { command, after = [], held }] of Object.entries<Case>(cases)) {
            expect(
              yield* Rebase.holds(Notes.schema, Devices.actor, command, after),
              `${driver}: ${name}`,
            ).toBe(held);
          }

          expect(yield* sql`select space, tbl, id, data from pending_row`, driver).toEqual([
            { space: "nb-lena", tbl: "Note", id: "n1", data: null },
          ]);
        }).pipe(Effect.provide(Devices.database(driver)), Effect.scoped),
      { concurrency: 1, discard: true },
    ),
  );
});

describe("Rebase.replay", () => {
  // As after a rollback: a newer build queued these offline, with the drafts its run left.
  const drafted: ReadonlyArray<Outbox.Draft> = [
    {
      space: "nb-lena",
      table: "Note",
      id: "n1",
      data: `{"done":true,"title":"Neu"}`,
      base: Command.AtVersion.make({ version: 3 }),
    },
  ];

  const newer = {
    "a mutator this build lacks": { ...rename("n1", "Neu"), name: "note.archive" },
    "a newer version of a mutator this build has": {
      ...rename("n1", "Neu"),
      version: Notes.rename.version + 1,
    },
  } satisfies Record<string, Outbox.Command>;

  it.effect(
    "runs this build's commands on a newer build's drafts, and keeps them for the push",
    () =>
      Effect.forEach(
        Devices.drivers.flatMap((driver) =>
          Object.entries(newer).map(([name, command]) => [driver, name, command] as const),
        ),
        ([driver, name, command]) =>
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const at = `${driver}: ${name}`;
            yield* pulled;
            yield* Outbox.start("client-a");
            yield* Outbox.append([{ ...command, writes: drafted }]);
            // The student renames the note again on this build.
            yield* Outbox.append([rename("n1", "Physik")]);
            yield* Rebase.replay(Notes.schema, Devices.actor);

            // With drafts and no failure, `Sealing.seal` seals them rather than holding the push.
            const [first, second] = yield* Outbox.pending;
            expect([first?.writes, first?.failure], at).toEqual([drafted, null]);
            expect(
              second?.writes?.map((draft) => [JSON.parse(draft.data ?? "null"), draft.base]),
              at,
            ).toEqual([
              [{ done: true, title: "Physik" }, Command.AfterMutation.make({ mutationId: 1 })],
            ]);
            expect(
              yield* sql`select data from sync_row_view where space = 'nb-lena' and id = 'n1'`,
              at,
            ).toEqual([{ data: `{"done":true,"title":"Physik"}` }]);
          }).pipe(Effect.provide(Devices.database(driver)), Effect.scoped),
        { concurrency: 1, discard: true },
      ),
  );

  it.effect("a command refused for its photo stays refused on a build that lacks its mutator", () =>
    Effect.forEach(
      Object.entries(newer),
      ([name, command]) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const lost: Refusal.Reason = { _tag: Refusal.BlobLost.make()._tag };
          yield* pulled;
          yield* Outbox.start("client-a");
          yield* Outbox.append([{ ...command, writes: drafted, refused: lost }]);
          yield* Rebase.replay(Notes.schema, Devices.actor);

          const [waiting] = yield* Outbox.pending;
          expect([waiting?.writes, waiting?.failure?._tag], name).toEqual([[], lost._tag]);
          expect(
            yield* sql`select data from sync_row_view where space = 'nb-lena' and id = 'n1'`,
            name,
          ).toEqual([{ data: `{"title":"Mathe"}` }]);
        }).pipe(Effect.provide(Devices.database("sqlite-node")), Effect.scoped),
      { concurrency: 1, discard: true },
    ),
  );

  it.effect(
    "shows no row of a sent command under an id another encrypted table holds, and keeps what it sent",
    () =>
      Effect.forEach(
        Devices.drivers,
        (driver) =>
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            yield* pulled;

            // The push sent a pin under n2's id before the pull brought another device's note n2.
            const draft: Outbox.Draft = {
              space: "nb-lena",
              table: "Pin",
              id: "n2",
              data: `{"title":"Oben"}`,
              base: Command.Absent.make({}),
            };

            const sealed = Command.Seal.make({
              mutationId: 1,
              at: DateTime.makeUnsafe(0),
              writes: [
                {
                  space: "nb-lena",
                  id: "n2",
                  base: Command.Absent.make({}),
                  envelope: SealedRow.Envelope.make({
                    format: 1,
                    suite: 1,
                    keyEpoch: 0,
                    author: Devices.actor,
                  }),
                  ct: new Uint8Array(4),
                },
              ],
              boxes: [],
              links: [],
            });

            yield* Outbox.start("client-a");
            yield* Outbox.append([
              {
                ...forgotten(Notes.pin, { ...note("n2"), title: "Oben" }, [draft]),
                sealed,
              },
            ]);
            yield* Rebase.replay(Notes.schema, Devices.actor);

            expect(
              yield* sql`select tbl from sync_row_view where space = 'nb-lena' and id = 'n2'`,
              driver,
            ).toEqual([{ tbl: "Note" }]);
            expect(
              (yield* Outbox.pending).map((each) => [each.writes, each.failure, each.sealed]),
              driver,
            ).toEqual([[[draft], null, sealed]]);
          }).pipe(Effect.provide(Devices.database(driver)), Effect.scoped),
        { concurrency: 1, discard: true },
      ),
  );
});

describe("Rebase.replay's tables", () => {
  it.effect("are those whose waiting rows came out otherwise", () =>
    Effect.forEach(
      Devices.drivers,
      (driver) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          const replay = Effect.map(Rebase.replay(Notes.schema, Devices.actor), (tables) =>
            [...tables].sort(),
          );

          yield* pulled;
          yield* Outbox.start("client-a");
          yield* Outbox.append([rename("n2", "Physik")]);
          yield* Outbox.append([
            forgotten(Notes.choose, { notebook: "nb-lena", school: "igs", course: "ma" }),
          ]);
          const first = yield* replay;
          // A pull that changed nothing these commands write, so their screens needn't read again.
          const again = yield* replay;
          yield* sql`
            update base_row set version = 7, data = '{"done":false,"title":"Bio"}'
            where tbl = 'Note' and id = 'n2'
          `;
          // Another device opened n2 again, under the rename that waits.
          const reopened = yield* replay;

          expect([first, again, reopened], driver).toEqual([["Choice", "Note"], [], ["Note"]]);
        }).pipe(Effect.provide(Devices.database(driver)), Effect.scoped),
      { concurrency: 1, discard: true },
    ),
  );
});

describe("Rebase.applyPull", () => {
  /** Opens every row to a note titled by its id, except those of a format this build lacks. */
  const opener: Rebase.Opener = {
    openBox: () => Effect.succeed([]),
    openRows: (rows) =>
      Effect.succeed(
        rows.map((row) =>
          JSON.stringify(row.envelope).includes(`"format":9`)
            ? Option.none()
            : Option.some({ table: "Note", json: JSON.stringify({ title: row.id }) }),
        ),
      ),
  };

  /** A page of `count` sealed rows of Lena's notebook, of which `n0` is of a newer format. */
  const page = (count: number): Protocol.PullResponse => ({
    syncEpoch: "epoch-1",
    spaces: [{ id: "nb-lena", kind: "notebook", role: "owner", version: count, keyEpoch: 0 }],
    patches: [
      {
        space: "nb-lena",
        reset: false,
        to: count,
        ops: Array.from({ length: count }, (_, index) => ({
          tbl: "",
          id: `n${index}`,
          version: index + 1,
          row: Protocol.Sealed.make({
            envelope: { format: index === 0 ? 9 : 1 },
            ct: new Uint8Array([index, 0, 255]),
          }),
        })),
      },
    ],
    removed: [],
    lastMutationId: 0,
    refusals: [],
    more: false,
  });

  // On the web each statement is a message to the database's worker, which a phone answers slowly.
  it.effect(
    "takes a page's sealed rows in as many statements at any size, parking what's shut",
    () =>
      Effect.forEach(
        Devices.drivers,
        (driver) =>
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;

            const sizes = yield* Effect.forEach(
              [3, 40],
              (count) =>
                Effect.gen(function* () {
                  yield* sql`delete from base_row`;
                  yield* sql`delete from sync_sealed_row`;
                  yield* sql`delete from sync_space`;
                  // n2 was a pin, so the page moves it to another table.
                  yield* sql`insert into base_row values ('nb-lena', 'Pin', 'n2', 1, '{}')`;
                  yield* sql`
                insert into sync_sealed_row (space, id, version, tbl, envelope, ct)
                values ('nb-lena', 'n2', 1, 'Pin', null, null)
              `;

                  let tables = new Set<string>();

                  const statements = yield* Statements.count(
                    Effect.map(Rebase.applyPull(page(count), 0, opener), (applied) => {
                      tables = applied.tables;
                    }),
                  );

                  return { statements, tables: [...tables].sort() };
                }),
              { concurrency: 1 },
            );

            const [small, large] = sizes;
            expect(large, driver).toEqual(small);
            expect(small?.tables, driver).toEqual(["Note", "Pin"]);

            expect(
              yield* sql`select tbl, count(*) as rows from base_row group by tbl`,
              driver,
            ).toEqual([{ tbl: "Note", rows: 39 }]);
            expect(yield* sql`select data from base_row where id = 'n39'`, driver).toEqual([
              { data: `{"title":"n39"}` },
            ]);

            const parked = yield* sql<{ readonly envelope: string; readonly ct: Uint8Array }>`
            select envelope, ct from sync_sealed_row where tbl is null
          `;

            expect(
              parked.map((row) => [row.envelope, [...new Uint8Array(row.ct)]]),
              driver,
            ).toEqual([[`{"format":9}`, [0, 0, 255]]]);
          }).pipe(Effect.provide(Devices.database(driver)), Effect.scoped),
        { concurrency: 1, discard: true },
      ),
  );
});

describe("Rebase.reopen", () => {
  // After a restore of the server, a box from before can sit at version 0 beside the box the server
  // lists now, each giving another key for one epoch. The listed box's key wins, whatever its id.
  it.effect("keeps the key of the box the server lists over one from before its snapshot", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      // The stub opens each box to a key filled with its byte, as the device's keys would.
      const opener: Rebase.Opener = {
        openBox: (_space, data) =>
          Effect.succeed([
            {
              epoch: 1,
              key: Redacted.make(
                new Uint8Array(32).fill(JSON.stringify(data).includes("stale") ? 7 : 8),
              ),
            },
          ]),
        openRows: (rows) => Effect.succeed(rows.map(() => Option.none())),
      };

      yield* sql`
        insert into sync_space (id, kind, role, version, key_epoch)
        values ('nb-lena', 'notebook', 'owner', 4, 1)
      `;
      yield* sql`
        insert into base_row (space, tbl, id, version, data) values
          ('nb-lena', '_key', '1:lena', 4, '{"signature":"listed"}'),
          ('nb-lena', '_key', '2:lena', 0, '{"signature":"stale"}')
      `;
      yield* Rebase.reopen(opener, "nb-lena");
      const key = yield* Keyring.currentKey("nb-lena", 1);

      expect(Option.map(key, (each) => Redacted.value(each)[0])).toEqual(Option.some(8));
    }).pipe(Effect.provide(Devices.database("sqlite-node")), Effect.scoped),
  );
});
