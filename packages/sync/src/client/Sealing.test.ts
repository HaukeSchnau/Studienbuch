import { describe, expect, it } from "@effect/vitest";
import { AccountKey, CryptoSuite, SealedBlob, SealedRow, SpaceKey, Wrapper } from "@stu/e2ee";
import { TestCrypto } from "@stu/e2ee/testing";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Reactivity from "effect/reactivity/Reactivity";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { Sync } from "../definition/Sync.ts";
import { Command } from "../protocol/Command.ts";
import { Protocol } from "../protocol/Protocol.ts";
import { Refusal } from "../protocol/Refusal.ts";
import { DeviceSqlite } from "../simulation/DeviceSqlite.ts";
import { Tx } from "../transaction/Tx.ts";
import { BlobCache } from "./BlobCache.ts";
import { DeviceDatabase } from "./DeviceDatabase.ts";
import { Devices } from "./fixture/Devices.ts";
import { Notes } from "./fixture/Notes.ts";
import { NotesDevice } from "./fixture/NotesDevice.ts";
import { Scripted } from "./fixture/Scripted.ts";
import { Keyring } from "./Keyring.ts";
import { Outbox } from "./Outbox.ts";
import { Rebase } from "./Rebase.ts";
import { Replaced } from "./Replaced.ts";
import { Replication } from "./Replication.ts";
import { Ports } from "./Ports.ts";
import { SyncClient } from "./SyncClient.ts";

/** The engine of one of Lena's devices, with its randomness and the account's root key or not. */
const engine = (seed: string, holdsKey = true, options?: SyncClient.Options) =>
  SyncClient.layer(Notes.schema, options).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Devices.session,
        holdsKey ? Devices.unlocked : Devices.secrets,
        TestCrypto.layer(seed),
        Devices.disconnected,
      ),
    ),
  );

/** One of Lena's devices: the engine on its own database. */
const device = (
  driver: Devices.Driver,
  seed: string,
  holdsKey = true,
  options?: SyncClient.Options,
) => engine(seed, holdsKey, options).pipe(Layer.provideMerge(Devices.database(driver)));

const renameArgs = Schema.Struct({
  notebook: Schema.String,
  id: Notes.NoteId,
  title: Schema.String,
});

/** `note.rename` as builds with a bug shipped it, by where the bug sits. */
const buggyRenames = {
  // The run dies on a note that is done.
  run: Sync.mutator("note.rename", {
    version: 1,
    args: renameArgs,
    writes: [Notes.Note],
    spaces: (args) => [args.notebook],
    run: Effect.fn("Notes.rename")(function* (args) {
      const tx = yield* Tx.Service;
      const note = yield* tx.get(Notes.Note, args.notebook, args.id);

      if (Option.exists(note, (each) => each.done === true)) return yield* Effect.die("done");
      yield* tx.patch(Notes.Note, args.notebook, args.id, { title: args.title });
    }),
  }),
  // Binding the arguments dies, before the run.
  binding: Sync.mutator("note.rename", {
    version: 1,
    args: renameArgs,
    writes: [Notes.Note],
    spaces: () => {
      // oxlint-disable-next-line schnau/no-throwing-errors -- the bug this build ships
      throw new Error("bug");
    },
    run: () => Effect.void,
  }),
};

/** The engine of device A on a build with `rename` as its `note.rename`. */
const buggyEngine = (rename: Sync.AnyMutator) =>
  SyncClient.layer(
    Sync.schema({
      ...Notes.schema,
      version: Notes.schema.contract.schema,
      mutators: Notes.schema.mutators.map((each) => (each.name === rename.name ? rename : each)),
    }),
  ).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Devices.session,
        Devices.unlocked,
        TestCrypto.layer("a"),
        Devices.disconnected,
      ),
    ),
  );

/**
 * A database on a client built as expo-sqlite's and the web worker's are: without `isTransaction`.
 * After SQLite rolls a transaction back itself, Effect's rollback to a savepoint then fails, which
 * ends the savepoint with defects only.
 */
const appDatabase: Layer.Layer<SqlClient.SqlClient | Reactivity.Reactivity> = Devices.databaseOn(
  Layer.effect(
    SqlClient.SqlClient,
    DeviceSqlite.make(() => Effect.void),
  ),
);

/** Each test client, and the app's. */
const databases = [
  ...Devices.drivers.map((driver) => [driver, Devices.database(driver)] as const),
  ["app client", appDatabase] as const,
];

const bytes = (fill: number) => new Uint8Array(32).fill(fill);

/** Unlocks the device's engine with Lena's keys of `rootKey` at `generation`. */
const unlockWith = (rootKey: Uint8Array, generation: number) =>
  Effect.gen(function* () {
    const keys = yield* AccountKey.derive(Redacted.make(rootKey), Devices.actor, generation);
    yield* (yield* SyncClient.Service).unlock(keys, []);
  });

const onEachDriver = <E>(body: (driver: Devices.Driver) => Effect.Effect<void, E>) =>
  Effect.forEach(Devices.drivers, body, { concurrency: 1, discard: true });

/** Lena's notebook as the server lists it. */
const notebook = (version: number, keyEpoch: number | null) => [
  { id: "nb-lena", kind: "notebook", role: "owner", version, keyEpoch },
];

const notes = Effect.flatMap(DeviceDatabase.make, (db) =>
  db.select().from(NotesDevice.Note).orderBy(NotesDevice.Note.id),
);

/** The device `a`, which counts in `lost` what it reports as a photo it lost. */
const counting = (driver: Devices.Driver, lost: Array<Devices.Driver>) =>
  device(driver, "a", true, { blobLost: Effect.sync(() => void lost.push(driver)) });

const replicate = (remote: Parameters<SyncClient.Interface["replicate"]>[0]) =>
  Effect.flatMap(SyncClient.Service, (sync) => sync.replicate(remote));

const create = (id: string, title: string) =>
  Effect.flatMap(SyncClient.Service, (sync) =>
    sync.mutate(Notes.create, { notebook: "nb-lena", id: Notes.NoteId.make(id), title }),
  );

/** Photographs a worksheet, which the device still has to upload, and answers the photo's hash. */
const photograph = Effect.fnUntraced(function* (id: string) {
  const sync = yield* SyncClient.Service;
  const sealed = yield* Effect.orDie(SealedBlob.seal(bytes(4)));
  const photo = { blob: sealed.hash, key: sealed.key, type: "image/jpeg", width: 4, height: 3 };

  yield* sync.mutate(
    Notes.photograph,
    { notebook: "nb-lena", id: Notes.SheetId.make(id), title: "Tafel", photo },
    { blobs: [sealed] },
  );

  return sealed.hash;
});

const rename = (id: string, title: string) =>
  Effect.flatMap(SyncClient.Service, (sync) =>
    sync.mutate(Notes.rename, { notebook: "nb-lena", id: Notes.NoteId.make(id), title }),
  );

const pin = (id: string, title: string) =>
  Effect.flatMap(SyncClient.Service, (sync) =>
    sync.mutate(Notes.pin, { notebook: "nb-lena", id: Notes.PinId.make(id), title }),
  );

const pins = Effect.flatMap(DeviceDatabase.make, (db) => db.select().from(NotesDevice.Pin));

/** The refusal of a pin under a note's id. */
const takenBy = (id: string, heldBy: string) =>
  Refusal.IdTaken.make({ space: "nb-lena", id, table: Notes.Pin.name, heldBy });

const encodeTaken = Schema.encodeEffect(Refusal.IdTaken);

const encodeBox = Schema.encodeEffect(Schema.toCodecJson(SpaceKey.KeyBox));
const encodeEnvelope = Schema.encodeEffect(Schema.toCodecJson(SealedRow.Envelope));
const encodePush = Schema.encodeEffect(Schema.fromJsonString(Protocol.PushRequest));
const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Json));

const sealOf = (request: Protocol.PushRequest | undefined) => {
  const command = request?.commands[0];

  return command?._tag === "Seal" ? Option.some(command) : Option.none();
};

/** What the server stores for a `Seal` and sends in a pull: its boxes, then its rows. */
const opsOf = Effect.fnUntraced(function* (seal: Command.Seal, version: number) {
  const ops: Array<Protocol.Op> = [];

  for (const box of seal.boxes) {
    ops.push({
      tbl: Protocol.keyBoxTable,
      id: Protocol.keyBoxId(box),
      version,
      row: Protocol.Readable.make({ data: yield* encodeBox(box) }),
    });
  }

  for (const write of seal.writes) {
    ops.push({
      tbl: "",
      id: write.id,
      version,
      row:
        write.ct === null
          ? Protocol.Deleted.make({})
          : Protocol.Sealed.make({ envelope: yield* encodeEnvelope(write.envelope), ct: write.ct }),
    });
  }

  return ops;
});

/** A key box of another device, as a pull delivers it. */
const boxOp = Effect.fnUntraced(function* (box: SpaceKey.KeyBox, version: number) {
  return {
    tbl: Protocol.keyBoxTable,
    id: Protocol.keyBoxId(box),
    version,
    row: Protocol.Readable.make({ data: yield* encodeBox(box) }),
  } satisfies Protocol.Op;
});

/** A sealed row of another device, as a pull delivers it. */
const rowOp = Effect.fnUntraced(function* (id: string, sealed: SealedRow.Sealed, version: number) {
  return {
    tbl: "",
    id,
    version,
    row: Protocol.Sealed.make({ envelope: yield* encodeEnvelope(sealed.envelope), ct: sealed.ct }),
  } satisfies Protocol.Op;
});

/** The server answers the push's first command `Stale` and stops there, as it does. */
const staleFirst: Scripted.PushAnswer = (request) =>
  Effect.succeed({
    lastMutationId: (request.commands[0]?.mutationId ?? 1) - 1,
    outcomes: request.commands
      .slice(0, 1)
      .map((command) => Protocol.Stale.make({ mutationId: command.mutationId })),
  });

const lost: Scripted.PushAnswer = () => Effect.fail(Replication.Disconnected.make());

/**
 * Device A's suite, whose first `aead.seal` after `arm` waits for `release` and completes `reached`
 * when it starts waiting: a push held between reading the outbox and keeping what it sealed.
 */
const sealGate = Effect.gen(function* () {
  const reached = yield* Deferred.make<void>();
  const released = yield* Deferred.make<void>();
  let armed = false;

  const hold = Effect.suspend(() => {
    if (!armed) return Effect.void;
    armed = false;

    return Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(released));
  });

  const layer = Layer.effect(
    CryptoSuite.Service,
    Effect.map(CryptoSuite.Service, (suite) =>
      CryptoSuite.Service.of({
        ...suite,
        aead: { ...suite.aead, seal: (...args) => Effect.andThen(hold, suite.aead.seal(...args)) },
      }),
    ),
  ).pipe(Layer.provide(TestCrypto.layer("a")));

  return {
    layer,
    arm: Effect.sync(() => {
      armed = true;
    }),
    reached: Deferred.await(reached),
    release: Deferred.succeed(released, undefined),
  };
});

/** The server answers the push's first command `answer` and stops there. */
const stopFirst =
  (answer: (mutationId: number) => Protocol.Outcome): Scripted.PushAnswer =>
  (request) =>
    Effect.succeed({
      lastMutationId: (request.commands[0]?.mutationId ?? 1) - 1,
      outcomes: request.commands.slice(0, 1).map((command) => answer(command.mutationId)),
    });

/** Her notebook's key box at epoch 0, and the one a renewal made that opened epoch 1. */
const renewedBox = Effect.gen(function* () {
  const keys = yield* AccountKey.derive(Redacted.make(Devices.rootKey), Devices.actor, 0);
  const record = yield* AccountKey.record(keys, "first");
  const old = { epoch: 0, key: yield* SpaceKey.generate };
  const epoch1 = yield* SpaceKey.generate;

  return {
    epoch1,
    before: yield* SpaceKey.box("nb-lena", [old], record, keys),
    box: yield* SpaceKey.box("nb-lena", [{ epoch: 1, key: epoch1 }, old], record, keys),
  };
});

/** Lena's generations 1 and 2, and device A's wrapper, which generation 2 sealed its key to. */
const renewedAccount = Effect.gen(function* () {
  const wrapper = { id: "w-a", kind: "device", place: "", credentialId: "" } as const;
  const keys1 = yield* AccountKey.derive(Redacted.make(bytes(1)), Devices.actor, 1);
  const record1 = yield* AccountKey.record(keys1, "first");
  const keys2 = yield* AccountKey.derive(Redacted.make(bytes(2)), Devices.actor, 2);
  const record2 = yield* AccountKey.record(keys2, { keys: keys1, record: record1 });
  const { statement } = yield* Wrapper.create(wrapper, Redacted.make(bytes(9)), keys1);
  const kept = yield* Wrapper.reendorse(statement, record1, keys2);
  const renewal = yield* Wrapper.seal(kept, keys2);

  return { keys2, record2, own: { seal: renewal, records: [record1, record2], kept: [] } };
});

/** Device A at generation 1, with its wrapper's seed, and its own seal as `served` returns it. */
const behind = (driver: Devices.Driver, served: Effect.Effect<Option.Option<Keyring.OwnSeal>>) =>
  SyncClient.layer(Notes.schema, { ownSeal: served }).pipe(
    Layer.provideMerge(
      Layer.mergeAll(Devices.session, Devices.secrets, TestCrypto.layer("a"), Devices.disconnected),
    ),
    Layer.provideMerge(Devices.database(driver)),
  );

/** Holds generation 1's root key and the wrapper's seed, as device A does. */
const atGeneration1 = Effect.gen(function* () {
  yield* (yield* Ports.DeviceSecrets).set("device-seed", bytes(9));
  yield* unlockWith(bytes(1), 1);
});

const boxGenerations = (requests: ReadonlyArray<Protocol.PushRequest>) =>
  requests.map((request) =>
    Option.map(sealOf(request), (seal) => seal.boxes.map((box) => box.authorGeneration)),
  );

const encodeCommands = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Command.Any)));

/** Opens the sealed row that `commands` carry for `id`, with `key`. */
const openPushed = (
  commands: ReadonlyArray<Command.Any>,
  id: string,
  key: Redacted.Redacted<Uint8Array>,
) =>
  Effect.gen(function* () {
    const write = commands
      .flatMap((command) => (command._tag === "Seal" ? command.writes : []))
      .find((each) => each.id === id);

    if (write === undefined || write.ct === null) return Option.none<string>();

    return yield* SealedRow.open({ space: write.space, id }, write.envelope, write.ct, key).pipe(
      Effect.map((opened) => Option.some(opened.json)),
      Effect.orElseSucceed(() => Option.none<string>()),
    );
  });

/** Lena writes `n1` on a device, which pushes it and pulls the server's copy back. */
const established = Effect.gen(function* () {
  yield* Devices.space("nb-lena", "notebook", "owner");
  yield* create("n1", "Geheimnis 4711");

  const echo: Scripted.PullAnswer = () =>
    Effect.gen(function* () {
      const seal = sealOf(server.pushes[0]);

      if (Option.isNone(seal)) return yield* Effect.die("No seal was pushed");

      return {
        syncEpoch: "epoch-1",
        spaces: notebook(1, 0),
        patches: [
          { space: "nb-lena", reset: true, to: 1, ops: yield* Effect.orDie(opsOf(seal.value, 1)) },
        ],
        removed: [],
        lastMutationId: 1,
        refusals: [],
        more: false,
      };
    });

  const server = Scripted.scripted({ push: [Scripted.applyAll], pull: [echo] });

  yield* replicate(server.remote);
  const seal = sealOf(server.pushes[0]);

  if (Option.isNone(seal)) return yield* Effect.die("No seal was pushed");

  return { seal: seal.value, ops: yield* opsOf(seal.value, 1), push: server.pushes[0] };
});

