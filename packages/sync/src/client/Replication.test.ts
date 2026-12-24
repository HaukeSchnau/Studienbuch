import { describe, expect, it } from "@effect/vitest";
import { TestCrypto } from "@stu/e2ee/testing";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";
import type { Command } from "../protocol/Command.ts";
import { Protocol } from "../protocol/Protocol.ts";
import { DeviceDatabase } from "./DeviceDatabase.ts";
import { Devices } from "./fixture/Devices.ts";
import { Scripted } from "./fixture/Scripted.ts";
import { Notes } from "./fixture/Notes.ts";
import { NotesDevice } from "./fixture/NotesDevice.ts";
import { Outbox } from "./Outbox.ts";
import { Ports } from "./Ports.ts";
import { Rejoin } from "./Rejoin.ts";
import { Replication } from "./Replication.ts";
import { SyncClient } from "./SyncClient.ts";

const engine = SyncClient.layer(Notes.schema).pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      Devices.session,
      Devices.secrets,
      TestCrypto.layer("device"),
      Devices.disconnected,
    ),
  ),
);

type Services =
  | SyncClient.Service
  | Ports.DeviceSecrets
  | SqlClient.SqlClient
  | Reactivity.Reactivity
  | Scope.Scope;

const onEachDevice = <E>(body: (driver: Devices.Driver) => Effect.Effect<void, E, Services>) =>
  Effect.forEach(
    Devices.drivers,
    (driver) =>
      body(driver).pipe(
        Effect.provide(engine.pipe(Layer.provideMerge(Devices.database(driver)))),
        Effect.scoped,
      ),
    { concurrency: 1, discard: true },
  );

const enrolled = Effect.gen(function* () {
  const sync = yield* SyncClient.Service;

  expect(yield* sync.replicate(Scripted.scripted({ pull: [Scripted.school] }).remote)).toBe("idle");
});

const choosing = (course: string) =>
  SyncClient.call(Notes.choose, { notebook: "nb-lena", school: "igs", course });

const choose = (course: string) =>
  Effect.flatMap(SyncClient.Service, (sync) =>
    sync.mutate(Notes.choose, { notebook: "nb-lena", school: "igs", course }),
  );

const choices = Effect.flatMap(DeviceDatabase.make, (db) =>
  db.select().from(NotesDevice.Choice).orderBy(NotesDevice.Choice.id),
);

const rows = (table: "base_row" | "pending_row") =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly id: string }>`
      select id from ${sql(table)} where tbl = 'Choice' order by id
    `,
  );

const encodeReason = Schema.encodeEffect(Notes.NotOffered);

