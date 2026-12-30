import { describe, expect, layer } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as SqlClient from "effect/sql/SqlClient";
import { Command } from "../protocol/Command.ts";
import { Protocol } from "../protocol/Protocol.ts";
import { Postgres18 } from "../testing/Postgres18.ts";
import { Fixture } from "../testing/Fixture.ts";
import { Tx } from "../transaction/Tx.ts";
import { Compaction } from "./Compaction.ts";
import { Pull } from "./Pull.ts";
import { Push } from "./Push.ts";
import { Spaces } from "./Spaces.ts";
import { SyncWriter } from "./SyncWriter.ts";

const { contract } = Fixture.definition;

/** Where every test's clock starts, and so the day each command and tombstone carries. */
const start = DateTime.makeUnsafe(0);

const later = (amount: Partial<DateTime.DateTime.PartsForMath>) => DateTime.add(start, amount);

type School = Effect.Success<ReturnType<typeof Fixture.school>>;

const push = (
  account: string,
  clientId: string,
  commands: ReadonlyArray<Command.Any>,
  protocol = contract.protocol,
) =>
  Effect.flatMap(Push.Service, (service) =>
    service.push(account, {
      clientId,
      syncEpoch: null,
      contract: { ...contract, protocol },
      commands,
    }),
  );

const pull = (
  account: string,
  clientId: string,
  settledMutationId: number,
  cursors: ReadonlyArray<typeof Protocol.Cursor.Type> = [],
  limit = 1000,
) =>
  Effect.flatMap(Pull.Service, (service) =>
    service.pull(account, {
      clientId,
      syncEpoch: null,
      contract,
      cursors,
      settledMutationId,
      limit,
    }),
  );

/** What an effect answered: its value's summary, or the tag it failed with. */
const tagged = <A, R>(
  effect: Effect.Effect<A, { readonly _tag: string }, R>,
  ok: (a: A) => string,
) =>
  effect.pipe(
    Effect.map(ok),
    Effect.catch((error) => Effect.succeed(error._tag)),
  );

const outcomes = (response: Protocol.PushResponse) =>
  response.outcomes.map((outcome) => `${outcome.mutationId} ${outcome._tag}`).join(", ");

const enroll = (mutationId: number, world: School, courseIds: ReadonlyArray<string>) =>
  Command.Mutate.make({
    mutationId,
    name: Fixture.setEnrollment.name,
    version: 1,
    args: { notebook: world.lena.notebook, school: world.school, termId: world.term, courseIds },
    at: start,
  });

const logged = (client: string) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    sql<{ readonly id: number }>`
      select mutation_id::float8 as id from command_log where client_id = ${client}
      order by mutation_id
    `.pipe(Effect.map((rows) => rows.map((row) => row.id))),
  );

const known = (client: string) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    sql`select 1 from sync_client where id = ${client}`.pipe(Effect.map((rows) => rows.length)),
  );

/**
 * Pulls page by page from `cursors` as `client`, as a device applies them, into its rows, and
 * runs `between` after each page.
 */
const pullAll = Effect.fn("CompactionTest.pullAll")(function* (
  account: string,
  client: string,
  held: Map<string, Map<string, number>>,
  cursors: Map<string, number>,
  limit: number,
  between: (
    page: number,
  ) => Effect.Effect<unknown, never, SqlClient.SqlClient | SyncWriter.Service> = () => Effect.void,
) {
  const resets: Array<string> = [];

  for (let page = 0, more = true; more; page++) {
    expect(page, "the pages end").toBeLessThan(20);

    const response = yield* pull(
      account,
      client,
      0,
      [...cursors].map(([space, version]) => ({ space, version })),
      limit,
    );

    const versions = response.patches.flatMap((patch) =>
      patch.ops.map((op) => `${patch.space}@${op.version}`),
    );

    expect(versions.length <= limit || new Set(versions).size === 1, "the page fits").toBe(true);

    for (const patch of response.patches) {
      if (patch.reset) resets.push(patch.space);
      const rows = patch.reset ? new Map<string, number>() : (held.get(patch.space) ?? new Map());

      for (const op of patch.ops) {
        if (op.row._tag === "Deleted") rows.delete(op.id);
        else rows.set(op.id, op.version);
      }

      held.set(patch.space, rows);
      cursors.set(patch.space, patch.to);
    }

    more = response.more;
    yield* between(page);
  }

  return resets;
});

const liveRows = (space: string) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    sql<{ readonly id: string; readonly version: number }>`
      select id, version::float8 as version from sync_row
      where space_id = ${space} and data is not null
    `.pipe(Effect.map((rows) => new Map(rows.map((row) => [row.id, row.version])))),
  );