describe("Seal", () => {
  it.effect("a sealed write leaves as ciphertext and opens on another device of the account", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const a = yield* Layer.build(device(driver, "a"));
        const b = yield* Layer.build(device(driver, "b"));
        const { seal, ops, push } = yield* Effect.provide(established, a);

        // Epoch 0 opens with this write: its key travels in a box to Lena's own account.
        expect(seal.boxes, driver).toHaveLength(1);
        expect(
          seal.writes.map((write) => write.envelope.keyEpoch),
          driver,
        ).toEqual([0]);
        expect(seal.writes[0]?.base, driver).toEqual(Command.Absent.make({}));

        if (push === undefined) return yield* Effect.die("No push");
        expect(yield* encodePush(push), driver).not.toContain("Geheimnis 4711");

        yield* Effect.provide(
          replicate(
            Scripted.scripted({
              pull: [
                Scripted.page({
                  spaces: notebook(1, 0),
                  patches: [{ space: "nb-lena", reset: true, to: 1, ops }],
                }),
              ],
            }).remote,
          ),
          b,
        );

        expect(yield* Effect.provide(notes, b), driver).toEqual([
          { space: "nb-lena", id: "n1", title: "Geheimnis 4711", done: null, signed: null },
        ]);
      }).pipe(Effect.scoped),
    ),
  );

  it.effect("a row whose key is missing waits and appears when the box arrives", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const a = yield* Layer.build(device(driver, "a"));
        const b = yield* Layer.build(device(driver, "b"));
        const { ops } = yield* Effect.provide(established, a);
        const [box, row] = ops;

        if (box === undefined || row === undefined) return yield* Effect.die("No ops");

        const pull = (patchOps: ReadonlyArray<Protocol.Op>, to: number, reset: boolean) =>
          Effect.provide(
            replicate(
              Scripted.scripted({
                pull: [
                  Scripted.page({
                    spaces: notebook(to, 0),
                    patches: [{ space: "nb-lena", reset, to, ops: patchOps }],
                  }),
                ],
              }).remote,
            ),
            b,
          );

        const seen = Effect.all(
          {
            titles: Effect.map(notes, (rows) => rows.map((note) => note.title)),
            unopened: Effect.flatMap(SyncClient.Service, (sync) => sync.unopened),
          },
          { concurrency: 1 },
        ).pipe(Effect.provide(b));

        yield* pull([row], 1, true);
        expect(yield* seen, driver).toEqual({ titles: [], unopened: true });

        yield* pull([{ ...box, version: 2 }], 2, false);
        expect(yield* seen, driver).toEqual({ titles: ["Geheimnis 4711"], unopened: false });
      }).pipe(Effect.scoped),
    ),
  );

  it.effect("a row of a format this build doesn't know waits as ciphertext", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const a = yield* Layer.build(device(driver, "a"));
        const b = yield* Layer.build(device(driver, "b"));
        const { ops } = yield* Effect.provide(established, a);
        const [box, row] = ops;

        if (box === undefined || row?.row._tag !== "Sealed") return yield* Effect.die("No ops");

        const newer = {
          ...row,
          row: Protocol.Sealed.make({
            envelope: { ...Object(row.row.envelope), format: 2 },
            ct: row.row.ct,
          }),
        };

        yield* Effect.provide(
          replicate(
            Scripted.scripted({
              pull: [
                Scripted.page({
                  spaces: notebook(1, 0),
                  patches: [{ space: "nb-lena", reset: true, to: 1, ops: [box, newer] }],
                }),
              ],
            }).remote,
          ),
          b,
        );

        expect(yield* Effect.provide(notes, b), driver).toEqual([]);

        const parked = yield* Effect.all(
          {
            rows: Effect.flatMap(
              SqlClient.SqlClient,
              (sql) =>
                sql<{ readonly id: string }>`select id from sync_sealed_row where tbl is null`,
            ),
            // It waits for an update of the app, not for a key.
            unopened: Effect.flatMap(SyncClient.Service, (sync) => sync.unopened),
          },
          { concurrency: 1 },
        ).pipe(Effect.provide(b));

        expect(parked, driver).toEqual({ rows: [{ id: "n1" }], unopened: false });
      }).pipe(Effect.scoped),
    ),
  );

  it.effect("a `Stale` answer seals the command again on the newer row", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const a = yield* Layer.build(device(driver, "a"));

        yield* Effect.provide(
          Effect.gen(function* () {
            yield* established;
            yield* rename("n1", "Mathe neu");
            const key = yield* Keyring.spaceKey("nb-lena", 0);

            if (Option.isNone(key)) return yield* Effect.die("No space key");

            // Lena's other device renamed n1 first, and the server holds it at version 2.
            const other = yield* SealedRow.seal(
              { space: "nb-lena", id: "n1", table: "Note", json: '{"title":"Deutsch"}' },
              Devices.actor,
              0,
              key.value,
            );

            const stale: Scripted.PushAnswer = (request) =>
              Effect.succeed({
                lastMutationId: 1,
                outcomes: request.commands.map((command) =>
                  Protocol.Stale.make({ mutationId: command.mutationId }),
                ),
              });

            const server = Scripted.scripted({
              push: [stale, Scripted.applyAll],
              pull: [
                Scripted.page({
                  spaces: notebook(2, 0),
                  patches: [
                    {
                      space: "nb-lena",
                      reset: false,
                      to: 2,
                      ops: [
                        {
                          tbl: "",
                          id: "n1",
                          version: 2,
                          row: Protocol.Sealed.make({
                            envelope: yield* encodeEnvelope(other.envelope),
                            ct: other.ct,
                          }),
                        },
                      ],
                    },
                  ],
                  lastMutationId: 1,
                }),
                Scripted.page({ spaces: notebook(2, 0), lastMutationId: 2 }),
              ],
            });

            expect(yield* replicate(server.remote), driver).toBe("idle");

            const bases = server.pushes.map((request) =>
              Option.map(sealOf(request), (seal) => seal.writes[0]?.base),
            );

            expect(bases, driver).toEqual([
              Option.some(Command.AtVersion.make({ version: 1 })),
              Option.some(Command.AtVersion.make({ version: 2 })),
            ]);
          }),
          a,
        );
      }).pipe(Effect.scoped),
    ),
  );

  it.effect("a sealed command that fails on newer rows goes out without them, refused", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const a = yield* Layer.build(device(driver, "a"));

        yield* Effect.provide(
          Effect.gen(function* () {
            yield* established;
            yield* rename("n1", "Mathe neu");

            // Lena's other device deleted n1, so the rename has no row to change. The server
            // didn't take the rename the first time, as the pull's last mutation id shows.
            const server = Scripted.scripted({
              push: [Scripted.retryFirst, Scripted.applyAll],
              pull: [
                Scripted.page({
                  spaces: notebook(2, 0),
                  patches: [
                    {
                      space: "nb-lena",
                      reset: false,
                      to: 2,
                      ops: [{ tbl: "", id: "n1", version: 2, row: Protocol.Deleted.make({}) }],
                    },
                  ],
                  lastMutationId: 1,
                }),
                Scripted.page({ spaces: notebook(2, 0), lastMutationId: 2 }),
              ],
            });

            yield* replicate(server.remote);
            yield* replicate(server.remote);

            expect(
              server.pushes.map((request) =>
                Option.map(sealOf(request), (seal) => seal.writes.length),
              ),
              driver,
            ).toEqual([Option.some(1), Option.some(0)]);
            expect(yield* notes, driver).toEqual([]);
            expect(
              (yield* Outbox.rejected).map((each) => each.reason._tag),
              driver,
            ).toEqual(["Tx.RowMissing"]);
          }),
          a,
        );
      }).pipe(Effect.scoped),
    ),
  );

  it.effect("a sealed command whose mutator dies in a replay waits for a build that runs it", () =>
    Effect.forEach(
      databases.flatMap((each) => Object.entries(buggyRenames).map((bug) => [each, bug] as const)),
      ([[driver, database], [bug, buggy]]) =>
        Effect.gen(function* () {
          const rename1 = { notebook: "nb-lena", id: "n1", title: "Mathe neu" };
          const at = `${driver}, ${bug}`;

          yield* Effect.scoped(
            Effect.provide(
              established.pipe(Effect.andThen(rename("n1", "Mathe neu"))),
              engine("a"),
            ),
          );

          // The build with the bug arrives.
          const key = yield* Effect.scoped(
            Effect.provide(
              Effect.gen(function* () {
                const key = yield* Keyring.spaceKey("nb-lena", 0);

                if (Option.isNone(key)) return yield* Effect.die("No space key");

                // Lena's other device ticked n1 off, which this build's rename dies on. The server
                // didn't take the rename the first time, as the pull's last mutation id shows.
                const done = yield* SealedRow.seal(
                  {
                    space: "nb-lena",
                    id: "n1",
                    table: "Note",
                    json: '{"done":true,"title":"Geheimnis 4711"}',
                  },
                  Devices.actor,
                  0,
                  key.value,
                );

                const server = Scripted.scripted({
                  push: [Scripted.retryFirst, Scripted.applyAll],
                  pull: [
                    Scripted.page({
                      spaces: notebook(2, 0),
                      patches: [
                        {
                          space: "nb-lena",
                          reset: false,
                          to: 2,
                          ops: [yield* rowOp("n1", done, 2)],
                        },
                      ],
                      lastMutationId: 1,
                    }),
                    Scripted.page({ spaces: notebook(2, 0), lastMutationId: 1 }),
                  ],
                });

                yield* replicate(server.remote);
                yield* replicate(server.remote);

                // The rename waits, unsent: its rows are gone until a run gives them, and the
                // other device's tick shows. The status says so, as every later command waits too.
                expect((yield* (yield* SyncClient.Service).status.get).held, at).toEqual(
                  Option.some("no-verdict"),
                );
                expect(
                  server.pushes.map((request) =>
                    Option.map(sealOf(request), (seal) => seal.writes.length),
                  ),
                  at,
                ).toEqual([Option.some(1)]);
                expect(yield* Outbox.rejected, at).toEqual([]);
                expect(
                  (yield* Outbox.pending).map((each) => [each.args, each.writes, each.failure]),
                  at,
                ).toEqual([[rename1, null, null]]);
                expect(
                  (yield* notes).map((note) => [note.id, note.title, note.done]),
                  at,
                ).toEqual([["n1", "Geheimnis 4711", true]]);

                return key.value;
              }),
              buggyEngine(buggy),
            ),
          );

          // The same build after a restart still waits.
          const again = Scripted.scripted({
            pull: [Scripted.page({ spaces: notebook(2, 0), lastMutationId: 1 })],
          });

          yield* Effect.scoped(Effect.provide(replicate(again.remote), buggyEngine(buggy)));
          expect(again.pushes, at).toEqual([]);

          // A build whose rename runs replays it at start, on the other device's row.
          const fixed = Scripted.scripted({
            push: [Scripted.applyAll],
            pull: [Scripted.page({ spaces: notebook(3, 0), lastMutationId: 2 })],
          });

          const renamed = yield* Effect.scoped(
            Effect.provide(
              replicate(fixed.remote).pipe(
                Effect.andThen(() => openPushed(fixed.pushes[0]?.commands ?? [], "n1", key)),
              ),
              engine("a"),
            ),
          );

          expect(
            Option.map(sealOf(fixed.pushes[0]), (each) =>
              each.writes.map((write) => [write.id, write.base]),
            ),
            at,
          ).toEqual(Option.some([["n1", Command.AtVersion.make({ version: 2 })]]));
          expect(renamed, at).toEqual(Option.some('{"done":true,"title":"Mathe neu"}'));
        }).pipe(Effect.provide(database)),
      { concurrency: 1, discard: true },
    ),
  );

  // The other device takes its tick back. With the space's key the rename goes out in that round. Under
  // an epoch whose key hasn't arrived it waits for the key, which is no longer this build's doing.
  it.effect.each([
    {
      what: "it goes out",
      keyEpoch: 0,
      pushes: 2,
      answer: Scripted.applyAll,
      waitsFor: Option.none(),
    },
    { what: "the connection drops", keyEpoch: 0, pushes: 2, answer: lost, waitsFor: Option.none() },
    {
      what: "it waits for a key",
      keyEpoch: 1,
      pushes: 1,
      answer: lost,
      waitsFor: Option.some("key-missing"),
    },
  ])(
    "a stopped command that runs again on newer rows stops nothing: $what",
    ({ keyEpoch, pushes, answer, waitsFor }) =>
      onEachDriver((driver) =>
        Effect.gen(function* () {
          yield* Effect.scoped(
            Effect.provide(
              established.pipe(Effect.andThen(rename("n1", "Mathe neu"))),
              engine("a"),
            ),
          );

          yield* Effect.scoped(
            Effect.provide(
              Effect.gen(function* () {
                const key = yield* Keyring.spaceKey("nb-lena", 0);

                if (Option.isNone(key)) return yield* Effect.die("No space key");

                const page = Effect.fnUntraced(function* (
                  json: string,
                  version: number,
                  epoch: number,
                ) {
                  const row = yield* SealedRow.seal(
                    { space: "nb-lena", id: "n1", table: "Note", json },
                    Devices.actor,
                    0,
                    key.value,
                  );

                  return Scripted.page({
                    spaces: notebook(version, epoch),
                    patches: [
                      {
                        space: "nb-lena",
                        reset: false,
                        to: version,
                        ops: [yield* rowOp("n1", row, version)],
                      },
                    ],
                    lastMutationId: 1,
                  });
                });

                const held = Effect.map(
                  Effect.flatMap(SyncClient.Service, (sync) => sync.status.get),
                  (status) => status.held,
                );

                const ticked = yield* page('{"done":true,"title":"Mathe"}', 2, 0);
                const open = yield* page('{"title":"Mathe"}', 3, keyEpoch);
                const idle = Scripted.page({ spaces: notebook(4, keyEpoch), lastMutationId: 2 });

                const server = Scripted.scripted({
                  push: [staleFirst, answer],
                  pull: [
                    ticked,
                    Scripted.page({ spaces: notebook(2, 0), lastMutationId: 1 }),
                    open,
                    idle,
                    idle,
                  ],
                });

                yield* replicate(server.remote);
                expect(yield* held, driver).toEqual(Option.some("no-verdict"));

                yield* Effect.ignore(replicate(server.remote));
                expect(server.pushes, driver).toHaveLength(pushes);
                expect(yield* held, driver).toEqual(waitsFor);
              }),
              buggyEngine(buggyRenames.run),
            ),
          );
        }).pipe(Effect.provide(Devices.database(driver))),
      ),
  );

  it.effect("pins whose ids another device's rows took go out without rows, refused", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const a = yield* Layer.build(device(driver, "a"));

        yield* Effect.provide(
          Effect.gen(function* () {
            yield* established;
            yield* pin("n2", "Oben");
            yield* pin("n3", "Oben");
            const key = yield* Keyring.spaceKey("nb-lena", 0);

            if (Option.isNone(key)) return yield* Effect.die("No space key");

            const sealed = (id: string, table: string, json: string) =>
              SealedRow.seal({ space: "nb-lena", id, table, json }, Devices.actor, 0, key.value);

            // Lena's other device made a note n2 first, and a newer app's row n3 in a table this
            // build doesn't know. The server holds both at version 2.
            const other = yield* sealed("n2", "Note", '{"title":"Andere"}');
            const newer = yield* sealed("n3", "Later", "{}");

            const server = Scripted.scripted({
              push: [staleFirst, Scripted.applyAll],
              pull: [
                Scripted.page({
                  spaces: notebook(2, 0),
                  patches: [
                    {
                      space: "nb-lena",
                      reset: false,
                      to: 2,
                      ops: [yield* rowOp("n2", other, 2), yield* rowOp("n3", newer, 2)],
                    },
                  ],
                  lastMutationId: 1,
                }),
                Scripted.page({ spaces: notebook(2, 0), lastMutationId: 3 }),
              ],
            });

            yield* replicate(server.remote);

            expect(
              server.pushes.map((request) =>
                request.commands.map((command) =>
                  command._tag === "Seal" ? command.writes.length : undefined,
                ),
              ),
              driver,
            ).toEqual([
              [1, 1],
              [0, 0],
            ]);
            expect(
              (yield* notes).map((note) => [note.id, note.title]),
              driver,
            ).toEqual([
              ["n1", "Geheimnis 4711"],
              ["n2", "Andere"],
            ]);
            expect(yield* pins, driver).toEqual([]);
            expect(
              (yield* Outbox.rejected).map((each) => each.reason),
              driver,
            ).toEqual([
              yield* encodeTaken(takenBy("n2", "Note")),
              yield* encodeTaken(takenBy("n3", "Later")),
            ]);
          }),
          a,
        );
      }).pipe(Effect.scoped),
    ),
  );

  it.effect(
    "a page that brings a note under a sent pin's id shows only the note from then on",
    () =>
      onEachDriver((driver) =>
        Effect.gen(function* () {
          const a = yield* Layer.build(device(driver, "a"));

          yield* Effect.provide(
            Effect.gen(function* () {
              const sql = yield* SqlClient.SqlClient;
              yield* established;
              yield* pin("n2", "Oben");
              const key = yield* Keyring.spaceKey("nb-lena", 0);

              if (Option.isNone(key)) return yield* Effect.die("No space key");

              // Lena's other device made a note n2 first, which the pull's first page brings. The
              // pin went out with the push, which the server answered `Stale`.
              const other = yield* SealedRow.seal(
                { space: "nb-lena", id: "n2", table: "Note", json: '{"title":"Andere"}' },
                Devices.actor,
                0,
                key.value,
              );

              const shown = sql<{ readonly tbl: string }>`
              select tbl from sync_row_view where space = 'nb-lena' and id = 'n2' order by tbl
            `;

              const between: Array<ReadonlyArray<{ readonly tbl: string }>> = [];
              const last = Scripted.page({ spaces: notebook(2, 0), lastMutationId: 1 });

              const server = Scripted.scripted({
                push: [staleFirst, Scripted.applyAll],
                pull: [
                  Scripted.page({
                    spaces: notebook(2, 0),
                    patches: [
                      {
                        space: "nb-lena",
                        reset: false,
                        to: 2,
                        ops: [yield* rowOp("n2", other, 2)],
                      },
                    ],
                    more: true,
                  }),
                  (request) =>
                    Effect.flatMap(Effect.orDie(shown), (rows) => {
                      between.push(rows);

                      return last(request);
                    }),
                  Scripted.page({ spaces: notebook(2, 0), lastMutationId: 2 }),
                ],
              });

              yield* replicate(server.remote);

              expect(between, driver).toEqual([[{ tbl: "Note" }]]);
            }),
            a,
          );
        }).pipe(Effect.scoped),
      ),
  );

  it.effect("a database error in a replay rolls the page back instead of refusing the entry", () =>
    Effect.forEach(
      databases,
      ([driver, database]) =>
        Effect.gen(function* () {
          const a = yield* Layer.build(engine("a").pipe(Layer.provideMerge(database)));

          yield* Effect.provide(
            Effect.gen(function* () {
              const sql = yield* SqlClient.SqlClient;
              yield* established;
              yield* rename("n1", "Mathe neu");

              // The disk is full while the next page replays the rename the server didn't take.
              // SQLite rolls the whole transaction back, as on SQLITE_IOERR, or on SQLITE_FULL in
              // a statement without a statement journal.
              yield* sql`
                create temp trigger full before insert on pending_row
                begin select raise(rollback, 'database or disk is full'); end
              `;

              const server = Scripted.scripted({
                push: [Scripted.retryFirst, Scripted.applyAll],
                pull: [
                  Scripted.page({ spaces: notebook(1, 0), lastMutationId: 1 }),
                  Scripted.page({ spaces: notebook(2, 0), lastMutationId: 2 }),
                ],
              });

              const full = yield* Effect.exit(replicate(server.remote));
              yield* sql`drop trigger full`;
              yield* replicate(server.remote);

              expect(Exit.isFailure(full), driver).toBe(true);
              expect(
                server.pushes.map((request) =>
                  Option.map(sealOf(request), (seal) => seal.writes.length),
                ),
                driver,
              ).toEqual([Option.some(1), Option.some(1)]);
              expect(yield* Outbox.rejected, driver).toEqual([]);
            }),
            a,
          );
        }).pipe(Effect.scoped),
      { concurrency: 1, discard: true },
    ),
  );

  it.effect("a replay while the push seals never sends an entry without the rows it now has", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const gate = yield* sealGate;

        const a = yield* Layer.build(
          SyncClient.layer(Notes.schema).pipe(
            Layer.provideMerge(
              Layer.mergeAll(Devices.session, Devices.unlocked, gate.layer, Devices.disconnected),
            ),
            Layer.provideMerge(Devices.database(driver)),
          ),
        );

        yield* Effect.provide(
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const { seal } = yield* established;
            const [write] = seal.writes;

            if (write === undefined || write.ct === null) return yield* Effect.die("No write");
            const envelope = yield* encodeJson(yield* encodeEnvelope(write.envelope));
            yield* create("n2", "Bio");
            yield* rename("n1", "Mathe neu");

            // What a locked device does with n1, whose key it lacks, and what unlocking does once
            // the key arrives: the row parks or opens, and the outbox replays on it.
            const n1 = (opens: boolean) =>
              sql.withTransaction(
                Effect.gen(function* () {
                  if (opens) {
                    yield* sql`
                      insert into base_row (space, tbl, id, version, data)
                      values ('nb-lena', 'Note', 'n1', 1, '{"title":"Geheimnis 4711"}')
                    `;
                    yield* sql`
                      update sync_sealed_row set tbl = 'Note', envelope = null, ct = null
                      where id = 'n1'
                    `;
                  } else {
                    yield* sql`delete from base_row where tbl = 'Note' and id = 'n1'`;
                    yield* sql`
                      update sync_sealed_row set tbl = null, envelope = ${envelope}, ct = ${write.ct}
                      where id = 'n1'
                    `;
                  }

                  yield* Rebase.replay(Notes.schema, Devices.actor);
                }),
              );

            yield* n1(false);

            const server = Scripted.scripted({
              push: [Scripted.applyAll],
              pull: [Scripted.page({ spaces: notebook(3, 0), lastMutationId: 3 })],
            });

            // The push holds while it seals n2. Meanwhile n1 opens, as when the user unlocks then,
            // and runs until it is done or waits for the push.
            yield* gate.arm;
            const round = yield* Effect.forkChild(replicate(server.remote));
            yield* gate.reached;

            const opening = yield* Effect.forkChild(
              Effect.andThen(Effect.sleep("1 second"), n1(true)),
            );

            yield* TestClock.adjust("1 second");
            yield* gate.release;
            yield* Fiber.join(round);
            yield* Fiber.join(opening);

            const renamed = server.pushes[0]?.commands.find((command) => command.mutationId === 3);

            // The push read the rename refused and sends it without rows, so it settles refused.
            expect(
              {
                writes: renamed?._tag === "Seal" ? renamed.writes.length : null,
                refused: (yield* Outbox.rejected).map(
                  (each) => `${each.mutationId} ${each.reason._tag}`,
                ),
              },
              driver,
            ).toEqual({ writes: 0, refused: ["3 Tx.RowMissing"] });
          }),
          a,
        );
      }).pipe(Effect.scoped),
    ),
  );

  it.effect("a row too large for the server never enters the outbox", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const a = yield* Layer.build(device(driver, "a"));

        const refusal = yield* Effect.provide(
          Effect.gen(function* () {
            yield* Devices.space("nb-lena", "notebook", "owner");

            return yield* Effect.match(create("n1", "x".repeat(70_000)), {
              onFailure: (error) => error._tag,
              onSuccess: () => "queued",
            });
          }),
          a,
        );

        expect(refusal, driver).toBe("Sync.TooLarge");
      }).pipe(Effect.scoped),
    ),
  );

  it.effect("a pin under a note's id never enters the outbox, the note sent or waiting", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const a = yield* Layer.build(device(driver, "a"));

        const refused = yield* Effect.provide(
          Effect.gen(function* () {
            yield* established;
            yield* create("n2", "Wartet");
            const sent = yield* Effect.flip(pin("n1", "Oben"));
            const waiting = yield* Effect.flip(pin("n2", "Oben"));
            yield* pin("p1", "Oben");

            return { sent, waiting, pins: yield* pins, waits: (yield* Outbox.pending).length };
          }),
          a,
        );

        expect(refused, driver).toEqual({
          sent: takenBy("n1", "Note"),
          waiting: takenBy("n2", "Note"),
          pins: [{ space: "nb-lena", id: "p1", title: "Oben" }],
          waits: 2,
        });
      }).pipe(Effect.scoped),
    ),
  );

  it.effect("unlocking opens what waited, and lets sealed commands go", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const a = yield* Layer.build(device(driver, "a"));
        const c = yield* Layer.build(device(driver, "c", false));
        const { ops } = yield* Effect.provide(established, a);

        yield* Effect.provide(
          Effect.gen(function* () {
            yield* replicate(
              Scripted.scripted({
                pull: [
                  Scripted.page({
                    spaces: notebook(1, 0),
                    patches: [{ space: "nb-lena", reset: true, to: 1, ops }],
                  }),
                ],
              }).remote,
            );

            expect(yield* notes, driver).toEqual([]);
            yield* create("n2", "Bio");

            const locked = Scripted.scripted({ pull: [Scripted.page({ spaces: notebook(1, 0) })] });
            expect(yield* replicate(locked.remote), driver).toBe("retry");
            expect(locked.pushes, driver).toEqual([]);

            yield* unlockWith(Devices.rootKey, 0);
            expect(
              (yield* notes).map((note) => note.id),
              driver,
            ).toEqual(["n1", "n2"]);

            const open = Scripted.scripted({
              push: [Scripted.applyAll],
              pull: [Scripted.page({ spaces: notebook(2, 0), lastMutationId: 1 })],
            });

            yield* replicate(open.remote);
            expect(Option.isSome(sealOf(open.pushes[0])), driver).toBe(true);
          }),
          c,
        );
      }).pipe(Effect.scoped),
    ),
  );

  it.effect(
    "a device behind the account's generation fetches its own seal, and the box opens",
    () =>
      onEachDriver((driver) =>
        Effect.gen(function* () {
          const wrapper = { id: "w-a", kind: "device", place: "", credentialId: "" } as const;

          // Lena's generations 1 and 2, and device A's wrapper, endorsed again by generation 2.
          const keys1 = yield* AccountKey.derive(Redacted.make(bytes(1)), Devices.actor, 1);
          const record1 = yield* AccountKey.record(keys1, "first");
          const keys2 = yield* AccountKey.derive(Redacted.make(bytes(2)), Devices.actor, 2);
          const record2 = yield* AccountKey.record(keys2, { keys: keys1, record: record1 });
          const { statement } = yield* Wrapper.create(wrapper, Redacted.make(bytes(9)), keys1);
          const kept = yield* Wrapper.reendorse(statement, record1, keys2);
          const renewal = yield* Wrapper.seal(kept, keys2);

          // Device B renewed to generation 2 and opened epoch 1 with a box and a row.
          const epochKey = yield* SpaceKey.generate;
          const box = yield* SpaceKey.box("nb-lena", [{ epoch: 1, key: epochKey }], record2, keys2);

          const row = yield* SealedRow.seal(
            { space: "nb-lena", id: "n1", table: "Note", json: '{"title":"Erneuert"}' },
            Devices.actor,
            1,
            epochKey,
          );

          const ops = [yield* boxOp(box, 1), yield* rowOp("n1", row, 1)];

          let served = Option.none<Keyring.OwnSeal>();

          const a = yield* Layer.build(
            SyncClient.layer(Notes.schema, { ownSeal: Effect.sync(() => served) }).pipe(
              Layer.provideMerge(
                Layer.mergeAll(
                  Devices.session,
                  Devices.secrets,
                  TestCrypto.layer("a"),
                  Devices.disconnected,
                ),
              ),
              Layer.provideMerge(Devices.database(driver)),
            ),
          );

          yield* Effect.provide(
            Effect.gen(function* () {
              const sql = yield* SqlClient.SqlClient;
              yield* (yield* Ports.DeviceSecrets).set("device-seed", bytes(9));
              yield* unlockWith(bytes(1), 1);

              yield* replicate(
                Scripted.scripted({
                  pull: [
                    Scripted.page({
                      spaces: notebook(1, 1),
                      patches: [{ space: "nb-lena", reset: true, to: 1, ops }],
                    }),
                  ],
                }).remote,
              );

              // A refuses the box of a generation it doesn't hold, keeps it, and the row waits.
              const behind = Effect.map(
                Effect.flatMap(SyncClient.Service, (sync) => sync.status.get),
                (status) => status.behind,
              );

              expect(yield* notes, driver).toEqual([]);
              expect(yield* behind, driver).toBe(true);
              expect(
                yield* sql`select id from base_row where tbl = ${Protocol.keyBoxTable}`,
                driver,
              ).toHaveLength(1);

              served = Option.some({
                seal: renewal,
                records: [record1, record2],
                kept: [{ generation: 2, operation: { renewal: "to generation 2" } }],
              });

              yield* replicate(
                Scripted.scripted({ pull: [Scripted.page({ spaces: notebook(1, 1) })] }).remote,
              );

              expect(yield* notes, driver).toEqual([
                { space: "nb-lena", id: "n1", title: "Erneuert", done: null, signed: null },
              ]);
              expect(yield* behind, driver).toBe(false);

              // The renewal came with the seal. The next one the server hands out is asked for once,
              // and again after a start the server didn't answer.
              const sync = yield* SyncClient.Service;
              const picked = yield* sync.toResend(1);

              const serve = (generation: number) =>
                Effect.sync(() => {
                  served = Option.map(served, (own) => ({
                    ...own,
                    kept: [{ generation, operation: { renewal: `to generation ${generation}` } }],
                  }));
                });

              const answer = served;
              served = Option.none();
              yield* sync.keepServed;
              served = answer;
              yield* serve(3);
              yield* sync.keepServed;
              yield* serve(4);
              yield* sync.keepServed;

              expect(
                [picked, yield* sync.toResend(1)].map((all) => all.map((each) => each.generation)),
                driver,
              ).toEqual([[2], [2, 3]]);
            }),
            a,
          );
        }).pipe(Effect.provide(TestCrypto.layer("renewal")), Effect.scoped),
      ),
  );

  it.effect("a device's own epoch-0 key seals nothing once the server lists another epoch 0", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const b = yield* Layer.build(device(driver, "b"));

        // Device A, at generation 1, opened epoch 0 first. B holds generation 0.
        const keys1 = yield* AccountKey.derive(Redacted.make(bytes(1)), Devices.actor, 1);
        const record1 = yield* AccountKey.record(keys1, "first");
        const epochKey = yield* SpaceKey.generate;
        const box = yield* SpaceKey.box("nb-lena", [{ epoch: 0, key: epochKey }], record1, keys1);

        const row = yield* SealedRow.seal(
          { space: "nb-lena", id: "from-a", table: "Note", json: '{"title":"A"}' },
          Devices.actor,
          0,
          epochKey,
        );

        const ops = [yield* boxOp(box, 1), yield* rowOp("from-a", row, 1)];

        yield* Effect.provide(
          Effect.gen(function* () {
            yield* Devices.space("nb-lena", "notebook", "owner");
            yield* create("from-b", "B");

            const server = Scripted.scripted({
              push: [staleFirst, Scripted.applyAll],
              pull: [
                Scripted.page({
                  spaces: notebook(1, 0),
                  patches: [{ space: "nb-lena", reset: true, to: 1, ops }],
                  lastMutationId: 0,
                }),
                Scripted.page({ spaces: notebook(1, 0) }),
              ],
            });

            yield* replicate(server.remote);

            // B can't open A's box, so `from-b` waits instead of leaving under B's own key.
            expect(server.pushes, driver).toHaveLength(1);
          }),
          b,
        );
      }).pipe(Effect.provide(TestCrypto.layer("race")), Effect.scoped),
    ),
  );

  it.effect(
    "a write over a row this build can't open is refused instead of claiming its version",
    () =>
      onEachDriver((driver) =>
        Effect.gen(function* () {
          const a = yield* Layer.build(device(driver, "a"));
          const b = yield* Layer.build(device(driver, "b"));
          const { ops } = yield* Effect.provide(established, a);
          const [box, row] = ops;

          if (box === undefined || row?.row._tag !== "Sealed") return yield* Effect.die("No ops");

          // n1 and n2 in a format newer than this build.
          const sealed = row.row;

          const newer = (id: string) => ({
            ...row,
            id,
            row: Protocol.Sealed.make({
              envelope: { ...Object(sealed.envelope), format: 2 },
              ct: sealed.ct,
            }),
          });

          yield* Effect.provide(
            Effect.gen(function* () {
              yield* Devices.space("nb-lena", "notebook", "owner");
              yield* create("n2", "Vorher");

              // The server holds n2 already, so it answers the create `Stale`.
              const server = Scripted.scripted({
                push: [staleFirst, Scripted.retryFirst],
                pull: [
                  Scripted.page({
                    spaces: notebook(1, 0),
                    patches: [
                      {
                        space: "nb-lena",
                        reset: true,
                        to: 1,
                        ops: [box, newer("n1"), newer("n2")],
                      },
                    ],
                    lastMutationId: 0,
                  }),
                  Scripted.page({ spaces: notebook(1, 0) }),
                ],
              });

              yield* replicate(server.remote);

              const refusal = yield* Effect.match(create("n1", "Neu"), {
                onFailure: (error) => error._tag,
                onSuccess: () => "queued",
              });

              expect(refusal, driver).toBe("SyncClient.Unreadable");
              expect(
                (yield* Outbox.pending).map((command) => command.failure?._tag),
                driver,
              ).toEqual(["SyncClient.Unreadable"]);
              expect(
                Option.map(sealOf(server.pushes[1]), (seal) => seal.writes),
                driver,
              ).toEqual(Option.some([]));
            }),
            b,
          );
        }).pipe(Effect.scoped),
      ),
  );

  it.effect("a sealed command whose answer was lost goes out again byte for byte", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const a = yield* Layer.build(device(driver, "a"));

        yield* Effect.provide(
          Effect.gen(function* () {
            yield* Devices.space("nb-lena", "notebook", "owner");
            yield* create("n1", "Mathe");

            const server = Scripted.scripted({
              push: [lost, Scripted.applyAll],
              pull: [Scripted.page({ spaces: notebook(1, 0), lastMutationId: 1 })],
            });

            yield* Effect.exit(replicate(server.remote));
            yield* replicate(server.remote);

            const [first, again] = server.pushes;

            if (first === undefined || again === undefined) return yield* Effect.die("No resend");
            expect(yield* encodePush(again), driver).toBe(yield* encodePush(first));
          }),
          a,
        );
      }).pipe(Effect.scoped),
    ),
  );

  it.effect("a resent command keeps the outcome it went out with, and settles as applied", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        const server = Scripted.scripted({
          push: [lost, Scripted.applyAll],
          pull: [Scripted.page({ spaces: notebook(4, 0), lastMutationId: 2 })],
        });

        // Lena writes n2, and the answer to its push is lost.
        const others = yield* Effect.scoped(
          Effect.provide(
            Effect.gen(function* () {
              yield* established;
              yield* create("n2", "Bio");
              yield* Effect.exit(replicate(server.remote));
              const key = yield* Keyring.spaceKey("nb-lena", 0);

              if (Option.isNone(key)) return yield* Effect.die("No space key");

              return yield* Effect.forEach(
                ["n3", "n4"],
                (id) =>
                  SealedRow.seal(
                    { space: "nb-lena", id, table: "Note", json: '{"title":"Andere"}' },
                    Devices.actor,
                    0,
                    key.value,
                  ),
                { concurrency: 1 },
              );
            }),
            engine("a"),
          ),
        );

        // Two notes of Lena's other device, which an older build parked.
        for (const [index, sealed] of others.entries()) {
          const envelope = yield* encodeJson(yield* encodeEnvelope(sealed.envelope));

          yield* sql`
            insert into sync_sealed_row (space, id, version, tbl, envelope, ct)
            values ('nb-lena', ${`n${index + 3}`}, ${index + 2}, null, ${envelope}, ${sealed.ct})
          `;
        }

        yield* sql`update sync_meta set opened_with = 'an older build'`;

        // The next start opens them, so n2 would now be one note too many. It went out before.
        yield* Effect.scoped(Effect.provide(replicate(server.remote), engine("a")));

        const [first, again] = server.pushes;

        if (first === undefined || again === undefined) return yield* Effect.die("No resend");
        expect(yield* encodePush(again), driver).toBe(yield* encodePush(first));
        expect(yield* Outbox.rejected, driver).toEqual([]);
      }).pipe(Effect.provide(Devices.database(driver))),
    ),
  );

  it.effect("a build that opens other formats opens the parked rows at start", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const { seal } = yield* Effect.scoped(Effect.provide(established, engine("a")));
        const [write] = seal.writes;

        if (write === undefined || write.ct === null) return yield* Effect.die("No write");
        const sql = yield* SqlClient.SqlClient;
        const envelope = yield* encodeJson(yield* encodeEnvelope(write.envelope));

        // An older build parked n1, which this one can open.
        yield* sql`delete from base_row where tbl = 'Note'`;
        yield* sql`
          update sync_sealed_row set tbl = null, envelope = ${envelope}, ct = ${write.ct}
          where id = 'n1'
        `;
        yield* sql`update sync_meta set opened_with = 'an older build'`;

        const opened = yield* Effect.scoped(Effect.provide(notes, engine("a")));

        expect(
          opened.map((note) => note.title),
          driver,
        ).toEqual(["Geheimnis 4711"]);
      }).pipe(Effect.provide(Devices.database(driver))),
    ),
  );

  it.effect("a sealed command queued before drafts existed gets them before its first push", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        yield* Effect.scoped(
          Effect.provide(
            Effect.gen(function* () {
              yield* Devices.space("nb-lena", "notebook", "owner");
              yield* create("n1", "Mathe");
            }),
            engine("a"),
          ),
        );

        // The outbox as a build without drafts left it, on a device that pulled before.
        yield* sql`update sync_outbox set writes = null`;
        yield* sql`update sync_space set version = 1, synced_at = 0`;

        const server = Scripted.scripted({
          push: [Scripted.applyAll],
          pull: [Scripted.page({ spaces: notebook(1, 0), lastMutationId: 1 })],
        });

        yield* Effect.scoped(Effect.provide(replicate(server.remote), engine("a")));

        expect(
          Option.map(sealOf(server.pushes[0]), (each) => each.writes.map((write) => write.id)),
          driver,
        ).toEqual(Option.some(["n1"]));
      }).pipe(Effect.provide(Devices.database(driver))),
    ),
  );

  it.effect("notes behind a `Stale` seal again, under the key the server's epoch has", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const b = yield* Layer.build(device(driver, "b"));

        // Device A, at the same generation, opened epoch 0 first.
        const keys0 = yield* AccountKey.derive(Redacted.make(Devices.rootKey), Devices.actor, 0);
        const record0 = yield* AccountKey.record(keys0, "first");
        const epochKey = yield* SpaceKey.generate;
        const box = yield* SpaceKey.box("nb-lena", [{ epoch: 0, key: epochKey }], record0, keys0);

        yield* Effect.provide(
          Effect.gen(function* () {
            yield* Devices.space("nb-lena", "notebook", "owner");
            yield* create("n1", "Erste");
            yield* create("n2", "Zweite");

            const server = Scripted.scripted({
              push: [staleFirst, Scripted.applyAll],
              pull: [
                Scripted.page({
                  spaces: notebook(1, 0),
                  patches: [{ space: "nb-lena", reset: true, to: 1, ops: [yield* boxOp(box, 1)] }],
                  lastMutationId: 0,
                }),
                Scripted.page({ spaces: notebook(3, 0), lastMutationId: 2 }),
              ],
            });

            yield* replicate(server.remote);

            expect(
              Option.isSome(yield* openPushed(server.pushes[1]?.commands ?? [], "n2", epochKey)),
              driver,
            ).toBe(true);
          }),
          b,
        );
      }).pipe(Effect.provide(TestCrypto.layer("behind")), Effect.scoped),
    ),
  );

  it.effect("new notes wait while the server lists an older key epoch than the device holds", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const a = yield* Layer.build(device(driver, "a"));

        // A renewal at this generation opened epoch 1, and its box carries epoch 0 too.
        const keys0 = yield* AccountKey.derive(Redacted.make(Devices.rootKey), Devices.actor, 0);
        const record0 = yield* AccountKey.record(keys0, "first");
        const epoch0 = yield* SpaceKey.generate;
        const epoch1 = yield* SpaceKey.generate;

        const box = yield* SpaceKey.box(
          "nb-lena",
          [
            { epoch: 1, key: epoch1 },
            { epoch: 0, key: epoch0 },
          ],
          record0,
          keys0,
        );

        yield* Effect.provide(
          Effect.gen(function* () {
            const sync = yield* SyncClient.Service;
            const held = Effect.map(sync.status.get, (status) => status.held);
            yield* Devices.space("nb-lena", "notebook", "owner");

            // Then the server lists epoch 0 again, whose key a lost phone holds, and later 1.
            const server = Scripted.scripted({
              push: [Scripted.applyAll],
              pull: [
                Scripted.page({
                  spaces: notebook(1, 1),
                  patches: [{ space: "nb-lena", reset: true, to: 1, ops: [yield* boxOp(box, 1)] }],
                  lastMutationId: 0,
                }),
                Scripted.page({ spaces: notebook(1, 0), lastMutationId: 0 }),
                Scripted.page({ spaces: notebook(1, 0), lastMutationId: 0 }),
                Scripted.page({ spaces: notebook(1, 1), lastMutationId: 0 }),
                Scripted.page({ spaces: notebook(2, 1), lastMutationId: 1 }),
              ],
            });

            yield* replicate(server.remote);
            yield* replicate(server.remote);
            yield* create("n1", "Mathe");

            expect(yield* replicate(server.remote), driver).toBe("retry");
            expect(server.pushes, driver).toEqual([]);
            expect(yield* held, driver).toEqual(Option.some("old-epoch"));

            // The round that brings epoch 1 back sends too.
            expect(yield* replicate(server.remote), driver).toBe("idle");
            expect(server.pushes, driver).toHaveLength(1);

            expect(
              Option.isSome(yield* openPushed(server.pushes[0]?.commands ?? [], "n1", epoch1)),
              driver,
            ).toBe(true);
            expect(yield* held, driver).toEqual(Option.none());
          }),
          a,
        );
      }).pipe(Effect.provide(TestCrypto.layer("old-epoch")), Effect.scoped),
    ),
  );

  // A restore lists epoch 0 again, whose key a lost phone may hold. The app tells the student to
  // open the other device then, so a photo that still uploads mustn't hide it, nor keep it up after.
  it.effect.each(["photo", "key"] as const)(
    "a photo uploads while its notebook's key is taken back, and the %s comes last",
    (last) =>
      onEachDriver((driver) =>
        Effect.gen(function* () {
          const a = yield* Layer.build(device(driver, "a"));
          const { box, epoch1 } = yield* renewedBox;

          yield* Effect.provide(
            Effect.gen(function* () {
              const sync = yield* SyncClient.Service;
              const held = Effect.map(sync.status.get, (status) => status.held);
              yield* Devices.space("nb-lena", "notebook", "owner");
              const first = [{ space: "nb-lena", reset: true, to: 1, ops: [yield* boxOp(box, 1)] }];
              let epoch = 1;

              const listed: Scripted.PullAnswer = (request) =>
                Scripted.page({
                  spaces: notebook(1, epoch),
                  lastMutationId: server.pushes.length === 0 ? 0 : 2,
                })(request);

              const server = Scripted.scripted({
                push: [Scripted.applyAll],
                pull: [
                  Scripted.page({ spaces: notebook(1, 1), patches: first, lastMutationId: 0 }),
                  ...Array.from({ length: 12 }, () => listed),
                ],
              });

              const round = Effect.all([replicate(server.remote), held], { concurrency: 1 });

              yield* replicate(server.remote);
              const hash = yield* photograph("n1");
              yield* create("n2", "Dahinter");

              const uploaded = BlobCache.uploaded(hash);
              const relisted = Effect.sync(() => void (epoch = 1));

              // The pull of this very round takes the key back.
              epoch = 0;
              const takenBack = yield* round;
              yield* last === "key" ? uploaded : relisted;
              const halfway = yield* round;
              const before = server.pushes.length;
              yield* last === "key" ? relisted : uploaded;
              const done = yield* round;
              const commands = server.pushes[0]?.commands ?? [];

              expect(
                {
                  takenBack,
                  halfway,
                  before,
                  done,
                  pushes: server.pushes.map(Scripted.ids),
                  opens: [
                    Option.isSome(yield* openPushed(commands, "n1", epoch1)),
                    Option.isSome(yield* openPushed(commands, "n2", epoch1)),
                  ],
                },
                driver,
              ).toEqual({
                takenBack: ["retry", Option.some("old-epoch")],
                halfway:
                  last === "key" ? ["retry", Option.some("old-epoch")] : ["idle", Option.none()],
                before: 0,
                done: ["idle", Option.none()],
                pushes: [[1, 2]],
                opens: [true, true],
              });
            }),
            a,
          );
        }).pipe(Effect.provide(TestCrypto.layer("photo-old-epoch")), Effect.scoped),
      ),
  );

  it.effect("a photo the server lacks goes up again, and its row goes under the renewed key", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const a = yield* Layer.build(device(driver, "a"));
        const { before, box, epoch1 } = yield* renewedBox;

        yield* Effect.provide(
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            yield* Devices.space("nb-lena", "notebook", "owner");
            const hash = yield* photograph("n1");
            yield* create("n2", "Dahinter");

            const uploaded = Effect.orDie(
              Effect.provideService(BlobCache.uploaded(hash), SqlClient.SqlClient, sql),
            );

            const listing = (each: SpaceKey.KeyBox, to: number, reset: boolean) =>
              Effect.map(boxOp(each, to), (op) => [{ space: "nb-lena", reset, to, ops: [op] }]);

            const server = Scripted.scripted({
              push: [
                stopFirst((mutationId) =>
                  Protocol.BlobsMissing.make({ mutationId, hashes: [hash] }),
                ),
                Scripted.applyAll,
              ],
              pull: [
                Scripted.page({
                  spaces: notebook(1, 0),
                  patches: yield* listing(before, 1, true),
                  lastMutationId: 0,
                }),
                // Another device renews the key while the photo goes up again, and the connection
                // drops after the page that says so.
                Scripted.page({
                  spaces: notebook(2, 1),
                  patches: yield* listing(box, 2, false),
                  more: true,
                }),
                () => Effect.fail(Replication.Disconnected.make()),
                Scripted.page({ spaces: notebook(3, 1), lastMutationId: 2 }),
              ],
            });

            // The first round only brings the key. In the second the device takes the photo for
            // uploaded, as before a restore, and seals both rows under epoch 0.
            const waiting = yield* replicate(server.remote);
            yield* uploaded;
            yield* Effect.flip(replicate(server.remote));
            yield* uploaded;
            const done = yield* replicate(server.remote);
            const commands = server.pushes[1]?.commands ?? [];

            expect(
              {
                waiting,
                done,
                pushes: server.pushes.map(Scripted.ids),
                opens: [
                  Option.isSome(yield* openPushed(commands, "n1", epoch1)),
                  Option.isSome(yield* openPushed(commands, "n2", epoch1)),
                ],
              },
              driver,
            ).toEqual({
              waiting: "idle",
              done: "idle",
              pushes: [
                [1, 2],
                [1, 2],
              ],
              opens: [true, true],
            });
          }),
          a,
        );
      }).pipe(Effect.provide(TestCrypto.layer("photo-renewed")), Effect.scoped),
    ),
  );

  it.effect("a photo that is up before its round ends goes in that round, under the new key", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const a = yield* Layer.build(device(driver, "a"));
        const { box, epoch1 } = yield* renewedBox;

        yield* Effect.provide(
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            yield* Devices.space("nb-lena", "notebook", "owner");
            const hash = yield* photograph("n1");
            const patches = [{ space: "nb-lena", reset: true, to: 1, ops: [yield* boxOp(box, 1)] }];

            const server = Scripted.scripted({
              push: [Scripted.applyAll],
              pull: [
                (request) =>
                  BlobCache.uploaded(hash).pipe(
                    Effect.provideService(SqlClient.SqlClient, sql),
                    Effect.orDie,
                    Effect.andThen(
                      Scripted.page({ spaces: notebook(1, 1), patches, lastMutationId: 0 })(
                        request,
                      ),
                    ),
                  ),
                Scripted.page({ spaces: notebook(2, 1), lastMutationId: 1 }),
              ],
            });

            const outcome = yield* replicate(server.remote);
            const [push] = server.pushes;
            const opened = yield* openPushed(push?.commands ?? [], "n1", epoch1);
            expect([outcome, Option.isSome(opened)], driver).toEqual(["idle", true]);
          }),
          a,
        );
      }).pipe(Effect.provide(TestCrypto.layer("photo-same-round")), Effect.scoped),
    ),
  );

  it.effect("a photo's entry that gets its verdict from the pull only waits for the upload", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const a = yield* Layer.build(device(driver, "a"));

        yield* Effect.provide(
          Effect.gen(function* () {
            const sync = yield* SyncClient.Service;
            const sql = yield* SqlClient.SqlClient;
            const held = Effect.map(sync.status.get, (status) => status.held);
            const listed = { spaces: notebook(1, null), lastMutationId: 0 };
            const snapshot = [{ space: "nb-lena", reset: true, to: 1, ops: [] }];
            yield* Devices.space("nb-lena", "notebook", "owner");

            const server = Scripted.scripted({
              push: [Scripted.applyAll],
              pull: [
                Scripted.page({ ...listed, patches: snapshot }),
                Scripted.page(listed),
                // The space comes whole again, which runs the entry.
                Scripted.page({ ...listed, patches: snapshot }),
                Scripted.page(listed),
                Scripted.page({ spaces: notebook(2, null), lastMutationId: 1 }),
              ],
            });

            const round = Effect.all([replicate(server.remote), held], { concurrency: 1 });

            yield* replicate(server.remote);
            const hash = yield* photograph("n1");
            // As a build without drafts queued it.
            yield* sql`update sync_outbox set writes = null`;
            const without = yield* round;
            const waiting = yield* round;
            const before = server.pushes.length;
            yield* BlobCache.uploaded(hash);

            expect({ without, waiting, before, done: yield* round }, driver).toEqual({
              without: ["retry", Option.some("no-verdict")],
              waiting: ["idle", Option.none()],
              before: 0,
              done: ["idle", Option.none()],
            });
          }),
          a,
        );
      }).pipe(Effect.provide(TestCrypto.layer("photo-verdict")), Effect.scoped),
    ),
  );

  it.effect("a server restored while a photo uploads is pulled before the round ends", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const a = yield* Layer.build(device(driver, "a"));

        yield* Effect.provide(
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            yield* Devices.space("nb-lena", "notebook", "owner");
            const hash = yield* photograph("n1");

            const server = Scripted.scripted({
              push: [
                () => Protocol.EpochChanged.make({ syncEpoch: "restored", lastMutationId: 0 }),
                stopFirst((mutationId) =>
                  Protocol.BlobsMissing.make({ mutationId, hashes: [hash] }),
                ),
              ],
              pull: [
                // The photo is up as this pull ends, and then the server is restored.
                (request) =>
                  BlobCache.uploaded(hash).pipe(
                    Effect.provideService(SqlClient.SqlClient, sql),
                    Effect.orDie,
                    Effect.andThen(
                      Scripted.page({ spaces: notebook(1, null), lastMutationId: 0 })(request),
                    ),
                  ),
                Scripted.page({ spaces: notebook(1, null), lastMutationId: 0 }),
              ],
            });

            expect(
              [yield* replicate(server.remote), server.pushes.length, server.pulls.length],
              driver,
            ).toEqual(["idle", 2, 2]);
          }),
          a,
        );
      }).pipe(Effect.provide(TestCrypto.layer("photo-restored")), Effect.scoped),
    ),
  );

  it.effect("the entries behind a photo the server lacks run again on the newest rows", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const a = yield* Layer.build(device(driver, "a"));

        yield* Effect.provide(
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            yield* Devices.space("nb-lena", "notebook", "owner");
            yield* replicate(
              Scripted.scripted({
                pull: [
                  Scripted.page({
                    spaces: notebook(1, null),
                    patches: [{ space: "nb-lena", reset: true, to: 1, ops: [] }],
                    lastMutationId: 0,
                  }),
                ],
              }).remote,
            );
            yield* Devices.baseRow("nb-lena", "Note", "n2", `{"title":"Alt"}`);
            yield* sql`
              insert into sync_sealed_row (space, id, version, tbl) values ('nb-lena', 'n2', 1, 'Note')
            `;
            const hash = yield* photograph("n1");
            yield* rename("n2", "Neu");
            yield* BlobCache.uploaded(hash);

            const server = Scripted.scripted({
              push: [
                () => Effect.fail(Replication.Disconnected.make()),
                stopFirst((mutationId) =>
                  Protocol.BlobsMissing.make({ mutationId, hashes: [hash] }),
                ),
              ],
              pull: [Scripted.page({ spaces: notebook(1, null), lastMutationId: 0 })],
            });

            // Both went out sealed. Then a pull that broke off brought n2 as another device left it,
            // and its replay left alone what was sent.
            yield* Effect.flip(replicate(server.remote));
            yield* sql`update base_row set data = '{"done":true,"title":"Alt"}' where id = 'n2'`;
            yield* sql`update sync_sealed_row set version = 2 where id = 'n2'`;

            const outcome = yield* replicate(server.remote);
            const [, behind] = yield* Outbox.pending;

            expect(
              [outcome, behind?.writes?.map(({ base, data }) => ({ base, data }))],
              driver,
            ).toEqual([
              "idle",
              [
                {
                  base: Command.AtVersion.make({ version: 2 }),
                  data: '{"done":true,"title":"Neu"}',
                },
              ],
            ]);
          }),
          a,
        );
      }).pipe(Effect.provide(TestCrypto.layer("photo-behind")), Effect.scoped),
    ),
  );

  // A copy of the device's database sent two other commands under these ids, so the device compares
  // the note again and again until its photo is up. Then both move to a client id of their own.
  it.effect("a photo that uploads behind a command another copy sent ends the round", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const a = yield* Layer.build(device(driver, "a"));

        yield* Effect.provide(
          Effect.gen(function* () {
            yield* Devices.space("nb-lena", "notebook", "owner");
            yield* create("n1", "Davor");
            const hash = yield* photograph("n2");
            const { clientId } = yield* Outbox.meta;
            const server = Scripted.logged();

            for (const mutationId of [1, 2]) {
              const at = DateTime.makeUnsafe(0);

              server.hold(clientId, {
                command: Command.Seal.make({ mutationId, at, writes: [], boxes: [], links: [] }),
                outcome: Protocol.Applied.make({ mutationId }),
              });
            }

            const waiting = yield* replicate(server.remote);
            const compared = server.pushes.length;
            yield* BlobCache.uploaded(hash);
            const done = yield* replicate(server.remote);

            expect(
              {
                waiting,
                compared,
                done,
                moved: server.pushes.at(-1)?.clientId !== clientId,
                ids: Scripted.ids(server.pushes.at(-1)),
                pending: (yield* Outbox.pending).length,
              },
              driver,
            ).toEqual({
              waiting: "idle",
              compared: 4,
              done: "idle",
              moved: true,
              ids: [1, 2],
              pending: 0,
            });
          }),
          a,
        );
      }).pipe(Effect.provide(TestCrypto.layer("photo-copy")), Effect.scoped),
    ),
  );

  it.effect("after its own renewal, a device seals nothing under the old epoch again", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const a = yield* Layer.build(device(driver, "a"));
        const keys0 = yield* AccountKey.derive(Redacted.make(Devices.rootKey), Devices.actor, 0);
        const record0 = yield* AccountKey.record(keys0, "first");
        const epoch0 = yield* SpaceKey.generate;
        const box0 = yield* SpaceKey.box("nb-lena", [{ epoch: 0, key: epoch0 }], record0, keys0);
        const keys1 = yield* AccountKey.generate(Devices.actor, 1);
        const record1 = yield* AccountKey.record(keys1, { keys: keys0, record: record0 });
        let renewed = Option.none<SpaceKey.KeyBox>();

        yield* Effect.provide(
          Effect.gen(function* () {
            const sync = yield* SyncClient.Service;
            const held = Effect.map(sync.status.get, (status) => status.held);
            yield* Devices.space("nb-lena", "notebook", "owner");

            // The server takes the renewal and sends its box back, and later lists epoch 0 again.
            const server = Scripted.scripted({
              push: [Scripted.applyAll],
              pull: [
                Scripted.page({
                  spaces: notebook(1, 0),
                  patches: [{ space: "nb-lena", reset: true, to: 1, ops: [yield* boxOp(box0, 1)] }],
                  lastMutationId: 0,
                }),
                (request) =>
                  Effect.gen(function* () {
                    if (Option.isNone(renewed)) return yield* Effect.die("No renewal yet");
                    const ops = [yield* Effect.orDie(boxOp(renewed.value, 2))];

                    return yield* Scripted.page({
                      spaces: notebook(2, 1),
                      patches: [{ space: "nb-lena", reset: false, to: 2, ops }],
                      lastMutationId: 0,
                    })(request);
                  }),
                Scripted.page({ spaces: notebook(3, 1), lastMutationId: 1 }),
                Scripted.page({ spaces: notebook(3, 0), lastMutationId: 1 }),
                Scripted.page({ spaces: notebook(3, 0), lastMutationId: 1 }),
              ],
            });

            yield* replicate(server.remote);

            // As `NotebookKeys.renew` does once the server took the renewal.
            const renewal = yield* sync.renewal(keys1, record1);

            if (Option.isNone(renewal)) return yield* Effect.die("No boxes");
            const { boxes } = renewal.value;
            yield* sync.opened(boxes, keys1, record1);
            yield* sync.unlock(keys1, [record0, record1]);
            const [box1] = boxes;

            if (box1 === undefined) return yield* Effect.die("No box");
            renewed = Option.some(box1);
            const [epoch1] = yield* SpaceKey.openBox(box1, "nb-lena", keys1, record1);

            // n0 waits for the pull that lists the renewal's box, and goes in the same round.
            yield* create("n0", "Gleich danach");
            expect(yield* replicate(server.remote), driver).toBe("idle");
            yield* replicate(server.remote);
            yield* create("n1", "Später");

            expect(yield* replicate(server.remote), driver).toBe("retry");
            expect(server.pushes, driver).toHaveLength(1);
            expect(yield* held, driver).toEqual(Option.some("old-epoch"));

            expect(
              Option.isSome(
                yield* openPushed(server.pushes[0]?.commands ?? [], "n0", epoch1?.key ?? epoch0),
              ),
              driver,
            ).toBe(true);
          }),
          a,
        );
      }).pipe(Effect.provide(TestCrypto.layer("own-renewal")), Effect.scoped),
    ),
  );

  // A restore of the server took back the box of epoch 1, and a renewal on the restored chain opened
  // epoch 1 again with a key this device can't open (M5.35 seed 38). Its own epoch-1 key seals
  // nothing from the snapshot's first page on, until the server lists its box again.
  it.effect("a key seals only while the server lists the box that delivered it", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const a = yield* Layer.build(device(driver, "a"));
        const keys0 = yield* AccountKey.derive(Redacted.make(Devices.rootKey), Devices.actor, 0);
        const record0 = yield* AccountKey.record(keys0, "first");
        const epoch0 = yield* SpaceKey.generate;
        const epoch1 = yield* SpaceKey.generate;

        const own = yield* SpaceKey.box(
          "nb-lena",
          [
            { epoch: 1, key: epoch1 },
            { epoch: 0, key: epoch0 },
          ],
          record0,
          keys0,
        );

        const fork = yield* AccountKey.derive(Redacted.make(bytes(66)), Devices.actor, 1);
        const forkRecord = yield* AccountKey.record(fork, { keys: keys0, record: record0 });

        const theirs = yield* SpaceKey.box(
          "nb-lena",
          [
            { epoch: 1, key: yield* SpaceKey.generate },
            { epoch: 0, key: epoch0 },
          ],
          forkRecord,
          fork,
        );

        const lost: Scripted.PullAnswer = () => Effect.fail(Replication.Disconnected.make());

        yield* Effect.provide(
          Effect.gen(function* () {
            const sync = yield* SyncClient.Service;
            const held = Effect.map(sync.status.get, (status) => status.held);
            yield* Devices.space("nb-lena", "notebook", "owner");

            const listing = (to: number, box: SpaceKey.KeyBox, reset: boolean) =>
              Effect.map(boxOp(box, to), (op) => ({ space: "nb-lena", reset, to, ops: [op] }));

            const server = Scripted.scripted({
              push: [Scripted.applyAll, Scripted.applyAll],
              pull: [
                Scripted.page({ spaces: notebook(1, 1), patches: [yield* listing(1, own, true)] }),
                Scripted.page({
                  spaces: notebook(2, 1),
                  patches: [{ space: "nb-lena", reset: false, to: 2, ops: [] }],
                  lastMutationId: 1,
                }),
                Scripted.page({
                  spaces: notebook(1, 1),
                  patches: [{ space: "nb-lena", reset: true, to: 1, ops: [] }],
                  more: true,
                }),
                lost,
                Scripted.page({
                  spaces: notebook(1, 1),
                  patches: [yield* listing(1, theirs, true)],
                }),
                Scripted.page({
                  spaces: notebook(2, 1),
                  patches: [yield* listing(2, own, false)],
                  lastMutationId: 1,
                }),
                Scripted.page({ spaces: notebook(3, 1), lastMutationId: 2 }),
              ],
            });

            yield* replicate(server.remote);
            yield* create("n1", "Vorher");
            yield* replicate(server.remote);

            // The restored server's snapshot begins, and the connection drops after its first page.
            // n2 waits while the box sits at version 0, and after the snapshot lists another box.
            yield* Effect.flip(replicate(server.remote));
            yield* create("n2", "Danach");
            const afterCut = yield* replicate(server.remote);
            const pushedBefore = server.pushes.length;
            const waitsFor = yield* held;

            // The server lists the device's box again, and n2 goes in the same round.
            const relisted = yield* replicate(server.remote);

            expect(
              {
                afterCut,
                pushedBefore,
                waitsFor,
                relisted,
                waitsStill: yield* held,
                pushes: server.pushes.length,
                sealedUnder: Option.isSome(
                  yield* openPushed(server.pushes[1]?.commands ?? [], "n2", epoch1),
                ),
              },
              driver,
            ).toEqual({
              afterCut: "retry",
              pushedBefore: 1,
              waitsFor: Option.some("key-missing"),
              relisted: "idle",
              waitsStill: Option.none(),
              pushes: 2,
              sealedUnder: true,
            });
          }),
          a,
        );
      }).pipe(Effect.provide(TestCrypto.layer("listed-box")), Effect.scoped),
    ),
  );

  it.effect("a notebook's first key, boxed under an older root key, seals nothing after it", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const a = yield* Layer.build(device(driver, "a"));
        const keys0 = yield* AccountKey.derive(Redacted.make(Devices.rootKey), Devices.actor, 0);
        const record0 = yield* AccountKey.record(keys0, "first");
        const keys1 = yield* AccountKey.generate(Devices.actor, 1);

        yield* Effect.provide(
          Effect.gen(function* () {
            const sync = yield* SyncClient.Service;
            yield* Devices.space("nb-lena", "notebook", "owner");
            yield* create("n1", "Vorher");

            // The server holds the first write back, as while a renewal is due, and keeps its box.
            const server = Scripted.scripted({
              push: [Scripted.retryFirst, Scripted.applyAll],
              pull: [
                Scripted.page({ spaces: notebook(0, null), lastMutationId: 0 }),
                Scripted.page({ spaces: notebook(1, 0), lastMutationId: 2 }),
              ],
            });

            yield* replicate(server.remote);

            const first = Option.flatMap(sealOf(server.pushes[0]), (seal) =>
              Option.fromNullishOr(seal.boxes[0]),
            );

            if (Option.isNone(first)) return yield* Effect.die("No box");
            const [kept] = yield* SpaceKey.openBox(first.value, "nb-lena", keys0, record0);
            yield* sync.unlock(keys1, []);
            yield* create("n2", "Danach");
            yield* replicate(server.remote);

            expect(server.pushes, driver).toHaveLength(2);
            expect(
              Option.isNone(
                yield* openPushed(
                  server.pushes[1]?.commands ?? [],
                  "n2",
                  kept?.key ?? keys0.rootKey,
                ),
              ),
              driver,
            ).toBe(true);
          }),
          a,
        );
      }).pipe(Effect.provide(TestCrypto.layer("first-key")), Effect.scoped),
    ),
  );

  it.effect("a rename behind a `Stale` seals again on the other device's newer row", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const a = yield* Layer.build(device(driver, "a"));

        yield* Effect.provide(
          Effect.gen(function* () {
            yield* established;
            yield* rename("n1", "X");
            yield* rename("n1", "Z");
            const key = yield* Keyring.spaceKey("nb-lena", 0);

            if (Option.isNone(key)) return yield* Effect.die("No space key");

            // Lena's other device marked n1 done, and the server holds that at version 2.
            const done = yield* SealedRow.seal(
              {
                space: "nb-lena",
                id: "n1",
                table: "Note",
                json: '{"done":true,"title":"Geheimnis 4711"}',
              },
              Devices.actor,
              0,
              key.value,
            );

            const server = Scripted.scripted({
              push: [staleFirst, Scripted.applyAll],
              pull: [
                Scripted.page({
                  spaces: notebook(2, 0),
                  patches: [
                    {
                      space: "nb-lena",
                      reset: false,
                      to: 2,
                      ops: [yield* rowOp("n1", done, 2)],
                    },
                  ],
                  lastMutationId: 1,
                }),
                Scripted.page({ spaces: notebook(4, 0), lastMutationId: 3 }),
              ],
            });

            yield* replicate(server.remote);

            const last = server.pushes[1]?.commands.at(-1);

            expect(last?.mutationId, driver).toBe(3);
            expect(
              yield* openPushed(last === undefined ? [] : [last], "n1", key.value),
              driver,
            ).toEqual(Option.some('{"done":true,"title":"Z"}'));
          }),
          a,
        );
      }).pipe(Effect.scoped),
    ),
  );

  it.effect("after a restore of the server, restored notes wait for its snapshot", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const a = yield* Layer.build(device(driver, "a"));

        yield* Effect.provide(
          Effect.gen(function* () {
            yield* established;

            // The server came back from a backup taken before n1, epoch 0 included.
            const server = Scripted.scripted({
              push: [Scripted.applyAll],
              pull: [
                () =>
                  Effect.fail(
                    Protocol.EpochChanged.make({ syncEpoch: "epoch-2", lastMutationId: 0 }),
                  ),
                Scripted.page({
                  syncEpoch: "epoch-2",
                  spaces: notebook(1, null),
                  patches: [{ space: "nb-lena", reset: true, to: 1, ops: [] }],
                  lastMutationId: 0,
                }),
                Scripted.page({ syncEpoch: "epoch-2", spaces: notebook(2, 0), lastMutationId: 1 }),
              ],
            });

            // One round: the pull brings the snapshot the note waits for, and the push follows.
            yield* replicate(server.remote);
            // Waiting for a snapshot is an ordinary round, so the student reads nothing.
            expect((yield* (yield* SyncClient.Service).status.get).held, driver).toEqual(
              Option.none(),
            );

            expect(
              server.pushes.map((request) =>
                Option.map(sealOf(request), (seal) => seal.writes.map((write) => write.id)),
              ),
              driver,
            ).toEqual([Option.some(["n1"])]);
            expect(yield* Outbox.rejected, driver).toEqual([]);
          }),
          a,
        );
      }).pipe(Effect.scoped),
    ),
  );

  it.effect(
    "a rename that waits for the restored server's snapshot settles only once a push compared it",
    () =>
      onEachDriver((driver) =>
        Effect.gen(function* () {
          const a = yield* Layer.build(device(driver, "a"));

          yield* Effect.provide(
            Effect.gen(function* () {
              const { ops } = yield* established;
              yield* rename("n1", "Neu");
              const { clientId } = yield* Outbox.meta;

              const counts = (lastMutationId: number) =>
                Scripted.page({ syncEpoch: "epoch-2", spaces: notebook(1, 0), lastMutationId });

              // A copy of the phone's database sent another #2 to the restored server, so the
              // server counts the rename's id. The rename's push waits for the snapshot, and the
              // server holds the copy's command under its id.
              const server = Scripted.scripted({
                push: [
                  () =>
                    Effect.fail(
                      Protocol.EpochChanged.make({ syncEpoch: "epoch-2", lastMutationId: 2 }),
                    ),
                  () => Effect.fail(Protocol.ClientUnknown.make()),
                  () => Effect.fail(Protocol.ClientUnknown.make()),
                  Scripted.applyAll,
                ],
                pull: [
                  Scripted.page({
                    syncEpoch: "epoch-2",
                    spaces: notebook(1, 0),
                    patches: [{ space: "nb-lena", reset: true, to: 1, ops }],
                    lastMutationId: 2,
                  }),
                  counts(2),
                  counts(2),
                  counts(1),
                ],
              });

              expect(yield* replicate(server.remote), driver).toBe("idle");
              expect(server.pushes.map(Scripted.ids), driver).toEqual([[2], [2], [2], [1]]);
              expect(server.pushes[3]?.clientId, driver).not.toBe(clientId);
              expect(yield* Outbox.pending, driver).toEqual([]);
              expect(yield* Outbox.rejected, driver).toEqual([]);
            }),
            a,
          );
        }).pipe(Effect.scoped),
      ),
  );

  // Deriving the account's public keys holds up the first screen, and a start that only reads rows
  // needs none of them. The keys a seal derives later must be the root key's all the same, and the
  // app takes them from the engine rather than deriving them again.
  it.effect("a start derives no key, and the first box opens with the root key's keys", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        let derived = 0;
        const count = Effect.sync(() => void (derived += 1));

        const counting = Layer.effect(
          CryptoSuite.Service,
          Effect.map(CryptoSuite.Service, (suite) =>
            CryptoSuite.Service.of({
              ...suite,
              sign: {
                ...suite.sign,
                publicKey: (seed) => count.pipe(Effect.andThen(suite.sign.publicKey(seed))),
              },
              kem: {
                ...suite.kem,
                publicKey: (seed) => count.pipe(Effect.andThen(suite.kem.publicKey(seed))),
              },
            }),
          ),
        ).pipe(Layer.provide(TestCrypto.layer("a")));

        const start = SyncClient.layer(Notes.schema).pipe(
          Layer.provideMerge(
            Layer.mergeAll(Devices.session, Devices.unlocked, counting, Devices.disconnected),
          ),
        );

        const atFirstStart = yield* Effect.scoped(
          Effect.provide(
            Effect.gen(function* () {
              const started = derived;
              const sync = yield* SyncClient.Service;
              // The generation a device behind on its key asks for.
              const behind = Option.isSome(yield* sync.accountKeys(1));
              const asked = derived;
              const { seal } = yield* established;
              const sealed = derived;
              const held = yield* sync.accountKeys(0);

              return {
                started,
                behind,
                asked,
                heldAgain: derived - sealed,
                held,
                box: Option.fromNullishOr(seal.boxes[0]),
              };
            }),
            start,
          ),
        );

        // Again on the same database, which now holds the box and the key it delivered.
        const before = derived;
        yield* Effect.scoped(Layer.build(start));
        const again = derived - before;

        const keys = yield* AccountKey.derive(Redacted.make(Devices.rootKey), Devices.actor, 0);
        const record = yield* AccountKey.record(keys, "first");

        if (Option.isNone(atFirstStart.box)) return yield* Effect.die("No box was pushed");
        const opened = yield* SpaceKey.openBox(atFirstStart.box.value, "nb-lena", keys, record);

        expect(
          {
            first: atFirstStart.started,
            behind: atFirstStart.behind,
            asked: atFirstStart.asked,
            heldAgain: atFirstStart.heldAgain,
            held: Option.exists(atFirstStart.held, (held) => AccountKey.matches(held, record)),
            again,
            opened: opened.length,
          },
          driver,
        ).toEqual({
          first: 0,
          behind: false,
          asked: 0,
          heldAgain: 0,
          held: true,
          again: 0,
          opened: 1,
        });
      }).pipe(Effect.provide([Devices.database(driver), TestCrypto.layer("check")])),
    ),
  );

  it.effect("a keychain that comes back opens the box a locked start couldn't", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const stored = new Map<Ports.SecretName, Uint8Array>([["root-key", Devices.rootKey]]);
        let locked = false;

        const secrets = Layer.succeed(
          Ports.DeviceSecrets,
          Ports.DeviceSecrets.of({
            get: (name) =>
              locked
                ? Effect.fail(Ports.SecretsUnavailable.make({ secret: name }))
                : Effect.sync(() => Option.fromNullishOr(stored.get(name))),
            set: (name, value) => Effect.sync(() => void stored.set(name, value)),
            remove: (name) => Effect.sync(() => void stored.delete(name)),
          }),
        );

        const lockable = SyncClient.layer(Notes.schema).pipe(
          Layer.provideMerge(
            Layer.mergeAll(
              Devices.session,
              secrets,
              Devices.pin,
              TestCrypto.layer("a"),
              Devices.disconnected,
            ),
          ),
        );

        // The device opens epoch 0 with n1, and the server takes it.
        const first = Scripted.scripted({
          push: [Scripted.applyAll],
          pull: [Scripted.page({ spaces: notebook(1, null), lastMutationId: 1 })],
        });

        yield* Effect.scoped(
          Effect.provide(
            Effect.gen(function* () {
              yield* Devices.space("nb-lena", "notebook", "owner");
              yield* create("n1", "Geheimnis 4711");
              yield* replicate(first.remote);
            }),
            lockable,
          ),
        );

        const seal = sealOf(first.pushes[0]);

        if (Option.isNone(seal)) return yield* Effect.die("No seal was pushed");
        const ops = yield* opsOf(seal.value, 1);

        // The next start finds the keychain locked when the server's copy arrives.
        locked = true;

        yield* Effect.scoped(
          Effect.provide(
            Effect.gen(function* () {
              yield* replicate(
                Scripted.scripted({
                  pull: [
                    Scripted.page({
                      spaces: notebook(1, 0),
                      patches: [{ space: "nb-lena", reset: true, to: 1, ops }],
                    }),
                  ],
                }).remote,
              );

              locked = false;
              yield* replicate(
                Scripted.scripted({ pull: [Scripted.page({ spaces: notebook(1, 0) })] }).remote,
              );

              expect(
                (yield* notes).map((note) => note.title),
                driver,
              ).toEqual(["Geheimnis 4711"]);
              expect(
                yield* (yield* SqlClient.SqlClient)<{ readonly made_here: number }>`
                  select made_here from sync_space_key
                `,
                driver,
              ).toEqual([{ made_here: 0 }]);
            }),
            lockable,
          ),
        );
      }).pipe(Effect.provide(Devices.database(driver))),
    ),
  );

  it.effect("a Seal the server has no key record for goes out again next round, and says why", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const a = yield* Layer.build(device(driver, "a"));

        yield* Effect.provide(
          Effect.gen(function* () {
            const sync = yield* SyncClient.Service;
            const held = Effect.map(sync.status.get, (status) => status.held);
            yield* Devices.space("nb-lena", "notebook", "owner");
            yield* Devices.space("igs", "school", "reader");
            yield* Devices.baseRow("igs", "Course", "ma", '{"name":"Mathe"}');
            yield* create("n1", "Mathe");
            yield* sync.mutate(Notes.choose, { notebook: "nb-lena", school: "igs", course: "ma" });

            const spaces = (version: number, keyEpoch: number | null) => [
              ...notebook(version, keyEpoch),
              { id: "igs", kind: "school", role: "reader", version: 1, keyEpoch: null },
            ];

            // The first push meets an account without a key record. Before the next round, another
            // device of the account published it, and nothing on this device changed.
            const server = Scripted.scripted({
              push: [
                stopFirst((mutationId) => Protocol.NoKeyRecord.make({ mutationId })),
                Scripted.applyAll,
              ],
              pull: [
                Scripted.page({ spaces: spaces(0, null), lastMutationId: 0 }),
                Scripted.page({ spaces: spaces(1, 0), lastMutationId: 2 }),
              ],
            });

            expect(yield* replicate(server.remote), driver).toBe("retry");
            expect(yield* held, driver).toEqual(Option.some("no-key-record"));

            expect(yield* replicate(server.remote), driver).toBe("idle");
            expect(server.pushes.map(Scripted.ids), driver).toEqual([
              [1, 2],
              [1, 2],
            ]);
            expect(yield* held, driver).toEqual(Option.none());
          }),
          a,
        );
      }).pipe(Effect.scoped),
    ),
  );

  it.effect(
    "`KeysBehind` fetches the device's own seal and seals again at the newer generation",
    () =>
      onEachDriver((driver) =>
        Effect.gen(function* () {
          const { own } = yield* renewedAccount;
          const a = yield* Layer.build(behind(driver, Effect.succeedSome(own)));

          yield* Effect.provide(
            Effect.gen(function* () {
              yield* atGeneration1;
              yield* Devices.space("nb-lena", "notebook", "owner");
              yield* create("n1", "Mathe");

              const server = Scripted.scripted({
                push: [
                  stopFirst((mutationId) =>
                    Protocol.KeysBehind.make({ mutationId, generation: 2 }),
                  ),
                  Scripted.applyAll,
                ],
                pull: [
                  Scripted.page({ spaces: notebook(0, null), lastMutationId: 0 }),
                  Scripted.page({ spaces: notebook(1, 0), lastMutationId: 1 }),
                ],
              });

              expect(yield* replicate(server.remote), driver).toBe("idle");
              expect(boxGenerations(server.pushes), driver).toEqual([
                Option.some([1]),
                Option.some([2]),
              ]);
            }),
            a,
          );
        }).pipe(Effect.provide(TestCrypto.layer("keys-behind")), Effect.scoped),
      ),
  );

  it.effect("`KeysBehind` at an older generation than the device's says why, and asks again", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        let fetched = 0;

        const a = yield* Layer.build(
          behind(
            driver,
            Effect.sync(() => {
              fetched += 1;

              return Option.none<Keyring.OwnSeal>();
            }),
          ),
        );

        yield* Effect.provide(
          Effect.gen(function* () {
            yield* atGeneration1;
            yield* Devices.space("nb-lena", "notebook", "owner");
            yield* create("n1", "Mathe");

            // The server lost generation 1's record: a seal can't help, the records need publishing.
            const lostRecords = stopFirst((mutationId) =>
              Protocol.KeysBehind.make({ mutationId, generation: 0 }),
            );

            const server = Scripted.scripted({
              push: [lostRecords, lostRecords],
              pull: [
                Scripted.page({ spaces: notebook(0, null), lastMutationId: 0 }),
                Scripted.page({ spaces: notebook(0, null), lastMutationId: 0 }),
              ],
            });

            yield* replicate(server.remote);
            yield* replicate(server.remote);

            // Each round asks again, since another device may have published the records since.
            expect(server.pushes, driver).toHaveLength(2);
            expect(fetched, driver).toBe(0);
            expect((yield* (yield* SyncClient.Service).status.get).held, driver).toEqual(
              Option.some("keys-behind"),
            );
          }),
          a,
        );
      }).pipe(Effect.scoped),
    ),
  );

  // The restored server's count says it holds neither, so they seal again under the keys it lists
  // now: bytes from before may use a key whose box the restore took back.
  it.effect(
    "commands a dropped connection may have applied go out again unchanged, until a restore",
    () =>
      onEachDriver((driver) =>
        Effect.gen(function* () {
          const a = yield* Layer.build(device(driver, "a"));

          yield* Effect.provide(
            Effect.gen(function* () {
              yield* Devices.space("nb-lena", "notebook", "owner");
              yield* create("n1", "Mathe");
              yield* create("n2", "Deutsch");

              const restored: Scripted.PushAnswer = () =>
                Effect.fail(
                  Protocol.EpochChanged.make({ syncEpoch: "epoch-2", lastMutationId: 0 }),
                );

              const server = Scripted.scripted({
                push: [lost, restored, Scripted.applyAll],
                pull: [
                  Scripted.page({
                    syncEpoch: "epoch-2",
                    spaces: notebook(1, 0),
                    lastMutationId: 2,
                  }),
                ],
              });

              yield* Effect.exit(replicate(server.remote));
              yield* replicate(server.remote);

              const sent = yield* Effect.forEach(
                server.pushes,
                (request) => encodeCommands(request.commands),
                { concurrency: 1 },
              );

              expect(sent, driver).toHaveLength(3);
              expect(sent[1], driver).toBe(sent[0]);
              expect(sent[2], driver).not.toBe(sent[1]);
            }),
            a,
          );
        }).pipe(Effect.scoped),
      ),
  );
});