describe("SyncClient.replicate", () => {
  it.effect("after a pull the views show the server's rows plus a replay of the outbox", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* enrolled;
        const ma = yield* choose("ma");
        yield* choose("de");

        const server = Scripted.scripted({
          push: [
            () =>
              Effect.succeed({
                lastMutationId: 1,
                outcomes: [
                  Protocol.Applied.make({ mutationId: 1 }),
                  Protocol.Retry.make({ mutationId: 2 }),
                ],
              }),
          ],
          pull: [
            Scripted.page({
              spaces: Scripted.listed(1),
              patches: [
                {
                  space: "nb-lena",
                  reset: true,
                  to: 1,
                  ops: [Scripted.readable("Choice", "ma", 1, { course: "ma" })],
                },
              ],
              lastMutationId: 1,
            }),
          ],
        });

        expect(yield* sync.replicate(server.remote), driver).toBe("retry");
        expect((yield* sync.status.get).held, driver).toEqual(Option.some("retry"));
        expect(Scripted.ids(server.pushes[0]), driver).toEqual([1, 2]);
        expect(server.pulls[0]?.cursors, driver).toEqual([{ space: "igs", version: 1 }]);
        expect(yield* choices, driver).toEqual([
          { space: "nb-lena", id: "de", course: "de", comment: null },
          { space: "nb-lena", id: "ma", course: "ma", comment: null },
        ]);
        expect(yield* rows("base_row"), driver).toEqual([{ id: "ma" }]);
        expect(yield* rows("pending_row"), driver).toEqual([{ id: "de" }]);
        expect(
          (yield* Outbox.pending).map((command) => command.mutationId),
          driver,
        ).toEqual([2]);
        expect(yield* ma.confirmed, driver).toBeUndefined();
        expect(yield* SyncClient.spaces.run(), driver).toEqual([
          {
            id: "igs",
            kind: "school",
            role: "reader",
            version: 1,
            syncedAt: DateTime.makeUnsafe(0),
            arriving: false,
          },
          {
            id: "nb-lena",
            kind: "notebook",
            role: "owner",
            version: 1,
            syncedAt: DateTime.makeUnsafe(0),
            arriving: false,
          },
        ]);
      }),
    ),
  );

  it.effect("a refusal takes the command's effect away and keeps its reason", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        const reactivity = yield* Reactivity.Reactivity;
        yield* enrolled;
        const ma = yield* choose("ma");
        const reason = yield* encodeReason(Notes.NotOffered.make({ course: "ma" }));
        const invalidated: Array<string> = [];

        for (const key of ["Choice", SyncClient.keys.refusals]) {
          reactivity.registerUnsafe([key], () => invalidated.push(key));
        }

        const server = Scripted.scripted({
          push: [
            () =>
              Effect.succeed({
                lastMutationId: 1,
                outcomes: [Protocol.Rejected.make({ mutationId: 1, reason })],
              }),
          ],
          // The patch has no Choice row: only the old overlay touched the table.
          pull: [Scripted.page({ lastMutationId: 1, refusals: [{ mutationId: 1, reason }] })],
        });

        expect(yield* sync.replicate(server.remote), driver).toBe("idle");
        expect(yield* choices, driver).toEqual([]);
        expect(yield* Outbox.pending, driver).toEqual([]);
        expect(
          (yield* Outbox.rejected).map((each) => each.reason),
          driver,
        ).toEqual([reason]);
        expect(invalidated, driver).toEqual(["Choice", SyncClient.keys.refusals]);

        const refusal = yield* Effect.match(ma.confirmed, {
          onFailure: (error) => error.reason,
          onSuccess: () => undefined,
        });

        expect(refusal, driver).toEqual(reason);
      }),
    ),
  );

  it.effect("the commands of one `mutateAll` settle, or are refused, each on its own", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* enrolled;

        const queued = yield* sync.mutateAll(["ma", "de", "en"].map(choosing));
        const reason = yield* encodeReason(Notes.NotOffered.make({ course: "de" }));

        const server = Scripted.scripted({
          push: [
            () =>
              Effect.succeed({
                lastMutationId: 3,
                outcomes: [
                  Protocol.Applied.make({ mutationId: 1 }),
                  Protocol.Rejected.make({ mutationId: 2, reason }),
                  Protocol.Applied.make({ mutationId: 3 }),
                ],
              }),
          ],
          pull: [Scripted.page({ lastMutationId: 3, refusals: [{ mutationId: 2, reason }] })],
        });

        expect(yield* sync.replicate(server.remote), driver).toBe("idle");
        expect(server.pushes.map(Scripted.ids), driver).toEqual([[1, 2, 3]]);
        expect(yield* Outbox.pending, driver).toEqual([]);
        expect(
          (yield* Outbox.rejected).map((each) => [each.mutationId, each.reason]),
          driver,
        ).toEqual([[2, reason]]);

        const verdicts = yield* Effect.forEach(
          queued,
          ({ confirmed }) =>
            Effect.match(confirmed, {
              onFailure: (error) => error.reason,
              onSuccess: () => "applied",
            }),
          { concurrency: 1 },
        );

        expect(verdicts, driver).toEqual(["applied", reason, "applied"]);
      }),
    ),
  );

  it.effect("a replay keeps the order of a `mutateAll` with what was queued after it", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* enrolled;

        const commenting = (comment: string) =>
          SyncClient.call(Notes.comment, { notebook: "nb-lena", course: "ma", comment });

        // Each comment needs the choice before it, and the last one wins.
        yield* sync.mutateAll([choosing("ma"), commenting("eA"), commenting("gA")]);

        const server = Scripted.scripted({
          push: [
            Scripted.retryFirst,
            () => Effect.fail(Replication.Disconnected.make()),
            Scripted.applyAll,
          ],
          pull: [
            Scripted.page({
              spaces: Scripted.listed(1),
              patches: [
                {
                  space: "nb-lena",
                  reset: false,
                  to: 1,
                  ops: [Scripted.readable("Choice", "ku", 1, { course: "ku" })],
                },
              ],
            }),
            Scripted.page({ spaces: Scripted.listed(1), lastMutationId: 4 }),
          ],
        });

        const comments = Effect.map(choices, (rows) => rows.map((row) => [row.id, row.comment]));

        expect(yield* sync.replicate(server.remote), driver).toBe("retry");
        expect(yield* comments, driver).toEqual([
          ["ku", null],
          ["ma", "gA"],
        ]);

        yield* sync.mutateAll([commenting("LK")]);
        yield* Effect.exit(sync.replicate(server.remote));

        expect(yield* comments, driver).toEqual([
          ["ku", null],
          ["ma", "LK"],
        ]);
        expect(yield* sync.replicate(server.remote), driver).toBe("idle");
        expect(server.pushes.map(Scripted.ids), driver).toEqual([
          [1, 2, 3],
          [1, 2, 3, 4],
          [1, 2, 3, 4],
        ]);
      }),
    ),
  );

  it.effect("a pull page refreshes each table's screens once, however many rows it holds", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        const reactivity = yield* Reactivity.Reactivity;
        yield* enrolled;
        // It waits, so the page's replay writes Choice rows too.
        yield* choose("ma");
        const refreshes: Record<string, number> = {};

        for (const key of ["Course", "Choice", SyncClient.keys.spaces]) {
          reactivity.registerUnsafe([key], () => (refreshes[key] = (refreshes[key] ?? 0) + 1));
        }

        const courses = Array.from({ length: 50 }, (_, index) =>
          Scripted.readable("Course", `k${index}`, 2, { name: `Kurs ${index}` }),
        );

        const server = Scripted.scripted({
          push: [Scripted.retryFirst],
          pull: [
            Scripted.page({
              spaces: Scripted.listed(1, 2),
              patches: [
                { space: "igs", reset: false, to: 2, ops: courses },
                {
                  space: "nb-lena",
                  reset: false,
                  to: 1,
                  ops: ["de", "en", "fr"].map((course) =>
                    Scripted.readable("Choice", course, 1, { course }),
                  ),
                },
              ],
            }),
          ],
        });

        expect(yield* sync.replicate(server.remote), driver).toBe("retry");
        expect(refreshes, driver).toEqual({ Course: 1, Choice: 1, [SyncClient.keys.spaces]: 1 });
      }),
    ),
  );

  it.effect("after a lost push the device sends again from its first unsettled command", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* enrolled;

        for (const course of ["ma", "de", "en"]) yield* choose(course);

        const server = Scripted.scripted({
          push: [
            () => Effect.fail(Replication.Disconnected.make()),
            // The server applied 1 and 2 before the connection dropped: it reports them again.
            Scripted.applyAll,
          ],
          pull: [Scripted.page({ lastMutationId: 3 })],
        });

        const lost = yield* Effect.exit(sync.replicate(server.remote));

        expect(Exit.isFailure(lost), driver).toBe(true);
        expect(yield* sync.replicate(server.remote), driver).toBe("idle");
        expect(server.pushes.map(Scripted.ids), driver).toEqual([
          [1, 2, 3],
          [1, 2, 3],
        ]);
        expect(yield* Outbox.pending, driver).toEqual([]);
      }),
    ),
  );

  it.effect("a command whose replay fails loses its effect and keeps its place", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* enrolled;
        yield* choose("ma");
        yield* choose("de");

        const server = Scripted.scripted({
          push: [Scripted.retryFirst],
          // The Scripted.school stopped offering Mathe, so `choice.set` for it now refuses on the device.
          pull: [
            Scripted.page({
              patches: [
                { space: "igs", reset: false, to: 2, ops: [Scripted.deleted("Course", "ma", 2)] },
              ],
            }),
          ],
        });

        expect(yield* sync.replicate(server.remote), driver).toBe("retry");
        expect(yield* choices, driver).toEqual([
          { space: "nb-lena", id: "de", course: "de", comment: null },
        ]);
        expect(
          (yield* Outbox.pending).map((command) => command.mutationId),
          driver,
        ).toEqual([1, 2]);
      }),
    ),
  );

  it.effect("the server's restore brings settled commands back, or a new client id", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* enrolled;
        yield* choose("ma");
        yield* choose("de");
        yield* sync.replicate(
          Scripted.scripted({
            push: [Scripted.applyAll],
            pull: [Scripted.page({ lastMutationId: 2 })],
          }).remote,
        );
        yield* choose("en");

        // The restored database knows only command 1, so 2 comes back ahead of 3.
        const restored = Scripted.scripted({
          push: [
            () =>
              Effect.fail(Protocol.EpochChanged.make({ syncEpoch: "epoch-2", lastMutationId: 1 })),
            Scripted.applyAll,
          ],
          // Every space comes back whole after a restore.
          pull: [
            Scripted.page({
              syncEpoch: "epoch-2",
              lastMutationId: 3,
              patches: [Scripted.schoolPatch],
            }),
          ],
        });

        expect(yield* sync.replicate(restored.remote), driver).toBe("idle");
        expect(restored.pushes.map(Scripted.ids), driver).toEqual([[3], [2, 3]]);
        expect(restored.pushes[1]?.syncEpoch, driver).toBe("epoch-2");
        expect(restored.pulls[0]?.cursors, driver).toEqual([]);

        // Eight days later the device holds no settled command older than a week.
        yield* TestClock.adjust("8 days");
        yield* choose("fr");
        yield* sync.replicate(
          Scripted.scripted({
            push: [Scripted.applyAll],
            pull: [Scripted.page({ lastMutationId: 4 })],
          }).remote,
        );
        const { clientId } = yield* Outbox.meta;
        const late = yield* choose("ku");

        const forgotten = Scripted.scripted({
          push: [
            () =>
              Effect.fail(Protocol.EpochChanged.make({ syncEpoch: "epoch-3", lastMutationId: 2 })),
            Scripted.applyAll,
          ],
          pull: [Scripted.page({ syncEpoch: "epoch-3", lastMutationId: 2 })],
        });

        // Command 3 is gone, so 4 and 5 start over as 1 and 2 under a new client id.
        expect(yield* sync.replicate(forgotten.remote), driver).toBe("idle");
        expect(forgotten.pushes.map(Scripted.ids), driver).toEqual([[5], [1, 2]]);
        expect(forgotten.pushes[1]?.clientId, driver).not.toBe(clientId);
        expect(yield* late.confirmed, driver).toBeUndefined();
      }),
    ),
  );

  it.effect("a client the server forgot starts over under a new id", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* enrolled;
        yield* choose("ma");
        const { clientId } = yield* Outbox.meta;

        const server = Scripted.scripted({
          push: [() => Effect.fail(Protocol.ClientUnknown.make()), Scripted.applyAll],
          pull: [
            () => Effect.fail(Protocol.ClientUnknown.make()),
            Scripted.page({ lastMutationId: 1 }),
          ],
        });

        expect(yield* sync.replicate(server.remote), driver).toBe("idle");
        expect(server.pushes[1]?.clientId, driver).not.toBe(clientId);
        expect(server.pushes.map(Scripted.ids), driver).toEqual([[1], [1]]);
      }),
    ),
  );

  it.effect("an update the server requires keeps the outbox", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* enrolled;
        yield* choose("ma");
        const minimum = { protocol: 2, schema: 1 };

        const server = Scripted.scripted({
          push: [() => Effect.fail(Protocol.UpdateRequired.make({ minimum }))],
        });

        expect(yield* sync.replicate(server.remote), driver).toBe("update-required");
        expect((yield* sync.status.get).updateRequired, driver).toEqual(
          Option.some({ minimum: Option.some(minimum) }),
        );
        expect(yield* Outbox.pending, driver).toHaveLength(1);
        expect(yield* choices, driver).toHaveLength(1);
      }),
    ),
  );

  it.effect("only a pull's `Sync.DeviceRevoked` wipes the device", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        const secrets = yield* Ports.DeviceSecrets;
        yield* secrets.set("root-key", new Uint8Array(32));
        yield* enrolled;
        yield* choose("ma");

        const revokedPush = () => Effect.fail(Protocol.DeviceRevoked.make());

        const once = Scripted.scripted({ push: [revokedPush], pull: [Scripted.page()] });

        expect(yield* sync.replicate(once.remote), driver).toBe("retry");
        expect(yield* choices, driver).toHaveLength(1);

        // The device had rejoined the server's chain, and its hold goes with the rest.
        yield* Effect.flatMap(
          SqlClient.SqlClient,
          (sql) => sql`insert into sync_rejoin (id, kept) values (1, '[]')`,
        );

        const confirmed = Scripted.scripted({
          push: [revokedPush],
          pull: [() => Effect.fail(Protocol.DeviceRevoked.make())],
        });

        expect(yield* sync.replicate(confirmed.remote), driver).toBe("revoked");
        expect(yield* choices, driver).toEqual([]);
        expect(yield* Outbox.pending, driver).toEqual([]);
        expect(yield* secrets.get("root-key"), driver).toEqual(Option.none());
        expect(yield* Rejoin.hold, driver).toEqual(Option.none());
        expect((yield* sync.status.get).revoked, driver).toBe(true);
      }),
    ),
  );
});