const floorOf = (space: string) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    sql<{ readonly floor: number }>`
      select floor::float8 as floor from space where id = ${space}
    `.pipe(Effect.map(([row]) => row?.floor)),
  );

interface Commit {
  readonly put?: ReadonlyArray<string>;
  readonly remove?: ReadonlyArray<string>;
}

/** One commit of lessons to `space`, as an import writes them. */
const commit = Effect.fn("CompactionTest.commit")(function* (
  space: string,
  { put = [], remove = [] }: Commit,
) {
  const writer = yield* SyncWriter.Service;

  yield* writer.write(
    space,
    [Fixture.Lesson],
    Effect.gen(function* () {
      const tx = yield* Tx.Service;

      for (const id of put) yield* tx.put(Fixture.Lesson, space, id, { room: "A", day: "mon" });

      for (const id of remove) yield* tx.remove(Fixture.Lesson, space, id);
    }),
  );
});

/** A School space that `account` reads, with lessons written by `commits` in turn. */
const lessons = Effect.fn("CompactionTest.lessons")(function* (
  space: string,
  account: string,
  commits: ReadonlyArray<Commit>,
) {
  const spaces = yield* Spaces.Service;
  yield* spaces.create(space, Fixture.School);
  yield* spaces.addMember(space, account, "reader");

  for (const each of commits) yield* commit(space, each);
});

const named = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, index) => `${prefix}-${String(index).padStart(4, "0")}`);