const remove = (id: string) =>
  Effect.flatMap(SyncClient.Service, (sync) =>
    sync.mutate(Notes.remove, { notebook: "nb-lena", id: Notes.NoteId.make(id) }),
  );

const sign = (id: string, signed: string) =>
  Effect.flatMap(SyncClient.Service, (sync) =>
    sync.mutate(Notes.sign, { notebook: "nb-lena", id: Notes.NoteId.make(id), signed }),
  );

/** A pull that brings back what the server took with the `at`th push, as the real one does. */
const pulledBack = (
  pushes: ReadonlyArray<Protocol.PushRequest>,
  at: number,
  version: number,
  fields: Partial<Protocol.PullResponse> = {},
): Scripted.PullAnswer =>
  Effect.fnUntraced(function* (request) {
    const commands = pushes[at]?.commands ?? [];

    const ops = yield* Effect.forEach(
      commands.filter((command) => command._tag === "Seal"),
      (seal) => Effect.orDie(opsOf(seal, version)),
      { concurrency: 1 },
    );

    // A pull names each row once, as the last command left it.
    const rows = [...new Map(ops.flat().map((op) => [op.id, op])).values()];

    return yield* Scripted.page({
      spaces: notebook(version, 0),
      patches: [{ space: "nb-lena", reset: false, to: version, ops: rows }],
      lastMutationId: commands.at(-1)?.mutationId ?? 0,
      ...fields,
    })(request);
  });