const cursorOf = (space: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly version: number | null }>`
      select version from sync_space where id = ${space}
    `,
  ).pipe(Effect.map((rows) => rows[0]?.version ?? null));

const courses = Effect.flatMap(DeviceDatabase.make, (db) =>
  db.select().from(NotesDevice.Course).orderBy(NotesDevice.Course.id),
);

describe("SyncClient.replicate pages and spaces", () => {
  it.effect(
    "pages apply in order, and a space counts as synced at its Scripted.listed version",
    () =>
      onEachDevice((driver) =>
        Effect.gen(function* () {
          const sync = yield* SyncClient.Service;

          const server = Scripted.scripted({
            pull: [
              Scripted.page({
                spaces: Scripted.listed(0, 2),
                patches: [
                  {
                    space: "igs",
                    reset: true,
                    to: 1,
                    ops: [Scripted.readable("Course", "ma", 1, { name: "Mathe" })],
                  },
                ],
                more: true,
              }),
              Scripted.page({
                spaces: Scripted.listed(0, 2),
                patches: [
                  {
                    space: "igs",
                    reset: false,
                    to: 2,
                    ops: [Scripted.readable("Course", "de", 2, { name: "Deutsch" })],
                  },
                  { space: "nb-lena", reset: true, to: 0, ops: [] },
                ],
                lastMutationId: 0,
              }),
            ],
          });

          expect(yield* sync.replicate(server.remote), driver).toBe("idle");
          expect(
            server.pulls.map((request) => request.cursors),
            driver,
          ).toEqual([[], [{ space: "igs", version: 1 }]]);
          expect(
            (yield* courses).map((course) => course.id),
            driver,
          ).toEqual(["de", "ma"]);
          expect(
            (yield* SyncClient.spaces.run()).map((space) =>
              Option.isSome(Option.fromNullishOr(space.syncedAt)),
            ),
            driver,
          ).toEqual([true, true]);
        }),
      ),
  );

  it.effect("a space the server stops listing, or removes, leaves with its rows", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* enrolled;

        const server = Scripted.scripted({
          pull: [
            Scripted.page({ spaces: Scripted.listed().slice(0, 1) }),
            Scripted.page({ spaces: [], removed: ["nb-lena"] }),
          ],
        });

        yield* sync.replicate(server.remote);
        expect(yield* courses, driver).toEqual([]);
        expect(
          (yield* SyncClient.spaces.run()).map((space) => space.id),
          driver,
        ).toEqual(["nb-lena"]);

        yield* sync.replicate(server.remote);
        expect(yield* SyncClient.spaces.run(), driver).toEqual([]);
      }),
    ),
  );

  it.effect(
    "a Scripted.page is applied whole or not at all, and a dropped connection keeps the pages before",
    () =>
      onEachDevice((driver) =>
        Effect.gen(function* () {
          const sync = yield* SyncClient.Service;

          const unlisted = Scripted.page({
            patches: [
              {
                space: "igs",
                reset: true,
                to: 1,
                ops: [Scripted.readable("Course", "ma", 1, { name: "Mathe" })],
              },
              { space: "elsewhere", reset: true, to: 1, ops: [] },
            ],
          });

          const broken = yield* Effect.exit(
            sync.replicate(Scripted.scripted({ pull: [unlisted] }).remote),
          );

          expect(Exit.hasDies(broken), driver).toBe(true);
          expect(yield* courses, driver).toEqual([]);

          const dropped = Scripted.scripted({
            pull: [
              // The Scripted.school is at version 2, and this Scripted.page brings it to 1.
              Scripted.page({
                spaces: Scripted.listed(0, 2),
                patches: [Scripted.schoolPatch],
                more: true,
              }),
              () => Effect.fail(Replication.Disconnected.make()),
              Scripted.page(),
            ],
          });

          expect(Exit.isFailure(yield* Effect.exit(sync.replicate(dropped.remote))), driver).toBe(
            true,
          );
          expect(yield* cursorOf("igs"), driver).toBe(1);
          expect(yield* courses, driver).toHaveLength(5);

          const school = Effect.map(SyncClient.spaces.run(), (spaces) => {
            const igs = spaces.find((space) => space.id === "igs");

            return { syncedAt: igs?.syncedAt, arriving: igs?.arriving };
          });

          expect(yield* school, driver).toEqual({ syncedAt: null, arriving: true });

          // A snapshot of the school that starts over with Mathe alone, cut off after its page.
          const startedOver = (fields: Partial<Protocol.PullResponse> = {}) => [
            Scripted.page({
              spaces: Scripted.listed(0, 2),
              patches: [
                {
                  space: "igs",
                  reset: true,
                  to: 1,
                  ops: [Scripted.readable("Course", "ma", 1, { name: "Mathe" })],
                },
              ],
              more: true,
              ...fields,
            }),
            () => Effect.fail(Replication.Disconnected.make()),
          ];

          // The server starts the first snapshot over, as after a compaction: the device still
          // never held the school whole. The page moves no cursor, so the round ends with it.
          yield* Effect.exit(sync.replicate(Scripted.scripted({ pull: startedOver() }).remote));
          expect(yield* school, driver).toEqual({ syncedAt: null, arriving: true });

          yield* sync.replicate(dropped.remote);
          expect(dropped.pulls[2]?.cursors, driver).toEqual([{ space: "igs", version: 1 }]);
          expect((yield* school).arriving, driver).toBe(false);

          // A restore of the server sends the school again, all of it before the drop. The device
          // held the school whole before, so nothing it shows is still to come.
          const restored = Scripted.scripted({
            pull: [
              () =>
                Effect.fail(
                  Protocol.EpochChanged.make({ syncEpoch: "epoch-2", lastMutationId: 0 }),
                ),
              ...startedOver({ syncEpoch: "epoch-2" }),
            ],
          });

          expect(Exit.isFailure(yield* Effect.exit(sync.replicate(restored.remote))), driver).toBe(
            true,
          );
          expect(yield* school, driver).toEqual({ syncedAt: null, arriving: false });
        }),
      ),
  );

  it.effect("a Scripted.page that moves no cursor ends the round instead of asking again", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* enrolled;

        const server = Scripted.scripted({ pull: [Scripted.page({ more: true })] });

        expect(yield* sync.replicate(server.remote), driver).toBe("retry");
        expect(server.pulls, driver).toHaveLength(1);
      }),
    ),
  );
});

