import { describe, expect, layer } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Arr from "effect/Array";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Protocol } from "../protocol/Protocol.ts";
import { Postgres18 } from "../testing/Postgres18.ts";
import { Tx } from "../transaction/Tx.ts";
import { Fixture } from "../testing/Fixture.ts";
import { Pull } from "./Pull.ts";
import { Spaces } from "./Spaces.ts";
import { SyncWriter } from "./SyncWriter.ts";

const { contract } = Fixture.definition;

const pull = (
  account: string,
  cursors: ReadonlyArray<typeof Protocol.Cursor.Type>,
  options: {
    readonly limit?: number;
    readonly settledMutationId?: number;
    readonly syncEpoch?: string;
    readonly protocol?: number;
  } = {},
) =>
  Effect.flatMap(Pull.Service, (service) =>
    service.pull(account, {
      clientId: `${account}-client`,
      syncEpoch: options.syncEpoch ?? null,
      contract: { ...contract, protocol: options.protocol ?? contract.protocol },
      cursors,
      settledMutationId: options.settledMutationId ?? 0,
      limit: options.limit ?? 1000,
    }),
  );

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

/** A commit: a space, the new rows it writes and how many of its earlier rows it deletes. */
const commit = Arbitrary.all({ space: int(0, 2), rows: int(1, 4), deletes: int(0, 2) });

let runs = 0;