/** A note as another device of the student seals it. */
const sealedNote = Effect.fnUntraced(function* (id: string, json: string) {
  const key = yield* Keyring.spaceKey("nb-lena", 0);

  if (Option.isNone(key)) return yield* Effect.die("No space key");

  return yield* SealedRow.seal(
    { space: "nb-lena", id, table: "Note", json },
    Devices.actor,
    0,
    key.value,
  );
});

const encodeTooLarge = Schema.encodeEffect(Refusal.TooLarge);

/**
 * Another device stores `theirs` as the row `id` at `version`, after the server took this device's
 * commands up to `applied`. A round runs the waiting ones again on it, and the server takes them.
 */
const rerunOn = Effect.fnUntraced(function* (
  theirs: string,
  { id = "n1", version = 2, applied = 1 } = {},
) {
  const ops = [yield* rowOp(id, yield* sealedNote(id, theirs), version)];

  const server = Scripted.scripted({
    push: [staleFirst, Scripted.applyAll],
    pull: [
      Scripted.page({
        spaces: notebook(version, 0),
        patches: [{ space: "nb-lena", reset: false, to: version, ops }],
        lastMutationId: applied,
      }),
      (request) => pulledBack(server.pushes, 1, version + 1)(request),
    ],
  });

  yield* replicate(server.remote);
  expect(yield* Outbox.pending).toEqual([]);
});