const comment = (course: string, text: string) =>
  Effect.flatMap(SyncClient.Service, (sync) =>
    sync.mutate(Notes.comment, { notebook: "nb-lena", course, comment: text }),
  );

const courseOf = (command: Command.Any) =>
  command._tag === "Mutate" && Predicate.hasProperty(command.args, "course")
    ? command.args.course
    : undefined;

/** A choice of a course the school doesn't offer, as a forged push carries it. */
const forged = { notebook: "nb-lena", school: "igs", course: "gone" };

/** The device's waiting commands as a push sends them. */
const sent = Effect.map(Outbox.pending, (pending) => pending.map(Outbox.asMutate));

/** Applies every command as a server that counts 9 commands under the client id. */
const ahead: Scripted.PushAnswer = (request) =>
  Effect.succeed({
    lastMutationId: 9,
    outcomes: request.commands.map((command) =>
      Protocol.Applied.make({ mutationId: command.mutationId }),
    ),
  });

describe("SyncClient.replicate client ids", () => {
  it.effect(
    "a command among ids the server forgot goes again if it is newer, else its rows decide",
    () =>
      onEachDevice((driver) =>
        Effect.gen(function* () {
          const sync = yield* SyncClient.Service;
          yield* enrolled;

          // Every forgotten id was answered before `before`. A command made a margin after it,
          // here 1 s on, can't be what the server ran under its id.
          const madeAfter = (yield* Clock.currentTimeMillis) + 1_000;
          const before = DateTime.makeUnsafe(madeAfter - Outbox.forgottenMargin);
          const held = yield* choose("ma");
          const replaced = yield* comment("ma", "Klausur");
          yield* comment("ma", "Klausur am Montag");
          yield* TestClock.adjust(999);
          const unheld = yield* choose("de");
          yield* TestClock.adjust(1);
          const newer = yield* choose("en");
          const unforgotten = yield* choose("fr");
          const { clientId } = yield* Outbox.meta;

          const server = Scripted.scripted({
            push: [
              () =>
                Effect.succeed({
                  lastMutationId: 6,
                  outcomes: [Protocol.Forgotten.make({ mutationId: 1 })],
                }),
              Scripted.applyAll,
            ],
            pull: [
              Scripted.page({
                spaces: Scripted.listed(2),
                patches: [
                  {
                    space: "nb-lena",
                    reset: true,
                    to: 2,
                    ops: [
                      Scripted.readable("Choice", "ma", 2, {
                        course: "ma",
                        comment: "Klausur am Montag",
                      }),
                    ],
                  },
                ],
                lastMutationId: 6,
                forgotten: { through: 5, before },
              }),
              Scripted.page({ spaces: Scripted.listed(2), lastMutationId: 2 }),
            ],
          });

          expect(yield* sync.replicate(server.remote), driver).toBe("idle");

          // The rows hold the choice of ma and its second comment, which replaced the first, but
          // not the choice of de. en is newer than every forgotten answer, so another copy of the
          // device used these ids, and the record under fr's id is that copy's: both go again
          // under a new id, in their order.
          expect(server.pushes[1]?.clientId, driver).not.toBe(clientId);
          expect(server.pushes[1]?.commands.map(courseOf), driver).toEqual(["en", "fr"]);

          expect(
            (yield* SyncClient.refusals.run()).map((each) => [each.mutationId, each.reason._tag]),
            driver,
          ).toEqual([[4, "SyncClient.OutcomeUnknown"]]);

          expect([yield* held.confirmed, yield* replaced.confirmed], driver).toEqual([
            undefined,
            undefined,
          ]);

          expect((yield* Effect.flip(unheld.confirmed)).reason._tag, driver).toBe(
            "SyncClient.OutcomeUnknown",
          );

          expect([yield* newer.confirmed, yield* unforgotten.confirmed], driver).toEqual([
            undefined,
            undefined,
          ]);

          expect(yield* Outbox.pending, driver).toEqual([]);
        }),
      ),
  );

  it.effect("a command past the forgotten ids goes again for the server to check", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* enrolled;

        // A restored phone: the old copy sent the waiting choice of ma, which the server forgot,
        // and then its own #2. The phone's #2 is another command under that id.
        const before = DateTime.makeUnsafe((yield* Clock.currentTimeMillis) + 1);
        yield* choose("ma");
        const mine = yield* choose("de");
        const { clientId } = yield* Outbox.meta;

        const server = Scripted.scripted({
          push: [
            () =>
              Effect.succeed({
                lastMutationId: 2,
                outcomes: [Protocol.Forgotten.make({ mutationId: 1 })],
              }),
            () => Effect.fail(Protocol.ClientUnknown.make()),
            () => Effect.fail(Protocol.ClientUnknown.make()),
            Scripted.applyAll,
          ],
          pull: [
            Scripted.page({
              spaces: Scripted.listed(2),
              patches: [
                {
                  space: "nb-lena",
                  reset: true,
                  to: 2,
                  ops: [Scripted.readable("Choice", "ma", 2, { course: "ma" })],
                },
              ],
              lastMutationId: 2,
              forgotten: { through: 1, before },
            }),
            Scripted.page({ spaces: Scripted.listed(2), lastMutationId: 2 }),
            Scripted.page({ spaces: Scripted.listed(2), lastMutationId: 2 }),
            Scripted.page({ spaces: Scripted.listed(2), lastMutationId: 1 }),
          ],
        });

        // The pull after the first `ClientUnknown` tells how far the server counts, and the next
        // pass compares #2 again up to there.
        expect(yield* sync.replicate(server.remote), driver).toBe("idle");
        expect(server.pushes.map(Scripted.ids), driver).toEqual([[1, 2], [2], [2], [1]]);
        expect(server.pushes[3]?.clientId, driver).not.toBe(clientId);
        expect(server.pushes[3]?.commands.map(courseOf), driver).toEqual(["de"]);
        expect(yield* mine.confirmed, driver).toBeUndefined();
      }),
    ),
  );

  it.effect("a forgotten edit counts as applied when the device's later edit replaced it", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* enrolled;

        // The device lost the answers to six commands, and the server forgot the first four. It
        // ran the next comment on ma, which replaced the first one, and refused the last one. The
        // rows lack the comment on de, which nothing replaced.
        const before = DateTime.makeUnsafe((yield* Clock.currentTimeMillis) + 1);
        const held = [yield* choose("ma"), yield* choose("de"), yield* comment("ma", "Klausur")];
        const lost = yield* comment("de", "Vokabeln");
        yield* comment("ma", "Klausur am Montag");
        yield* comment("ma", "Klausur verschoben");
        const reason = yield* encodeReason(Notes.NotOffered.make({ course: "ma" }));

        const server = Scripted.scripted({
          push: [
            () =>
              Effect.succeed({
                lastMutationId: 6,
                outcomes: [Protocol.Forgotten.make({ mutationId: 1 })],
              }),
            () =>
              Effect.succeed({
                lastMutationId: 6,
                outcomes: [
                  Protocol.Applied.make({ mutationId: 5 }),
                  Protocol.Rejected.make({ mutationId: 6, reason }),
                ],
              }),
          ],
          pull: [
            Scripted.page({
              spaces: Scripted.listed(2),
              patches: [
                {
                  space: "nb-lena",
                  reset: true,
                  to: 2,
                  ops: [
                    Scripted.readable("Choice", "de", 2, { course: "de" }),
                    Scripted.readable("Choice", "ma", 2, {
                      course: "ma",
                      comment: "Klausur am Montag",
                    }),
                  ],
                },
              ],
              lastMutationId: 6,
              refusals: [{ mutationId: 6, reason }],
              forgotten: { through: 4, before },
            }),
            Scripted.page({
              spaces: Scripted.listed(2),
              lastMutationId: 6,
              refusals: [{ mutationId: 6, reason }],
            }),
          ],
        });

        expect(yield* sync.replicate(server.remote), driver).toBe("idle");

        expect(
          (yield* SyncClient.refusals.run()).map((each) => [each.mutationId, each.reason._tag]),
          driver,
        ).toEqual([
          [4, "SyncClient.OutcomeUnknown"],
          [6, "Notes.NotOffered"],
        ]);

        // The later comments go again for the server to check its records.
        expect(server.pushes.map(Scripted.ids), driver).toEqual([
          [1, 2, 3, 4, 5, 6],
          [5, 6],
        ]);

        expect(
          yield* Effect.forEach(held, (each) => each.confirmed, { concurrency: 1 }),
          driver,
        ).toEqual([undefined, undefined, undefined]);

        expect((yield* Effect.flip(lost.confirmed)).reason._tag, driver).toBe(
          "SyncClient.OutcomeUnknown",
        );
      }),
    ),
  );

  it.effect("a forgotten command decides by its rows even when the server counts more", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* enrolled;

        // A phone restored from a backup in which the choice waited. The old copy sent it and one
        // more command, and another device changed the choice since.
        const old = yield* choose("ma");
        const before = DateTime.makeUnsafe((yield* Clock.currentTimeMillis) + 1);

        const server = Scripted.scripted({
          push: [
            () =>
              Effect.succeed({
                lastMutationId: 2,
                outcomes: [Protocol.Forgotten.make({ mutationId: 1 })],
              }),
          ],
          pull: [
            Scripted.page({
              spaces: Scripted.listed(2),
              patches: [
                {
                  space: "nb-lena",
                  reset: true,
                  to: 2,
                  ops: [Scripted.readable("Choice", "de", 2, { course: "de" })],
                },
              ],
              lastMutationId: 2,
              forgotten: { through: 2, before },
            }),
            Scripted.page({ spaces: Scripted.listed(2), lastMutationId: 0 }),
          ],
        });

        expect(yield* sync.replicate(server.remote), driver).toBe("idle");
        expect(server.pushes.length, driver).toBe(1);
        expect((yield* Effect.flip(old.confirmed)).reason._tag, driver).toBe(
          "SyncClient.OutcomeUnknown",
        );
      }),
    ),
  );

  it.effect("a pull's `EpochChanged` or `ClientUnknown` recovers before the next push", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* enrolled;
        yield* choose("ma");
        const { clientId } = yield* Outbox.meta;

        const server = Scripted.scripted({
          push: [Scripted.retryFirst, Scripted.applyAll, Scripted.applyAll],
          pull: [
            () =>
              Effect.fail(Protocol.EpochChanged.make({ syncEpoch: "epoch-2", lastMutationId: 0 })),
            () => Effect.fail(Protocol.ClientUnknown.make()),
            Scripted.page({
              syncEpoch: "epoch-2",
              patches: [Scripted.schoolPatch],
              lastMutationId: 1,
            }),
          ],
        });

        expect(yield* sync.replicate(server.remote), driver).toBe("idle");
        expect(server.pushes[1]?.syncEpoch, driver).toBe("epoch-2");
        expect(server.pushes[2]?.clientId, driver).not.toBe(clientId);
        expect(server.pushes.map(Scripted.ids), driver).toEqual([[1], [1], [1]]);
        expect(yield* Outbox.pending, driver).toEqual([]);
      }),
    ),
  );

  it.effect("a restore with a refusal in the history moves the rest to a new client id first", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* enrolled;

        for (const course of ["ma", "de", "en"]) yield* choose(course);

        const reason = yield* encodeReason(Notes.NotOffered.make({ course: "de" }));

        yield* sync.replicate(
          Scripted.scripted({
            push: [Scripted.applyAll],
            pull: [Scripted.page({ lastMutationId: 3, refusals: [{ mutationId: 2, reason }] })],
          }).remote,
        );

        const { clientId } = yield* Outbox.meta;

        // The restored database lost all three. 1 and 3 come back, but 2 was refused, so 3
        // can't follow 1 under this client id: 1, 3 and 4 go out as 1, 2 and 3 of a new one.
        const server = Scripted.scripted({
          push: [
            () =>
              Effect.fail(Protocol.EpochChanged.make({ syncEpoch: "epoch-2", lastMutationId: 0 })),
            Scripted.applyAll,
          ],
          pull: [
            Scripted.page({
              syncEpoch: "epoch-2",
              patches: [Scripted.schoolPatch],
              lastMutationId: 3,
            }),
          ],
        });

        yield* choose("fr");
        expect(yield* sync.replicate(server.remote), driver).toBe("idle");
        expect(server.pushes[1]?.clientId, driver).not.toBe(clientId);
        expect(server.pushes.map(Scripted.ids), driver).toEqual([[4], [1, 2, 3]]);
      }),
    ),
  );

  it.effect("a restore after a new client id brings back what settled under the old one", () => {
    // How many of the old client id's two commands the restored backup holds, and what the device
    // then sends again, once each, under which client id: each under the one it settled under.
    const cases = [
      {
        held: 0,
        resent: [
          ["old", ["ma", "de"]],
          ["renamed", ["en"]],
        ],
      },
      {
        held: 1,
        resent: [
          ["old", ["de"]],
          ["renamed", ["en"]],
        ],
      },
      { held: 2, resent: [["renamed", ["en"]]] },
    ];

    return Effect.forEach(
      cases,
      ({ held, resent }) =>
        onEachDevice((driver) =>
          Effect.gen(function* () {
            const sync = yield* SyncClient.Service;
            yield* enrolled;
            yield* choose("ma");
            yield* choose("de");
            const old = (yield* Outbox.meta).clientId;
            const server = Scripted.logged();
            expect(yield* sync.replicate(server.remote), driver).toBe("idle");

            // A copy of the device's database sent another #3, so the choice of en moves to a new
            // client id and applies there.
            yield* choose("en");
            const [third] = yield* sent;

            if (third === undefined) return yield* Effect.die("No command");

            server.hold(old, {
              command: { ...third, args: forged },
              outcome: Protocol.Applied.make({ mutationId: 3 }),
            });

            expect(yield* sync.replicate(server.remote), driver).toBe("idle");
            const renamed = (yield* Outbox.meta).clientId;
            expect(renamed, driver).not.toBe(old);

            // The server comes back from a backup that holds the first `held` commands of the old
            // client id and nothing of the new one. It answers every push, one of none too, with
            // the client's count.
            const counts = new Map<string, number>([[old, held]]);

            const answer: Scripted.PushAnswer = (request) => {
              const last = Math.max(
                counts.get(request.clientId) ?? 0,
                ...(Scripted.ids(request) ?? []),
              );

              counts.set(request.clientId, last);

              return Effect.succeed({
                lastMutationId: last,
                outcomes: request.commands.map((command) =>
                  Protocol.Applied.make({ mutationId: command.mutationId }),
                ),
              });
            };

            const page: Scripted.PullAnswer = (request) =>
              Scripted.page({
                syncEpoch: "epoch-2",
                patches: [Scripted.schoolPatch],
                lastMutationId: counts.get(request.clientId) ?? 0,
              })(request);

            const restored = Scripted.scripted({
              push: [answer, answer, answer],
              pull: [
                () =>
                  Effect.fail(
                    Protocol.EpochChanged.make({ syncEpoch: "epoch-2", lastMutationId: 0 }),
                  ),
                page,
                page,
              ],
            });

            expect(yield* sync.replicate(restored.remote), driver).toBe("idle");

            const label = (clientId: string) =>
              clientId === old ? "old" : clientId === renamed ? "renamed" : "new";

            expect(
              restored.pushes.flatMap((push) =>
                push.commands.length === 0
                  ? []
                  : [[label(push.clientId), push.commands.map(courseOf)]],
              ),
              `${driver} ${held}`,
            ).toEqual(resent);

            expect(yield* Outbox.pending, driver).toEqual([]);
          }),
        ),
      { concurrency: 1, discard: true },
    );
  });

  it.effect("a server waiting for a command the device settled moves the rest to a new id", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* enrolled;
        yield* choose("ma");

        yield* sync.replicate(
          Scripted.scripted({
            push: [Scripted.applyAll],
            pull: [Scripted.page({ lastMutationId: 1 })],
          }).remote,
        );

        const waiting = yield* choose("de");
        const { clientId } = yield* Outbox.meta;

        // The server lost the choice of ma without a new restore epoch, so it waits for #1.
        const server = Scripted.scripted({
          push: [() => Effect.fail(Protocol.OutOfOrder.make({ expected: 1 })), Scripted.applyAll],
          pull: [Scripted.page({ lastMutationId: 0 }), Scripted.page({ lastMutationId: 1 })],
        });

        expect(yield* sync.replicate(server.remote), driver).toBe("idle");
        expect(server.pushes[1]?.clientId, driver).not.toBe(clientId);
        expect(server.pushes.map(Scripted.ids), driver).toEqual([[2], [1]]);
        expect(yield* waiting.confirmed, driver).toBeUndefined();
      }),
    ),
  );

  it.effect("a command the server asks for again settles only once a push answers it again", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* enrolled;

        for (const course of ["ma", "de", "en"]) yield* choose(course);

        // The server answers #1 and #2, then loses #2 without a new restore epoch and asks for it
        // again. Its next answer stops at #2, and meanwhile a copy sent another #2, which the
        // pull counts.
        const server = Scripted.scripted({
          push: [
            () =>
              Effect.succeed({
                lastMutationId: 2,
                outcomes: [
                  Protocol.Applied.make({ mutationId: 1 }),
                  Protocol.Applied.make({ mutationId: 2 }),
                ],
              }),
            () => Effect.fail(Protocol.OutOfOrder.make({ expected: 2 })),
            Scripted.retryFirst,
          ],
          pull: [Scripted.page({ lastMutationId: 2 })],
        });

        expect(yield* sync.replicate(server.remote), driver).toBe("retry");
        expect(server.pushes.map(Scripted.ids), driver).toEqual([[1, 2, 3], [3], [2, 3]]);

        expect(
          (yield* Outbox.pending).map((command) => command.mutationId),
          driver,
        ).toEqual([2, 3]);
      }),
    ),
  );

  it.effect(
    "a server that counts more commands than the device made settles what it answered, then a new id follows",
    () =>
      onEachDevice((driver) =>
        Effect.gen(function* () {
          const sync = yield* SyncClient.Service;
          yield* enrolled;
          const waiting = yield* choose("ma");
          const { clientId } = yield* Outbox.meta;

          // A copy of the device sent the choice and more. The server answers it from its log.
          const server = Scripted.scripted({
            push: [ahead],
            pull: [Scripted.page({ lastMutationId: 9 }), Scripted.page({ lastMutationId: 0 })],
          });

          expect(yield* sync.replicate(server.remote), driver).toBe("idle");
          expect(server.pushes.map(Scripted.ids), driver).toEqual([[1]]);
          expect(yield* Outbox.pending, driver).toEqual([]);
          expect(yield* waiting.confirmed, driver).toBeUndefined();
          expect((yield* Outbox.meta).clientId, driver).not.toBe(clientId);
        }),
      ),
  );

  it.effect(
    "a command the server applied after one it holds as another's settles, and only that one goes again",
    () =>
      onEachDevice((driver) =>
        Effect.gen(function* () {
          const sync = yield* SyncClient.Service;
          yield* enrolled;
          const handles = [yield* choose("ma"), yield* choose("de")];
          const { clientId } = yield* Outbox.meta;
          const [first, second] = yield* sent;

          if (first === undefined || second === undefined) return yield* Effect.die("No commands");
          const reason = yield* encodeReason(Notes.NotOffered.make({ course: "gone" }));

          // A push carried a forged #1, which the server refused, and the device's #2, which it
          // applied. Its answer never arrived, and the device's #1 is another command than the
          // server's.
          const server = Scripted.logged();

          server.hold(clientId, {
            command: { ...first, args: forged },
            outcome: Protocol.Rejected.make({ mutationId: 1, reason }),
          });

          server.hold(clientId, {
            command: second,
            outcome: Protocol.Applied.make({ mutationId: 2 }),
          });

          expect(yield* sync.replicate(server.remote), driver).toBe("idle");
          expect(server.applied().map(courseOf), driver).toEqual(["de", "ma"]);
          expect(server.pushes.at(-1)?.clientId, driver).not.toBe(clientId);
          expect(server.pushes.at(-1)?.commands.map(courseOf), driver).toEqual(["ma"]);

          expect(
            yield* Effect.forEach(handles, (each) => each.confirmed, { concurrency: 1 }),
            driver,
          ).toEqual([undefined, undefined]);

          expect(yield* Outbox.pending, driver).toEqual([]);
        }),
      ),
  );

  it.effect("a command the server applied settles though one push of it arrived altered", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* enrolled;
        const handle = yield* choose("ma");
        const { clientId } = yield* Outbox.meta;
        const [first] = yield* sent;

        if (first === undefined) return yield* Effect.die("No command");

        // The server applied #1, and the device lost the answer. The first push of it again
        // arrives with other arguments, which the server takes for another command under #1.
        const server = Scripted.logged();
        server.hold(clientId, {
          command: first,
          outcome: Protocol.Applied.make({ mutationId: 1 }),
        });

        const remote: Replication.Remote = {
          ...server.remote,
          push: (request) =>
            server.remote.push(
              server.pushes.length > 0
                ? request
                : {
                    ...request,
                    commands: request.commands.map((command) =>
                      command._tag === "Mutate" ? { ...command, args: forged } : command,
                    ),
                  },
            ),
        };

        expect(yield* sync.replicate(remote), driver).toBe("idle");
        expect(server.applied().map(courseOf), driver).toEqual(["ma"]);
        expect((yield* Outbox.meta).clientId, driver).toBe(clientId);
        expect(yield* handle.confirmed, driver).toBeUndefined();
        expect(yield* Outbox.pending, driver).toEqual([]);
      }),
    ),
  );

  it.effect("an altered push after a batch the server answered gets a second look too", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* enrolled;
        const made = Replication.pushBatch + 1;

        for (let index = 0; index < made; index++) yield* choose(index % 2 === 0 ? "ma" : "de");
        const { clientId } = yield* Outbox.meta;
        const server = Scripted.logged();

        // The server applied every one, and the device lost the answers. The push of the last
        // one alone, after a full batch the server answered, arrives altered once.
        for (const command of yield* sent) {
          server.hold(clientId, {
            command,
            outcome: Protocol.Applied.make({ mutationId: command.mutationId }),
          });
        }

        let altered = false;

        const remote: Replication.Remote = {
          ...server.remote,
          push: (request) => {
            if (altered || request.commands[0]?.mutationId !== made) {
              return server.remote.push(request);
            }

            altered = true;

            return server.remote.push({
              ...request,
              commands: request.commands.map((command) =>
                command._tag === "Mutate" ? { ...command, args: forged } : command,
              ),
            });
          },
        };

        expect(yield* sync.replicate(remote), driver).toBe("idle");
        expect(server.applied(), driver).toHaveLength(made);
        expect((yield* Outbox.meta).clientId, driver).toBe(clientId);
      }),
    ),
  );

  it.effect("a copy's command just past a full batch the server answered goes again", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* enrolled;
        const made = Replication.pushBatch + 2;

        for (let index = 0; index < made; index++) yield* choose(index % 2 === 0 ? "ma" : "de");
        const { clientId } = yield* Outbox.meta;
        const server = Scripted.logged();

        // A copy of the device sent every command but the last, and another command under its id.
        for (const command of yield* sent) {
          server.hold(clientId, {
            command: command.mutationId === made ? { ...command, args: forged } : command,
            outcome: Protocol.Applied.make({ mutationId: command.mutationId }),
          });
        }

        // The device settled #1, so its first push is a full batch the server answers from its log.
        yield* Effect.flatMap(SqlClient.SqlClient, (sql) =>
          Effect.andThen(
            sql`delete from sync_outbox where mutation_id = 1`,
            sql`update sync_meta set settled_mutation_id = 1 where id = 1`,
          ),
        );

        expect(yield* sync.replicate(server.remote), driver).toBe("idle");
        expect(server.pushes[0]?.commands, driver).toHaveLength(Replication.pushBatch);
        expect(server.pushes.at(-1)?.clientId, driver).not.toBe(clientId);
        expect(server.pushes.at(-1)?.commands.map(courseOf), driver).toEqual(["de"]);
        expect(yield* Outbox.pending, driver).toEqual([]);
      }),
    ),
  );

  it.effect(
    "a command the server holds as another's goes again, however the pushes around it end",
    () => {
      const disconnect: Scripted.PushAnswer = () => Effect.fail(Replication.Disconnected.make());

      // Which pushes end their round early, and whether the engine restarts before each round.
      // Every other push reaches the logged server, which holds a forged #1.
      const cases: ReadonlyArray<{
        readonly early: ReadonlyMap<number, Scripted.PushAnswer>;
        readonly restart: boolean;
      }> = [
        // The first push stops before the device ever met a `ClientUnknown` for its id.
        { early: new Map([[1, Scripted.retryFirst]]), restart: false },
        { early: new Map([[3, Scripted.retryFirst]]), restart: false },
        {
          early: new Map([
            [3, Scripted.retryFirst],
            [4, Scripted.retryFirst],
          ]),
          restart: false,
        },
        {
          early: new Map([
            [3, disconnect],
            [4, Scripted.retryFirst],
          ]),
          restart: false,
        },
        // The engine restarts between the `ClientUnknown` and the push that compares.
        {
          early: new Map([
            [3, disconnect],
            [4, Scripted.retryFirst],
          ]),
          restart: true,
        },
      ];

      const ended = Effect.forEach(
        cases,
        ({ early, restart }, index) =>
          Effect.forEach(
            Devices.drivers,
            (driver) =>
              Effect.gen(function* () {
                // One engine for every round, or a fresh one for each, as after a restart.
                const shared = restart ? undefined : yield* Layer.build(engine);

                const on = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
                  shared === undefined
                    ? effect.pipe(Effect.provide(engine), Effect.scoped)
                    : Effect.provideContext(effect, shared);

                const reason = yield* encodeReason(Notes.NotOffered.make({ course: "gone" }));
                const server = Scripted.logged();
                let pushes = 0;

                const remote: Replication.Remote = {
                  ...server.remote,
                  push: (request) => (early.get(++pushes) ?? server.remote.push)(request),
                };

                yield* on(
                  Effect.gen(function* () {
                    yield* enrolled;
                    yield* choose("ma");
                    yield* choose("de");
                    const { clientId } = yield* Outbox.meta;
                    const [first] = yield* sent;

                    if (first === undefined) return yield* Effect.die("No command");

                    server.hold(clientId, {
                      command: { ...first, args: forged },
                      outcome: Protocol.Rejected.make({ mutationId: 1, reason }),
                    });
                  }),
                );

                for (let round = 0; round < 4; round++) {
                  yield* on(
                    Effect.flatMap(SyncClient.Service, (sync) =>
                      Effect.exit(sync.replicate(remote)),
                    ),
                  );
                }

                return {
                  index,
                  driver,
                  applied: server.applied().map(courseOf),
                  refusals: (yield* on(SyncClient.refusals.run())).length,
                };
              }).pipe(Effect.provide(Devices.database(driver)), Effect.scoped),
            { concurrency: 1 },
          ),
        { concurrency: 1 },
      );

      return Effect.map(ended, (each) => {
        const rows = each.flat();

        expect(rows).toEqual(rows.map((row) => ({ ...row, applied: ["ma", "de"], refusals: 0 })));
      });
    },
  );

  it.effect("a push that moves nothing ends the round", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* enrolled;
        yield* choose("ma");

        const stuck: Scripted.PushAnswer = () =>
          Effect.succeed({ lastMutationId: 0, outcomes: [] });

        const server = Scripted.scripted({ push: [stuck], pull: [Scripted.page()] });

        expect(yield* sync.replicate(server.remote), driver).toBe("retry");
        expect(server.pushes, driver).toHaveLength(1);
      }),
    ),
  );

  it.effect("a wiped device starts over under a new client id, unless a secret stayed", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* enrolled;
        const waiting = yield* choose("ma");
        const { clientId } = yield* Outbox.meta;

        const revoked = Scripted.scripted({
          push: [() => Effect.fail(Protocol.DeviceRevoked.make())],
          pull: [() => Effect.fail(Protocol.DeviceRevoked.make())],
        });

        expect(yield* sync.replicate(revoked.remote), driver).toBe("revoked");

        const meta = yield* Outbox.meta;
        expect(meta.clientId, driver).not.toBe(clientId);
        expect([meta.lastMutationId, meta.settledMutationId, meta.syncEpoch], driver).toEqual([
          0,
          0,
          null,
        ]);

        const refusal = yield* Effect.match(waiting.confirmed, {
          onFailure: (error) => error.reason._tag,
          onSuccess: () => "confirmed",
        });

        expect(refusal, driver).toBe("Sync.DeviceRevoked");
      }),
    ),
  );
});