describe.skipIf(Postgres18.socket === null)("Pull on PostgreSQL 18", () => {
  layer(Fixture.server)((it) => {
    it.effect.prop(
      "pages end at version boundaries and together give the device every live row",
      { commits: Arbitrary.array(commit, { minLength: 1, maxLength: 10 }), limit: int(1, 5) },
      ({ commits, limit }) =>
        Effect.gen(function* () {
          const spaces = yield* Spaces.Service;
          const writer = yield* SyncWriter.Service;
          const sql = yield* SqlClient.SqlClient;
          const run = `paging-${++runs}`;
          const account = `${run}-account`;
          const ids = [0, 1, 2].map((index) => `${run}-${index}`);

          for (const space of ids) {
            yield* spaces.create(space, Fixture.School);
            yield* spaces.addMember(space, account, "reader");
          }

          // A sealed space, which pages after the others.
          yield* sql`update space set key_epoch = 0 where id = ${Arr.getUnsafe(ids, 0)}`;

          for (const [index, { space, rows, deletes }] of commits.entries()) {
            const id = Arr.getUnsafe(ids, space);

            yield* writer.write(
              id,
              [Fixture.Lesson],
              Effect.gen(function* () {
                const tx = yield* Tx.Service;
                const existing = yield* tx.list(Fixture.Lesson, id);

                for (const { id: row } of existing.slice(0, deletes)) {
                  yield* tx.remove(Fixture.Lesson, id, row);
                }

                for (let row = 0; row < rows; row++) {
                  yield* tx.put(Fixture.Lesson, id, `${index}-${row}`, { room: "A", day: "mon" });
                }
              }),
            );
          }

          const stored = yield* sql<{
            readonly space: string;
            readonly id: string;
            readonly version: number;
            readonly live: boolean;
          }>`
            select space_id as space, id, version::float8 as version, data is not null as live
            from sync_row where space_id in ${sql.in(ids)}
          `;

          const device = new Map<string, Map<string, number>>();
          const cursors = new Map<string, number>();

          for (let page = 0, more = true; more; page++) {
            expect(page, "the pages end").toBeLessThan(100);

            const response = yield* pull(
              account,
              [...cursors].map(([space, version]) => ({ space, version })),
              { limit },
            );

            const ops = response.patches.flatMap((patch) => patch.ops);
            const versions = new Set(ops.map((op) => op.version));

            // A page holds more than `limit` rows only when one commit wrote them all.
            expect(ops.length <= limit || versions.size === 1, "the page fits").toBe(true);

            for (const patch of response.patches) {
              const before = cursors.get(patch.space) ?? 0;

              // Every version on the page arrives whole: the rows a reset delivers are the live
              // ones, an increment delivers tombstones too.
              for (const version of new Set(patch.ops.map((op) => op.version))) {
                const whole = stored.filter(
                  (row) =>
                    row.space === patch.space &&
                    row.version === version &&
                    (row.live || !patch.reset),
                );

                expect(
                  patch.ops
                    .filter((op) => op.version === version)
                    .map((op) => op.id)
                    .sort(),
                ).toEqual(whole.map((row) => row.id).sort());
              }

              expect(patch.to).toBeGreaterThanOrEqual(before);

              const rows = patch.reset
                ? new Map<string, number>()
                : (device.get(patch.space) ?? new Map());

              for (const op of patch.ops) {
                if (op.row._tag === "Deleted") rows.delete(op.id);
                else rows.set(op.id, op.version);
              }

              device.set(patch.space, rows);
              cursors.set(patch.space, patch.to);
            }

            expect(
              response.lastMutationId === null,
              "the last page carries the last mutation id",
            ).toBe(response.more);

            more = response.more;
          }

          for (const space of ids) {
            const live = stored.filter((row) => row.space === space && row.live);

            expect(new Map(device.get(space))).toEqual(
              new Map(live.map((row) => [row.id, row.version])),
            );
          }
        }),
      { arbitrary: { runs: 25 } },
    );

    it.effect("a new device's first page holds the school, before the notebook that fills it", () =>
      Effect.gen(function* () {
        const spaces = yield* Spaces.Service;
        const writer = yield* SyncWriter.Service;
        const sql = yield* SqlClient.SqlClient;
        const account = "order-account";
        // A notebook's random id sorts before the school's as often as not.
        const notebook = "order-a-notebook";
        const school = "order-b-school";

        yield* spaces.create(school, Fixture.School);
        yield* spaces.create(notebook, Fixture.Notebook);
        yield* spaces.addMember(school, account, "reader");
        yield* spaces.addMember(notebook, account, "owner");
        yield* sql`update space set key_epoch = 0 where id = ${notebook}`;

        const lesson = (space: string, id: string) =>
          writer.write(
            space,
            [Fixture.Lesson],
            Effect.flatMap(Tx.Service, (tx) =>
              tx.put(Fixture.Lesson, space, id, { room: "A", day: "mon" }),
            ),
          );

        for (const id of ["n1", "n2", "n3", "n4"]) yield* lesson(notebook, id);
        yield* lesson(school, "s1");

        const pages = yield* Effect.forEach(
          [Protocol.readableFirst, Protocol.readableFirst - 1],
          (protocol) => pull(account, [], { limit: 3, protocol }),
          { concurrency: 1 },
        );

        // An older client opens once the school's rows arrive, so they still come after its notebook.
        expect(
          pages.map((page) => page.patches.map((patch) => [patch.space, patch.ops.length])),
        ).toEqual([
          [
            [school, 1],
            [notebook, 2],
          ],
          [[notebook, 3]],
        ]);
        expect(pages[0]?.spaces.map((space) => space.id)).toEqual([notebook, school]);
      }),
    );

    it.effect(
      "a new space comes whole without its tombstones, and one the account left is removed",
      () =>
        Effect.gen(function* () {
          const { lena, courseSpace, school } = yield* Fixture.school("leave");
          const spaces = yield* Spaces.Service;
          const writer = yield* SyncWriter.Service;
          const ma = courseSpace("ma");
          yield* spaces.addMember(ma, lena.account, "reader");

          const lessons = [
            { id: "mon-1", row: { room: "A1", day: "mon" } },
            { id: "tue-1", row: { room: "B2", day: "tue" } },
          ];

          yield* writer.reconcile(ma, Fixture.Lesson, lessons);
          yield* writer.reconcile(ma, Fixture.Lesson, [], {
            covers: ({ row }) => row.day === "tue",
          });
          const first = yield* pull(lena.account, []);
          const course = first.patches.find((patch) => patch.space === ma);

          expect(course).toMatchObject({ reset: true, to: 2 });
          expect(course?.ops.map((op) => `${op.id} ${op.row._tag}`)).toEqual(["mon-1 Readable"]);

          const cursors = first.patches.map((patch) => ({ space: patch.space, version: patch.to }));
          expect((yield* pull(lena.account, cursors)).patches).toEqual([]);

          yield* spaces.removeMember(ma, lena.account);
          const after = yield* pull(lena.account, cursors);

          expect(after.removed).toEqual([ma]);
          expect(after.spaces.map((space) => space.id)).toEqual([lena.notebook, school]);
        }),
    );

    it.effect(
      "a cursor, settled id or restore epoch the server never handed out answers EpochChanged",
      () =>
        Effect.gen(function* () {
          const { lena, school } = yield* Fixture.school("rewind");
          const sql = yield* SqlClient.SqlClient;

          const answers = yield* Effect.forEach(
            [
              pull(lena.account, [{ space: school, version: 99 }]),
              // A client the server doesn't know settled nothing, or was forgotten.
              pull(lena.account, [], { settledMutationId: 3 }),
              Effect.andThen(
                sql`
                  insert into sync_client (id, account_id, last_mutation_id)
                  values (${`${lena.account}-client`}, ${lena.account}, 2)
                `,
                pull(lena.account, [], { settledMutationId: 3 }),
              ),
              pull(lena.account, [], { syncEpoch: "another" }),
              Effect.andThen(
                sql`delete from sync_client where id = ${`${lena.account}-client`}`,
                pull(lena.account, []),
              ),
            ],
            (effect) =>
              effect.pipe(
                Effect.as("ok"),
                Effect.catch((error) => Effect.succeed(error._tag)),
              ),
            { concurrency: 1 },
          );

          expect(answers).toEqual([
            "Sync.EpochChanged",
            "Sync.ClientUnknown",
            "Sync.EpochChanged",
            "Sync.EpochChanged",
            "ok",
          ]);
        }),
    );

    it.effect(
      "a commit to two spaces that lands during a pull shows in neither its cursors nor its rows",
      () =>
        Effect.gen(function* () {
          const spaces = yield* Spaces.Service;
          const writer = yield* SyncWriter.Service;
          const sql = yield* SqlClient.SqlClient;
          const account = "snapshot-account";
          const ids = ["snapshot-a", "snapshot-b"];

          const lesson = (space: string, row: string) =>
            writer.write(
              space,
              [Fixture.Lesson],
              Effect.flatMap(Tx.Service, (tx) =>
                tx.put(Fixture.Lesson, space, row, { room: "A", day: "mon" }),
              ),
            );

          for (const space of ids) {
            yield* spaces.create(space, Fixture.School);
            yield* spaces.addMember(space, account, "reader");
            yield* lesson(space, "before");
          }

          const written = yield* Deferred.make<void>();
          const commit = yield* Deferred.make<void>();

          // The push holds `sync_row` until the pull has read its spaces and waits for the rows.
          const pushing = yield* Effect.forkChild(
            sql.withTransaction(
              Effect.gen(function* () {
                yield* sql`lock table sync_row in access exclusive mode`;

                for (const space of ids) yield* lesson(space, "during");
                yield* Deferred.succeed(written, undefined);
                yield* Deferred.await(commit);
              }),
            ),
          );

          yield* Deferred.await(written);
          const pulling = yield* Effect.forkChild(pull(account, []));

          yield* sql<{ readonly waiting: boolean }>`
          select exists (
            select 1 from pg_locks l join pg_class c on c.oid = l.relation
            where c.relname = 'sync_row' and not l.granted
              and l.database = (select oid from pg_database where datname = current_database())
          ) as waiting
        `.pipe(Effect.repeat({ until: ([row]) => row?.waiting === true }));

          yield* Deferred.succeed(commit, undefined);
          yield* Fiber.join(pushing);
          const during = yield* Fiber.join(pulling);

          const cursors = during.patches.map((patch) => ({
            space: patch.space,
            version: patch.to,
          }));

          const after = yield* pull(account, cursors);

          const pages = [during, after].map((response) =>
            response.patches.map((patch) => ({
              space: patch.space,
              to: patch.to,
              ops: patch.ops.map((op) => `${op.id}@${op.version}`),
            })),
          );

          expect(pages).toEqual([
            [
              { space: "snapshot-a", to: 1, ops: ["before@1"] },
              { space: "snapshot-b", to: 1, ops: ["before@1"] },
            ],
            [
              { space: "snapshot-a", to: 2, ops: ["during@2"] },
              { space: "snapshot-b", to: 2, ops: ["during@2"] },
            ],
          ]);
        }),
    );
  });
});