/** Device A holds `n1` and runs `offline` on it while another device stores `theirs`. */
const meets = <E, R>(offline: Effect.Effect<unknown, E, R>, theirs: string, id = "n1") =>
  established.pipe(Effect.andThen(offline), Effect.andThen(rerunOn(theirs, { id })));

describe("a value a rerun takes away unseen", () => {
  const before = "Geheimnis 4711";
  const [gone, held] = [{ blob: "0".repeat(64) }, { blob: "1".repeat(64) }];
  const photographed = { attachments: [gone, held], title: before };
  const titled = (title: string) => [{ part: ["title"], row: { title } }];

  const cases: ReadonlyArray<
    readonly [
      name: string,
      offline: Effect.Effect<unknown, { readonly _tag: string }, SyncClient.Service>,
      theirs: Schema.Json,
      kept: ReadonlyArray<{ readonly part: ReadonlyArray<string>; readonly row: Schema.Json }>,
    ]
  > = [
    [
      "S1 signed on both: this device's own signature",
      sign("n1", "hier"),
      { signed: "dort", title: before },
      [{ part: ["signed"], row: { signed: "hier", title: before } }],
    ],
    [
      "E1 deleted here, written on there: the whole entry",
      remove("n1"),
      { done: true, title: "Gliederung" },
      [{ part: [], row: { done: true, title: "Gliederung" } }],
    ],
    ["H1 written on both: the other text", rename("n1", "Hier"), { title: "Dort" }, titled("Dort")],
    [
      "written twice here: the other text once",
      Effect.andThen(rename("n1", "Hier"), rename("n1", "Hier 2")),
      { title: "Dort" },
      titled("Dort"),
    ],
    [
      "written and then deleted here: the other text",
      Effect.andThen(rename("n1", "Hier"), remove("n1")),
      { title: "Dort" },
      titled("Dort"),
    ],
    [
      "signed and then deleted here: not the signature the student threw away",
      Effect.andThen(sign("n1", "hier"), remove("n1")),
      { signed: "dort", title: before },
      [{ part: [], row: { signed: "dort", title: before } }],
    ],
    [
      "deleted here, a photo added there: the whole entry",
      remove("n1"),
      photographed,
      [{ part: [], row: photographed }],
    ],
    ["written here, a photo added there", rename("n1", "Hier"), photographed, []],
    ["the same text on both", rename("n1", "Gleich"), { title: "Gleich" }, []],
    ["deleted here, ticked there", remove("n1"), { done: true, title: before }, []],
    ["written here, ticked there", rename("n1", "Hier"), { done: true, title: before }, []],
    ["signed here, written on there", sign("n1", "hier"), { title: "Dort" }, []],
  ];

  it.effect.each(cases)("%s", ([, offline, theirs, kept]) =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        yield* meets(offline, yield* encodeJson(theirs));

        const held = (yield* SyncClient.replaced.run()).map(({ part, row }) => ({ part, row }));

        expect(held, driver).toEqual(kept);
        expect(yield* Outbox.rejected, driver).toEqual([]);
      }).pipe(Effect.provide(device(driver, "a"))),
    ),
  );

  const keptNow = SyncClient.replaced.run();

  const rowNow = Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`select data from sync_row_view where tbl = 'Note'`,
  );

  const once = <A>(all: ReadonlyArray<A>) =>
    all[0] === undefined || all.length > 1
      ? Effect.die(`Expected one, found ${all.length}`)
      : Effect.succeed(all[0]);

  it.effect.each([
    [
      "a text into its entry, whose other fields stay",
      rename("n1", "Hier"),
      { color: "rot", title: "Dort" },
      '{"color":"rot","title":"Dort"}',
    ],
    [
      "a deleted entry whole, with a field only a newer app knows",
      remove("n1"),
      { color: "rot", done: true, title: "Dort" },
      '{"color":"rot","done":true,"title":"Dort"}',
    ],
    [
      "a text whose entry the student then deleted: the entry",
      Effect.andThen(rename("n1", "Hier"), remove("n1")),
      { title: "Dort" },
      '{"title":"Dort"}',
    ],
  ] as const)("restoring brings back %s", ([, offline, theirs, row]) =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* meets(offline, yield* encodeJson(theirs));
        const kept = yield* once(yield* keptNow);
        const [first, second] = [yield* sync.restore(kept), yield* sync.restore(kept)];

        // It shows at once, waits for the push like any change, and a second tap does nothing.
        expect([Option.isSome(first), Option.isSome(second)], driver).toEqual([true, false]);
        expect(yield* rowNow, driver).toEqual([{ data: row }]);
        expect(yield* keptNow, driver).toEqual([]);
        expect(
          (yield* Outbox.pending)[0]?.writes?.map(({ data }) => data),
          driver,
        ).toEqual([row]);
      }).pipe(Effect.provide(device(driver, "a"))),
    ),
  );

  // The student is asked first, and another device's change comes in before the answer. The delete
  // then runs once, on a row nobody saw here.
  it.effect.each([
    ["what came in since is kept", { title: before }, [{ ...photographed, title: "Dort" }]],
    ["what was on screen isn't", { ...photographed, title: "Dort" }, []],
    ["without what was on screen, nothing is", undefined, []],
  ] as const)("a delete that asked first: %s", ([, seen, kept]) =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        const theirs = yield* encodeJson({ ...photographed, title: "Dort" });
        yield* established;
        yield* pulls(2, [yield* rowOp("n1", yield* sealedNote("n1", theirs), 2)], 1);

        const args = { notebook: "nb-lena", id: Notes.NoteId.make("n1") };
        yield* sync.mutateOrFile(Notes.remove, args, {
          open: () => true,
          seen:
            seen === undefined
              ? undefined
              : [{ space: "nb-lena", table: "Note", id: args.id, row: seen }],
        });

        const server = Scripted.scripted({
          push: [Scripted.applyAll],
          pull: [(request) => pulledBack(server.pushes, 0, 3)(request)],
        });

        yield* replicate(server.remote);
        expect(
          (yield* keptNow).map(({ row }) => row),
          driver,
        ).toEqual(kept);
      }).pipe(Effect.provide(device(driver, "a"))),
    ),
  );

  // Its first run met no other note, so the student never pressed for this one to go.
  it.effect("an entry only the rerun deletes stays whole", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const keepOnly = Effect.flatMap(SyncClient.Service, (sync) =>
          sync.mutate(Notes.keepOnly, { notebook: "nb-lena", id: Notes.NoteId.make("n1") }),
        );

        // The rename is what the server calls stale, and the command after it runs again too.
        yield* meets(Effect.andThen(rename("n1", "Hier"), keepOnly), '{"title":"Dort"}', "n2");
        const kept = (yield* keptNow).map(({ id, part, row }) => ({ id, part, row }));
        expect(kept, driver).toEqual([{ id: "n2", part: [], row: { title: "Dort" } }]);
      }).pipe(Effect.provide(device(driver, "a"))),
    ),
  );

  // The student saw it on the page they pressed on, though the first run left it alone.
  it.effect.each([
    ["as it was on screen goes", "Dort", []],
    ["changed since stays whole", "Früher", [{ id: "n2", part: [], row: { title: "Dort" } }]],
  ] as const)("an entry only the rerun deletes, %s", ([, shown, expected]) =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const keepOnly = Effect.flatMap(SyncClient.Service, (sync) =>
          sync.mutate(
            Notes.keepOnly,
            { notebook: "nb-lena", id: Notes.NoteId.make("n1") },
            { seen: [{ space: "nb-lena", table: "Note", id: "n2", row: { title: shown } }] },
          ),
        );

        yield* meets(Effect.andThen(rename("n1", "Hier"), keepOnly), '{"title":"Dort"}', "n2");
        const kept = (yield* keptNow).map(({ id, part, row }) => ({ id, part, row }));
        expect(kept, driver).toEqual(expected);
      }).pipe(Effect.provide(device(driver, "a"))),
    ),
  );

  // One card brought the entry back, and someone signed it since. The other card's entry is older.
  it.effect("a deleted entry that is back isn't written over, and its card stays", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* meets(remove("n1"), '{"title":"Dort"}');
        const kept = yield* once(yield* keptNow);
        yield* sync.mutate(Notes.create, {
          notebook: "nb-lena",
          id: Notes.NoteId.make("n1"),
          title: "Wieder da",
        });
        yield* sign("n1", "neu");

        expect(yield* sync.restore(kept), driver).toEqual(Option.none());
        expect(yield* rowNow, driver).toEqual([{ data: '{"signed":"neu","title":"Wieder da"}' }]);
        expect(yield* keptNow, driver).toHaveLength(1);
      }).pipe(Effect.provide(device(driver, "a"))),
    ),
  );

  // The other device took the entry back first, from its own card, and wrote on it.
  it.effect("an entry taken back on both devices keeps what is there and gets the photos", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        const mine = { attachments: [gone], signed: "dort", title: "Dort" };
        yield* meets(remove("n1"), yield* encodeJson(mine));
        yield* sync.restore(yield* once(yield* keptNow));
        const theirs = { attachments: [held], done: true, title: "Wieder da" };
        yield* rerunOn(yield* encodeJson(theirs), { version: 4, applied: 2 });

        expect(yield* rowNow, driver).toEqual([
          { data: yield* encodeJson({ ...theirs, attachments: [held, gone] }) },
        ]);
        // The student decides about each text and signature the entry has no room for.
        expect(
          (yield* keptNow).map(({ part }) => part),
          driver,
        ).toEqual([["signed"], ["title"]]);
      }).pipe(Effect.provide(device(driver, "a"))),
    ),
  );

  // Run as new, the restore would count the texts it leaves out as seen, and they'd be on no card.
  it.effect("a refused restore of an entry that is back becomes a card again", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* meets(remove("n1"), '{"signed":"dort","title":"Dort"}');
        const kept = yield* once(yield* keptNow);
        yield* sync.restore(kept);
        const sealed = yield* sealedNote("n1", '{"title":"Wieder da"}');
        const reason = yield* encodeTooLarge(Refusal.TooLarge.make({ space: "nb-lena", id: "n1" }));

        const server = Scripted.scripted({
          push: [
            () =>
              Effect.succeed({
                lastMutationId: 3,
                outcomes: [Protocol.Rejected.make({ mutationId: 3, reason })],
              }),
          ],
          pull: [
            Scripted.page({
              spaces: notebook(4, 0),
              patches: [
                { space: "nb-lena", reset: false, to: 4, ops: [yield* rowOp("n1", sealed, 4)] },
              ],
              lastMutationId: 3,
              refusals: [{ mutationId: 3, reason }],
            }),
          ],
        });

        yield* replicate(server.remote);
        const refused = yield* once(yield* Outbox.rejected);

        // The entry was deleted unseen once more and is back again: its newer card stays, and the
        // refusal with it until the student has decided about that one.
        yield* Replaced.file([{ ...kept, row: { title: "Neuer" } }], 5);
        expect(yield* sync.redo(refused), driver).toEqual(Option.none());
        const newer = yield* once(yield* keptNow);
        expect([newer.row, yield* Outbox.rejected], driver).toEqual([
          { title: "Neuer" },
          [refused],
        ]);
        yield* sync.forget(newer);

        expect(yield* sync.redo(refused), driver).toEqual(Option.none());
        expect(yield* rowNow, driver).toEqual([{ data: '{"title":"Wieder da"}' }]);
        expect(yield* once(yield* keptNow), driver).toMatchObject({ part: [], row: kept.row });
        expect([yield* Outbox.rejected, yield* Outbox.pending], driver).toEqual([[], []]);
      }).pipe(Effect.provide(device(driver, "a"))),
    ),
  );

  // A title and a description replaced at once, and the entry deleted since.
  it.effect("restoring one value drops the others the entry then holds", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* meets(rename("n1", "Hier"), '{"signed":"dort","title":"Dort"}');
        const kept = yield* once(yield* keptNow);
        const sql = yield* SqlClient.SqlClient;
        yield* sql`
          insert into sync_replaced (space, tbl, id, part, data, at)
          select space, tbl, id, 'signed', data, at from sync_replaced
        `;
        yield* remove("n1");
        yield* sync.restore(kept);
        expect(yield* keptNow, driver).toEqual([]);
      }).pipe(Effect.provide(device(driver, "a"))),
    ),
  );

  it.effect("a photo stays on the device as long as a card holds its entry", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        yield* meets(remove("n1"), yield* encodeJson(photographed));
        const { blob } = held;
        yield* BlobCache.keep({ hash: blob, ct: new Uint8Array([1]) }, "downloaded");
        yield* pulls(3);
        const kept = Option.isSome(yield* BlobCache.read(blob));
        yield* (yield* SyncClient.Service).forget(yield* once(yield* keptNow));
        yield* pulls(3);
        expect([kept, Option.isSome(yield* BlobCache.read(blob))], driver).toEqual([true, false]);
      }).pipe(Effect.provide(device(driver, "a"))),
    ),
  );

  // The pull brings the deletion on one page and ends before the page that settles the command.
  it.effect("a photo stays on the device for a card that isn't filed yet", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const { blob } = held;
        yield* established;
        yield* remove("n1");
        const sealed = yield* sealedNote("n1", yield* encodeJson(photographed));

        const page = (to: number, op: Protocol.Op, more: boolean) =>
          Scripted.page({
            spaces: notebook(to, 0),
            patches: [{ space: "nb-lena", reset: false, to, ops: [op] }],
            lastMutationId: more ? null : 1,
            more,
          });

        const server = Scripted.scripted({
          push: [staleFirst, Scripted.applyAll, Scripted.applyAll],
          pull: [
            page(2, yield* rowOp("n1", sealed, 2), false),
            page(3, Scripted.deleted("", "n1", 3), true),
            () => Effect.fail(Replication.Disconnected.make()),
            Scripted.page({ spaces: notebook(3, 0), lastMutationId: 2 }),
          ],
        });

        yield* BlobCache.keep({ hash: blob, ct: new Uint8Array([1]) }, "downloaded");
        yield* Effect.flip(replicate(server.remote));
        // As the next start does.
        yield* BlobCache.sweep;
        yield* replicate(server.remote);

        expect((yield* once(yield* keptNow)).row, driver).toEqual(photographed);
        expect(Option.isSome(yield* BlobCache.read(blob)), driver).toBe(true);
      }).pipe(Effect.provide(device(driver, "a"))),
    ),
  );

  // Another conflict replaced the card before the screen showed it.
  it.effect("a tap on a card leaves the newer one that took its place", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* meets(rename("n1", "Hier"), '{"title":"Dort"}');
        const shown = yield* once(yield* keptNow);
        yield* Replaced.file([{ ...shown, row: { title: "Neuer" } }], shown.at + 1);

        yield* sync.forget(shown);
        expect(yield* sync.restore(shown), driver).toEqual(Option.none());
        expect((yield* once(yield* keptNow)).row, driver).toEqual({ title: "Neuer" });
        expect(yield* rowNow, driver).toEqual([{ data: '{"title":"Hier"}' }]);
      }).pipe(Effect.provide(device(driver, "a"))),
    ),
  );

  // It waits for up to 90 days, and a photo the student removes meanwhile goes in 35.
  it.effect("a text's card holds no photos, so it brings none back that was removed", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* meets(rename("n1", "Hier"), yield* encodeJson({ ...photographed, title: "Dort" }));
        const kept = yield* once(yield* keptNow);
        expect([kept.part, kept.row], driver).toEqual([["title"], { title: "Dort" }]);

        yield* remove("n1");
        yield* sync.restore(kept);
        expect(yield* rowNow, driver).toEqual([{ data: '{"title":"Dort"}' }]);
      }).pipe(Effect.provide(device(driver, "a"))),
    ),
  );

  // The server deletes a photo no entry names after 32 days, and a card waits for up to 90.
  it.effect("an entry comes back with its text and the photos there still are", () =>
    onEachDriver((driver) => {
      const lost: Array<Devices.Driver> = [];

      return Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* meets(remove("n1"), yield* encodeJson(photographed));
        yield* BlobCache.keep({ hash: held.blob, ct: new Uint8Array([1]) }, "downloaded");
        yield* sync.restore(yield* once(yield* keptNow));

        const server = Scripted.scripted({
          push: [
            stopFirst((mutationId) =>
              Protocol.BlobsMissing.make({ mutationId, hashes: [gone.blob] }),
            ),
            Scripted.applyAll,
          ],
          pull: [
            Scripted.page({ spaces: notebook(3, 0), lastMutationId: 2 }),
            (request) => pulledBack(server.pushes, 1, 4)(request),
          ],
        });

        yield* replicate(server.remote);
        expect(yield* rowNow, driver).toEqual([
          { data: yield* encodeJson({ ...photographed, attachments: [held] }) },
        ]);
        expect([yield* Outbox.pending, yield* Outbox.rejected], driver).toEqual([[], []]);
        // The server deleted it in time, which is no bug to report.
        expect(lost, driver).toEqual([]);
      }).pipe(Effect.provide(counting(driver, lost)));
    }),
  );

  // As after a server restored without the photo: its own row still names it, so leaving it out of
  // what comes back changes nothing.
  it.effect("a text taken back beside a photo the server lost is refused, not sent for ever", () =>
    onEachDriver((driver) => {
      const lost: Array<Devices.Driver> = [];

      return Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* meets(rename("n1", "Hier"), yield* encodeJson({ ...photographed, title: "Dort" }));
        yield* sync.restore(yield* once(yield* keptNow));

        const lacking = stopFirst((mutationId) =>
          Protocol.BlobsMissing.make({ mutationId, hashes: [gone.blob] }),
        );

        const nothingNew = Scripted.page({ spaces: notebook(3, 0), lastMutationId: 2 });

        const server = Scripted.scripted({
          push: [lacking, lacking, Scripted.applyAll],
          pull: [nothingNew, nothingNew, (request) => pulledBack(server.pushes, 2, 4)(request)],
        });

        yield* replicate(server.remote);
        const refused = (yield* Outbox.rejected).map(({ reason }) => reason._tag);
        expect([refused, yield* Outbox.pending], driver).toEqual([["SyncClient.BlobLost"], []]);
        expect(lost, driver).toEqual([driver]);
      }).pipe(Effect.provide(counting(driver, lost)));
    }),
  );

  it.effect("forgetting drops the value and changes nothing", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        yield* meets(rename("n1", "Hier"), '{"title":"Dort"}');
        yield* (yield* SyncClient.Service).forget(yield* once(yield* keptNow));

        expect([yield* keptNow, yield* Outbox.pending, yield* rowNow], driver).toEqual([
          [],
          [],
          [{ data: '{"title":"Hier"}' }],
        ]);
      }).pipe(Effect.provide(device(driver, "a"))),
    ),
  );

  /** A round that brings `ops` at version `to`, or nothing. */
  const pulls = (to: number, ops: ReadonlyArray<Protocol.Op> = [], lastMutationId = 2) =>
    replicate(
      Scripted.scripted({
        pull: [
          Scripted.page({
            spaces: notebook(to, 0),
            patches: ops.length === 0 ? [] : [{ space: "nb-lena", reset: false, to, ops }],
            lastMutationId,
          }),
        ],
      }).remote,
    );

  it.effect("a value goes after 90 days, or once its entry holds it again", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        yield* meets(rename("n1", "Hier"), '{"title":"Dort"}');
        yield* TestClock.adjust("90 days");
        yield* pulls(3);
        expect(yield* keptNow, driver).toHaveLength(1);
        yield* TestClock.adjust(1);
        yield* pulls(3);
        expect(yield* keptNow, driver).toEqual([]);
      }).pipe(
        Effect.andThen(
          Effect.gen(function* () {
            yield* meets(rename("n1", "Hier"), '{"title":"Dort"}');
            const key = yield* Keyring.spaceKey("nb-lena", 0);

            if (Option.isNone(key)) return yield* Effect.die("No space key");
            const row = { space: "nb-lena", id: "n1", table: "Note", json: '{"title":"Dort"}' };
            const again = yield* SealedRow.seal(row, Devices.actor, 0, key.value);
            yield* pulls(4, [yield* rowOp("n1", again, 4)]);
            expect(yield* keptNow, driver).toEqual([]);
          }).pipe(Effect.provide(device(driver, "b"))),
        ),
        Effect.provide(device(driver, "a")),
      ),
    ),
  );

  // The restored server holds the row from before the text this device saw, which isn't another's.
  it.effect.each([
    ["before the device knows", true],
    ["before the space came back whole", false],
  ] as const)("a restored server's older rows count as nobody's text: written %s", ([, early]) =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const { ops } = yield* established;
        const key = yield* Keyring.spaceKey("nb-lena", 0);

        if (Option.isNone(key)) return yield* Effect.die("No space key");
        const row = { space: "nb-lena", id: "n1", table: "Note", json: '{"title":"Dort"}' };
        const newer = yield* SealedRow.seal(row, Devices.actor, 0, key.value);
        yield* pulls(2, [yield* rowOp("n1", newer, 2)], 1);

        const restored = { syncEpoch: "epoch-2" };
        const changed = Protocol.EpochChanged.make({ ...restored, lastMutationId: 1 });
        const dropped = Replication.Disconnected.make();

        if (early) yield* rename("n1", "Hier");
        else {
          const pull = [() => Effect.fail(changed), () => Effect.fail(dropped)];
          yield* Effect.flip(replicate(Scripted.scripted({ pull }).remote));
          yield* rename("n1", "Hier");
        }

        const snapshot = Scripted.page({
          ...restored,
          spaces: notebook(1, 0),
          patches: [{ space: "nb-lena", reset: true, to: 1, ops }],
          lastMutationId: 1,
        });

        const server = Scripted.scripted({
          push: [...(early ? [() => Effect.fail(changed)] : []), Scripted.applyAll],
          pull: [
            snapshot,
            (request) => pulledBack(server.pushes, early ? 1 : 0, 2, restored)(request),
          ],
        });

        yield* replicate(server.remote);
        expect(yield* rowNow, driver).toEqual([{ data: '{"title":"Hier"}' }]);
        expect([yield* Outbox.pending, yield* keptNow], driver).toEqual([[], []]);
      }).pipe(Effect.provide(device(driver, "a"))),
    ),
  );

  // The server may send a space whole again without a restore, when a device was away for long. The
  // rows here are then older than what comes, so what the student saw still counts.
  it.effect("a text that comes with a later page of a new snapshot stays when it is replaced", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        const { ops } = yield* established;
        const box = ops.filter((op) => op.tbl === Protocol.keyBoxTable);
        const key = yield* Keyring.spaceKey("nb-lena", 0);

        if (Option.isNone(key)) return yield* Effect.die("No space key");
        const row = { space: "nb-lena", id: "n1", table: "Note", json: '{"title":"Dort"}' };

        const theirs = yield* rowOp(
          "n1",
          yield* SealedRow.seal(row, Devices.actor, 0, key.value),
          5,
        );

        const pageOf = (to: number, reset: boolean, ops: ReadonlyArray<Protocol.Op>) => ({
          spaces: notebook(5, 0),
          patches: [{ space: "nb-lena", reset, to, ops }],
        });

        const first = Scripted.scripted({
          pull: [
            Scripted.page({ ...pageOf(4, true, box), more: true }),
            () => Effect.fail(Replication.Disconnected.make()),
          ],
        });

        yield* Effect.flip(replicate(first.remote));
        yield* rename("n1", "Hier");

        const server = Scripted.scripted({
          push: [Scripted.applyAll],
          pull: [
            Scripted.page({ ...pageOf(5, false, [theirs]), lastMutationId: 1 }),
            (request) => pulledBack(server.pushes, 0, 6)(request),
          ],
        });

        yield* replicate(server.remote);
        expect(
          (yield* keptNow).map(({ row }) => row),
          driver,
        ).toEqual([{ title: "Dort" }]);
      }).pipe(Effect.provide(device(driver, "a"))),
    ),
  );

  // A build before the table whose version a newer build restored: it sends what that build left.
  it.effect("a restore for a table this build lacks goes out as the newer build left it", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        yield* established;
        const sql = yield* SqlClient.SqlClient;
        const sync = yield* SyncClient.Service;
        yield* sync.mutate(Notes.pin, {
          notebook: "nb-lena",
          id: Notes.PinId.make("p1"),
          title: "Neu",
        });
        yield* sql`update sync_outbox set name = 'sync.restore.Later'`;
        yield* sql`
          insert into sync_replaced (space, tbl, id, part, data, at)
          values ('nb-lena', 'Later', 'l1', '', '{}', 0)
        `;

        const server = Scripted.scripted({
          push: [staleFirst, Scripted.applyAll],
          pull: [
            Scripted.page({ spaces: notebook(1, 0), lastMutationId: 1 }),
            (request) => pulledBack(server.pushes, 1, 2)(request),
          ],
        });

        yield* replicate(server.remote);
        const later = { space: "nb-lena", table: "Later", id: "l1", part: [], at: 0 };
        const refused = yield* Effect.flip(sync.restore(later));

        expect(server.pushes.map(Scripted.ids), driver).toEqual([[2], [2]]);
        expect(yield* Outbox.pending, driver).toEqual([]);
        expect(refused._tag, driver).toBe("Sync.UnknownMutator");
        expect(yield* keptNow, driver).toHaveLength(1);
      }).pipe(Effect.provide(device(driver, "a"))),
    ),
  );

  it.effect("the values of a notebook the account lost go with it", () =>
    onEachDriver((driver) =>
      Effect.gen(function* () {
        yield* meets(remove("n1"), '{"title":"Dort"}');
        const gone = Scripted.page({ spaces: [], removed: ["nb-lena"], lastMutationId: 2 });
        yield* replicate(Scripted.scripted({ pull: [gone] }).remote);
        expect(yield* keptNow, driver).toEqual([]);
      }).pipe(Effect.provide(device(driver, "a"))),
    ),
  );
});