describe("SyncClient wipe with a stuck secret", () => {
  const stuck = Layer.succeed(Ports.DeviceSecrets, {
    get: () => Effect.succeedNone,
    set: () => Effect.void,
    remove: (name) => Effect.fail(Ports.SecretsUnavailable.make({ secret: name })),
  });

  it.effect("keeps the client id, so the next pull wipes again", () =>
    Effect.forEach(
      Devices.drivers,
      (driver) =>
        Effect.gen(function* () {
          const sync = yield* SyncClient.Service;
          yield* enrolled;
          yield* choose("ma");
          const { clientId } = yield* Outbox.meta;

          yield* sync.replicate(
            Scripted.scripted({
              push: [Scripted.retryFirst],
              pull: [() => Effect.fail(Protocol.DeviceRevoked.make())],
            }).remote,
          );

          expect((yield* Outbox.meta).clientId, driver).toBe(clientId);
          expect(yield* Outbox.pending, driver).toEqual([]);
          expect(yield* choices, driver).toEqual([]);
        }).pipe(
          Effect.provide(
            SyncClient.layer(Notes.schema).pipe(
              Layer.provideMerge(
                Layer.mergeAll(
                  Devices.session,
                  stuck,
                  Devices.pin,
                  TestCrypto.layer("device"),
                  Devices.disconnected,
                ),
              ),
              Layer.provideMerge(Devices.database(driver)),
            ),
          ),
          Effect.scoped,
        ),
      { concurrency: 1, discard: true },
    ),
  );
});