describe.skipIf(Postgres18.socket === null)("Compaction on PostgreSQL 18", () => {
  layer(Fixture.server)((it) => {
    it.effect("an entry goes 90 days after its answer, and a device a year away loses its id", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const world = yield* Fixture.school("forget");
        const phone = "forget-phone";
        const tablet = "forget-tablet";
        const { account } = world.lena;

        expect(
          outcomes(
            yield* push(account, phone, [
              enroll(1, world, ["ma"]),
              enroll(2, world, ["bio"]),
              enroll(3, world, ["de"]),
            ]),
          ),
        ).toBe("1 Applied, 2 Rejected, 3 Applied");

        // The phone settled 1, then went dark before it showed the refusal of 2.
        yield* pull(account, phone, 1);
        yield* push(account, tablet, [enroll(1, world, ["ma"])]);
        yield* pull(account, tablet, 1);

        yield* Compaction.forget(later({ days: 89 }));
        expect(yield* logged(phone)).toEqual([1, 2, 3]);
        yield* Compaction.forget(later({ days: 90 }));
        expect([yield* logged(phone), yield* logged(tablet)]).toEqual([[], []]);

        // Back, the phone learns that the server forgot 2 and 3, which it answered before the day
        // 89 days ago. The refusal of 2 it never picked up is gone with its entry, and nothing
        // runs twice.
        const back = yield* pull(account, phone, 1);

        expect([back.lastMutationId, back.refusals, back.forgotten]).toEqual([
          3,
          [],
          { through: 3, before: Compaction.forgottenBefore(start) },
        ]);

        expect(outcomes(yield* push(account, phone, [enroll(2, world, ["bio"])]))).toBe(
          "2 Forgotten",
        );

        // Twelve months without contact is the limit, whatever the device left unsettled, and no
        // row names a device the server forgot.
        yield* sql`
          update sync_row set written_by_client = ${tablet}, written_by_mutation = 1
          where space_id = ${world.lena.notebook}
        `;

        yield* Compaction.forget(later({ months: 12, days: -1 }));
        expect([yield* known(phone), yield* known(tablet)]).toEqual([1, 1]);
        yield* Compaction.forget(later({ months: 12 }));
        expect([yield* known(phone), yield* known(tablet)]).toEqual([0, 0]);
        expect(yield* sql`select 1 from sync_row where written_by_client = ${tablet}`).toEqual([]);

        // Twelve months from 29 February end on 28 February.
        yield* sql`
          insert into sync_client (id, account_id, last_mutation_id, seen_on)
          values ('forget-leap', ${account}, 0, '1972-02-29')
        `;

        yield* Compaction.forget(DateTime.makeUnsafe("1973-02-27T12:00:00Z"));
        expect(yield* known("forget-leap")).toBe(1);
        yield* Compaction.forget(DateTime.makeUnsafe("1973-02-28T12:00:00Z"));
        expect(yield* known("forget-leap")).toBe(0);
      }),
    );

    it.effect("a forgotten device gets ClientUnknown, takes a new id and converges", () =>
      Effect.gen(function* () {
        const world = yield* Fixture.school("return");
        const phone = "return-phone";
        const { account, notebook } = world.lena;
        yield* push(account, phone, [enroll(1, world, ["ma"])]);
        const first = yield* pull(account, phone, 0);
        const cursors = first.patches.map((patch) => ({ space: patch.space, version: patch.to }));
        yield* pull(account, phone, 1, cursors);
        yield* Compaction.forget(later({ months: 13 }));

        const answers = [
          yield* tagged(pull(account, phone, 1, cursors), () => "ok"),
          yield* tagged(push(account, phone, [enroll(2, world, ["ma", "de"])]), outcomes),
        ];

        expect(answers).toEqual(["Sync.ClientUnknown", "Sync.ClientUnknown"]);

        // The device renumbers what it hasn't sent from 1 under a new id, and keeps its cursors.
        const renewed = "return-phone-2";
        expect(outcomes(yield* push(account, renewed, [enroll(1, world, ["ma", "de"])]))).toBe(
          "1 Applied",
        );

        const after = yield* pull(account, renewed, 0, cursors);
        const ops = after.patches.flatMap((patch) => (patch.space === notebook ? patch.ops : []));

        expect(after.lastMutationId).toBe(1);
        expect(ops.map((op) => (op.row._tag === "Readable" ? op.row.data : op.row._tag))).toEqual([
          { termId: world.term, courseIds: ["ma", "de"] },
        ]);
      }),
    );

    it.effect(
      "a command sent again after its entry went is forgotten, or applied for protocol 2",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const world = yield* Fixture.school("rewound");
          const phone = "rewound-phone";
          const { account } = world.lena;
          const commands = [enroll(1, world, ["ma"]), enroll(2, world, ["de"])];
          yield* push(account, phone, commands);
          yield* pull(account, phone, 2);
          yield* sql`update sync_client set seen_on = '1969-06-01' where id = ${phone}`;

          // Before the entries go, the same bytes are a duplicate, and the push counts as contact.
          expect(yield* tagged(push(account, phone, commands), outcomes)).toBe(
            "1 Applied, 2 Applied",
          );

          const seen = yield* sql<{ readonly seenOn: string }>`
          select seen_on::text as "seenOn" from sync_client where id = ${phone}
        `;

          expect(seen).toEqual([{ seenOn: "1970-01-01" }]);

          yield* Compaction.forget(later({ days: 90 }));

          // The push stops at the first forgotten id, so a new command behind it waits until the
          // device has decided what became of the old ones.
          const fresh = enroll(3, world, ["de", "en"]);
          const forgotten = yield* push(account, phone, [...commands, fresh]);
          expect([outcomes(forgotten), forgotten.lastMutationId]).toEqual(["1 Forgotten", 2]);

          // An app one release back can't read `Forgotten`, and keeps the answer it had before.
          expect(yield* tagged(push(account, phone, commands, 2), outcomes)).toBe(
            "1 Applied, 2 Applied",
          );

          const after = yield* pull(account, phone, 0);
          expect(after.forgotten).toEqual({
            through: 2,
            before: Compaction.forgottenBefore(start),
          });
        }),
    );

    it.effect(
      "a client's entries go as a prefix, though a clock that stepped back dated them",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const world = yield* Fixture.school("stepped");
          const phone = "stepped-phone";
          const { account } = world.lena;

          yield* push(account, phone, [
            enroll(1, world, ["ma"]),
            enroll(2, world, ["de"]),
            enroll(3, world, ["en"]),
          ]);

          // The server's clock ran a day ahead for #1, and was set right before #2.
          yield* sql`
          update command_log set processed_at = ${DateTime.toDateUtc(later({ days: 1 }))}
          where client_id = ${phone} and mutation_id = 1
        `;

          yield* sql`
          update command_log set processed_at = ${DateTime.toDateUtc(later({ days: 2 }))}
          where client_id = ${phone} and mutation_id = 3
        `;

          // #2 is due, so #1 goes with it, and the pull names the gapless range.
          yield* Compaction.forget(later({ days: 90 }));
          expect(yield* logged(phone)).toEqual([3]);
          expect((yield* pull(account, phone, 0)).forgotten?.through).toBe(2);
        }),
    );

    it.effect("every entry forget deletes was answered before the instant a pull names", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const world = yield* Fixture.school("bound");
        const phone = "bound-phone";
        const { account } = world.lena;
        const answered = [later({ days: 1, milliseconds: -1 }), later({ days: 1 })];

        yield* push(account, phone, [enroll(1, world, ["ma"]), enroll(2, world, ["de"])]);

        for (const [index, at] of answered.entries()) {
          yield* sql`
            update command_log set processed_at = ${DateTime.toDateUtc(at)}
            where client_id = ${phone} and mutation_id = ${index + 1}
          `;
        }

        // The last instant of a day and the first of the next, on the day the first one goes.
        const now = later({ days: 90, hours: 23 });
        yield* Compaction.forget(now);

        expect([yield* logged(phone), Compaction.forgottenBefore(now)]).toEqual([[2], answered[1]]);
      }),
    );

    it.effect(
      "a tombstone goes after 180 days, and a device below the floor gets the space again",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const space = "tomb-school";
          const reader = "tomb-account";

          yield* lessons(space, reader, [
            { put: ["a", "b", "c"] },
            { remove: ["a"] },
            { put: ["d"] },
          ]);

          const deleted = yield* sql<{ readonly id: string; readonly deletedOn: string | null }>`
            select id, deleted_on::text as "deletedOn" from sync_row where space_id = ${space}
            order by id
          `;

          expect(deleted).toEqual([
            { id: "a", deletedOn: "1970-01-01" },
            { id: "b", deletedOn: null },
            { id: "c", deletedOn: null },
            { id: "d", deletedOn: null },
          ]);

          yield* Compaction.purge(later({ days: 179 }));
          expect(yield* floorOf(space)).toBe(0);
          yield* Compaction.purge(later({ days: 180 }));
          expect(yield* floorOf(space)).toBe(2);

          // Offline since version 1, a device still holds `a`; at the floor, it saw `a` go.
          const devices = [
            {
              cursor: 1,
              rows: [
                ["a", 1],
                ["b", 1],
                ["c", 1],
              ],
            },
            {
              cursor: 2,
              rows: [
                ["b", 1],
                ["c", 1],
              ],
            },
            {
              cursor: 3,
              rows: [
                ["b", 1],
                ["c", 1],
                ["d", 3],
              ],
            },
          ] as const;

          for (const { cursor, rows } of devices) {
            const held = new Map([[space, new Map<string, number>(rows)]]);

            const resets = yield* pullAll(
              reader,
              `tomb-device-${cursor}`,
              held,
              new Map([[space, cursor]]),
              1000,
            );

            expect(resets, `from ${cursor}`).toEqual(cursor === 1 ? [space] : []);
            expect(held.get(space), `from ${cursor}`).toEqual(
              new Map([
                ["b", 1],
                ["c", 1],
                ["d", 3],
              ]),
            );
          }

          // The release before wrote this tombstone without a day, so it counts from the purge.
          yield* commit(space, { remove: ["b"] });
          yield* sql`update sync_row set deleted_on = null where space_id = ${space} and id = 'b'`;
          yield* Compaction.purge(later({ days: 181 }));

          const undated = sql<{ readonly deletedOn: string }>`
            select deleted_on::text as "deletedOn" from sync_row
            where space_id = ${space} and id = 'b'
          `;

          expect(yield* undated).toEqual([{ deletedOn: "1970-07-01" }]);
          yield* Compaction.purge(later({ days: 360 }));
          expect(yield* undated).toEqual([{ deletedOn: "1970-07-01" }]);
          yield* Compaction.purge(later({ days: 361 }));
          expect(yield* undated).toEqual([]);
          expect(yield* floorOf(space)).toBe(4);
        }),
    );

    it.effect("a sealed delete leaves its day too, and its tombstone goes the same way", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const world = yield* Fixture.school("sealed");
        const phone = "sealed-phone";
        const { account, notebook } = world.lena;
        const box = yield* Fixture.keyBox(notebook, account);

        const write = (base: Command.Base, ct: Uint8Array | null) => ({
          space: notebook,
          id: "homework-1",
          base,
          envelope: Fixture.envelope(account),
          ct,
        });

        const seal = (mutationId: number, written: Command.SealedWrite, boxes = [box]) =>
          Command.Seal.make({ mutationId, at: start, writes: [written], boxes, links: [] });

        const written = yield* push(account, phone, [
          seal(1, write(Command.Absent.make({}), new Uint8Array(32))),
          seal(2, write(Command.AfterMutation.make({ mutationId: 1 }), null), []),
        ]);

        expect(outcomes(written)).toBe("1 Applied, 2 Applied");

        const rows = () => sql<{
          readonly id: string;
          readonly version: number;
          readonly deletedOn: string | null;
          readonly envelope: boolean;
          readonly writer: string | null;
        }>`
          select id, version::float8 as version, deleted_on::text as "deletedOn",
            envelope is not null as envelope, written_by_client as writer
          from sync_row where space_id = ${notebook} and written_by_client is not distinct from ${phone}
            or space_id = ${notebook} and id = 'homework-1'
          order by id
        `;

        const boxId = Protocol.keyBoxId(box);

        // The tombstone keeps no envelope, and who wrote it and the box goes with the log entries.
        expect(yield* rows()).toEqual([
          { id: boxId, version: 1, deletedOn: null, envelope: false, writer: phone },
          { id: "homework-1", version: 2, deletedOn: "1970-01-01", envelope: false, writer: phone },
        ]);

        yield* Compaction.forget(later({ days: 90 }));

        expect(yield* rows()).toEqual([
          { id: "homework-1", version: 2, deletedOn: "1970-01-01", envelope: false, writer: null },
        ]);

        yield* Compaction.purge(later({ days: 180 }));
        expect(yield* rows()).toEqual([]);
        expect(yield* floorOf(notebook)).toBe(2);
      }),
    );

    it.effect(
      "a reset pages past the floor however many rows lie below it, and starts over once it rises",
      () =>
        Effect.gen(function* () {
          const reader = "far-account";
          const space = "far-school";
          const first = named("first", 600);
          const second = named("second", 600);

          // More live rows lie below the floor than a page holds.
          yield* lessons(space, reader, [
            { put: first },
            { put: second },
            { remove: first.slice(0, 10) },
            { put: named("fourth", 300) },
          ]);

          yield* Compaction.purge(later({ days: 181 }));
          expect(yield* floorOf(space)).toBe(3);
          const live = yield* liveRows(space);

          const before = new Map([
            ...first.map((id) => [id, 1] as const),
            ...second.map((id) => [id, 2] as const),
          ]);

          for (const limit of [1000, 10]) {
            for (const cursor of [undefined, 2]) {
              const held = new Map(cursor === undefined ? [] : [[space, new Map(before)]]);
              const cursors = new Map(cursor === undefined ? [] : [[space, cursor]]);
              const client = `far-device-${limit}-${cursor ?? "new"}`;
              const resets = yield* pullAll(reader, client, held, cursors, limit);

              expect(resets, client).toEqual([space]);
              expect(held.get(space), client).toEqual(live);
            }
          }

          // Rows the first page delivered go, and their tombstones too, before the second page. A
          // pull that read the old floor writes its record after the purge cleared the space's.
          const held = new Map<string, Map<string, number>>();

          const resets = yield* pullAll(reader, "far-paused", held, new Map(), 1000, (page) =>
            page === 0
              ? Effect.orDie(
                  Effect.all(
                    [
                      commit(space, { remove: first.slice(10, 15) }),
                      Compaction.purge(later({ days: 181 })),
                      Effect.flatMap(
                        SqlClient.SqlClient,
                        (sql) => sql`
                        insert into sync_reset (client_id, space_id, account_id, version, floor)
                        values ('far-paused', ${space}, ${reader}, 1, 3)
                      `,
                      ),
                    ],
                    { concurrency: 1 },
                  ),
                )
              : Effect.void,
          );

          expect(resets).toEqual([space, space]);
          expect(held.get(space)).toEqual(yield* liveRows(space));
        }),
    );

    it.effect("the purge waits for a write that holds the space, and keeps what it revived", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const writer = yield* SyncWriter.Service;
        const space = "race-school";
        yield* lessons(space, "race-account", [{ put: ["a", "b"] }, { remove: ["a", "b"] }]);
        const written = yield* Deferred.make<void>();
        const commit = yield* Deferred.make<void>();

        const writing = yield* Effect.forkChild(
          writer.write(
            space,
            [Fixture.Lesson],
            Effect.gen(function* () {
              const tx = yield* Tx.Service;
              yield* tx.put(Fixture.Lesson, space, "a", { room: "B", day: "tue" });
              yield* Deferred.succeed(written, undefined);
              yield* Deferred.await(commit);
            }),
          ),
        );

        yield* Deferred.await(written);
        const purging = yield* Effect.forkChild(Compaction.purge(later({ days: 181 })));

        yield* sql<{ readonly waiting: number }>`
          select count(*)::int as waiting from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'
            and wait_event <> 'object' -- NOTIFY's, which all test files share
        `.pipe(Effect.repeat({ until: ([row]) => (row?.waiting ?? 0) >= 1 }));

        yield* Deferred.succeed(commit, undefined);
        yield* Fiber.join(writing);
        yield* Fiber.join(purging);

        const rows = yield* sql<{ readonly id: string; readonly live: boolean }>`
          select id, data is not null as live from sync_row where space_id = ${space} order by id
        `;

        expect(rows).toEqual([{ id: "a", live: true }]);
        expect(yield* floorOf(space)).toBe(2);
      }),
    );
  });
});