describe("SyncClient.replicate replays once per pull", () => {
  // The device waits to choose Mathe. One Scripted.page of a three-Scripted.page pull drops Mathe from the Scripted.school,
  // so the replay of `choice.set` refuses and its overlay row goes. The replay runs once, after
  // the last Scripted.page, wherever the change was.
  const dropMathe = {
    space: "igs",
    reset: false,
    to: 2,
    ops: [Scripted.deleted("Course", "ma", 2)],
  };

  const nothing = (to: number) => ({ space: "igs", reset: false, to, ops: [] });

  const cases = [
    { name: "on the first page", pages: [dropMathe, nothing(3), nothing(4)] },
    { name: "on the middle page", pages: [nothing(2), { ...dropMathe, to: 3 }, nothing(4)] },
    { name: "on the last page", pages: [nothing(2), nothing(3), { ...dropMathe, to: 4 }] },
  ];

  it.effect("the overlay keeps its rows between pages and drops them after the last", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        const sql = yield* SqlClient.SqlClient;

        const overlay = Effect.orDie(
          Effect.provideService(rows("pending_row"), SqlClient.SqlClient, sql),
        );

        for (const { name, pages } of cases) {
          yield* sql`delete from sync_outbox`;
          yield* sql`delete from base_row`;
          yield* sql`update sync_space set version = null`;
          yield* enrolled;
          yield* choose("ma");
          const seen: Array<ReadonlyArray<{ readonly id: string }>> = [];

          const answer =
            (index: number): Scripted.PullAnswer =>
            () =>
              Effect.gen(function* () {
                if (index > 0) seen.push(yield* overlay);

                return {
                  syncEpoch: "epoch-1",
                  spaces: Scripted.listed(0, index + 2),
                  patches: [pages[index] ?? nothing(index + 2)],
                  removed: [],
                  lastMutationId: index === 2 ? 0 : null,
                  refusals: [],
                  more: index < 2,
                };
              });

          const server = Scripted.scripted({
            push: [Scripted.retryFirst],
            pull: [answer(0), answer(1), answer(2)],
          });

          yield* sync.replicate(server.remote);

          expect(seen, `${driver}, Mathe dropped ${name}`).toEqual([
            [{ id: "ma" }],
            [{ id: "ma" }],
          ]);
          expect(yield* overlay, `${driver}, Mathe dropped ${name}`).toEqual([]);
          expect((yield* Outbox.meta).replayDue, driver).toBe(false);
        }
      }),
    ),
  );

  it.effect("a pull cut between pages replays on the rows it got", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* enrolled;
        yield* choose("ma");

        const server = Scripted.scripted({
          push: [Scripted.retryFirst],
          pull: [
            Scripted.page({ spaces: Scripted.listed(0, 3), patches: [dropMathe], more: true }),
            () => Effect.fail(Replication.Disconnected.make()),
          ],
        });

        expect(Exit.isFailure(yield* Effect.exit(sync.replicate(server.remote))), driver).toBe(
          true,
        );
        expect(yield* rows("pending_row"), driver).toEqual([]);
        expect((yield* Outbox.meta).replayDue, driver).toBe(false);
      }),
    ),
  );

  it.effect("after a restore the screens keep their rows until the snapshot arrives", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        const sql = yield* SqlClient.SqlClient;
        yield* enrolled;
        const seen: Array<number> = [];

        const snapshot: Scripted.PullAnswer = () =>
          Effect.gen(function* () {
            seen.push(
              (yield* Effect.orDie(Effect.provideService(courses, SqlClient.SqlClient, sql)))
                .length,
            );

            return yield* Scripted.page({
              syncEpoch: "epoch-2",
              patches: [Scripted.schoolPatch],
              lastMutationId: 0,
            })(pull);
          });

        const server = Scripted.scripted({
          pull: [
            () =>
              Effect.fail(Protocol.EpochChanged.make({ syncEpoch: "epoch-2", lastMutationId: 0 })),
            snapshot,
          ],
        });

        expect(yield* sync.replicate(server.remote), driver).toBe("idle");
        expect(seen, driver).toEqual([5]);
        expect(server.pulls[1]?.cursors, driver).toEqual([]);
      }),
    ),
  );

  it.effect(
    "a last Scripted.page counting more commands than the device made leaves the waiting ones to the push",
    () =>
      onEachDevice((driver) =>
        Effect.gen(function* () {
          const sync = yield* SyncClient.Service;
          yield* enrolled;
          yield* choose("ma");
          const { clientId } = yield* Outbox.meta;

          const server = Scripted.scripted({
            push: [Scripted.retryFirst, ahead],
            pull: [
              Scripted.page({ lastMutationId: 9 }),
              Scripted.page({ lastMutationId: 9 }),
              Scripted.page({ lastMutationId: 0 }),
            ],
          });

          // The first round ends on the server's `Retry`. The choice may be the one the server
          // holds under its id, so it goes again under that id, and settles as answered.
          yield* sync.replicate(server.remote);
          yield* sync.replicate(server.remote);

          expect(
            server.pushes.map((request) => request.clientId),
            driver,
          ).toEqual([clientId, clientId]);
          expect(yield* Outbox.pending, driver).toEqual([]);
          expect(yield* Outbox.rejected, driver).toEqual([]);
          expect((yield* Outbox.meta).clientId, driver).not.toBe(clientId);
        }),
      ),
  );
});

const pull: Protocol.PullRequest = {
  clientId: "client-1",
  syncEpoch: null,
  contract: Notes.schema.contract,
  cursors: [],
  settledMutationId: 0,
  limit: 10,
};

describe("SyncClient.replicate review cases", () => {
  it.effect(
    "a Scripted.page that drops one space and resets another where it was still moves on",
    () =>
      onEachDevice((driver) =>
        Effect.gen(function* () {
          const sync = yield* SyncClient.Service;

          yield* sync.replicate(
            Scripted.scripted({
              pull: [
                Scripted.page({
                  spaces: Scripted.listed(1, 1),
                  patches: [
                    Scripted.schoolPatch,
                    { space: "nb-lena", reset: true, to: 1, ops: [] },
                  ],
                }),
              ],
            }).remote,
          );

          // Before: igs at 1, nb-lena at 1. After the first page: igs at 1, other at 1.
          const other = {
            id: "other",
            kind: "notebook",
            role: "owner",
            version: 1,
            keyEpoch: null,
          };

          const server = Scripted.scripted({
            pull: [
              Scripted.page({
                spaces: [...Scripted.listed(1, 1).slice(1), other],
                patches: [{ space: "other", reset: true, to: 1, ops: [] }],
                more: true,
              }),
              Scripted.page({
                spaces: [...Scripted.listed(1, 1).slice(1), other],
                lastMutationId: 0,
              }),
            ],
          });

          expect(yield* sync.replicate(server.remote), driver).toBe("idle");
          expect(server.pulls, driver).toHaveLength(2);
        }),
      ),
  );

  it.effect("a snapshot after a restore drops the rows the restored server lost", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* enrolled;

        const snapshot = {
          ...Scripted.schoolPatch,
          ops: Scripted.schoolPatch.ops.filter((op) => op.id !== "ku"),
        };

        const server = Scripted.scripted({
          pull: [
            () =>
              Effect.fail(Protocol.EpochChanged.make({ syncEpoch: "epoch-2", lastMutationId: 0 })),
            Scripted.page({ syncEpoch: "epoch-2", patches: [snapshot], lastMutationId: 0 }),
          ],
        });

        yield* sync.replicate(server.remote);
        expect(
          (yield* courses).map((course) => course.id),
          driver,
        ).toEqual(["de", "en", "fr", "ma"]);
      }),
    ),
  );

  it.effect("an engine that starts with a replay due replays first", () =>
    Effect.forEach(
      Devices.drivers,
      (driver) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* enrolled.pipe(Effect.andThen(choose("ma")), Effect.provide(engine), Effect.scoped);

          // A crash between two pages: the Scripted.school dropped Mathe, and no replay followed.
          yield* sql`delete from base_row where tbl = 'Course' and id = 'ma'`;
          yield* sql`update sync_meta set replay_due = 1`;

          yield* Effect.scoped(Effect.provide(Effect.void, engine));

          expect(yield* rows("pending_row"), driver).toEqual([]);
          expect((yield* Outbox.meta).replayDue, driver).toBe(false);
        }).pipe(Effect.provide(Devices.database(driver)), Effect.scoped),
      { concurrency: 1, discard: true },
    ),
  );
});
