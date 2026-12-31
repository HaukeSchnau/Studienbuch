import { describe, expect, it } from "@effect/vitest";
import { SealedBlob } from "@stu/e2ee";
import { TestCrypto } from "@stu/e2ee/testing";
import { eq } from "drizzle-orm";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Scope from "effect/Scope";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { Bounds } from "../protocol/Bounds.ts";
import { Command } from "../protocol/Command.ts";
import { Protocol } from "../protocol/Protocol.ts";
import { Refusal } from "../protocol/Refusal.ts";
import { Link } from "../simulation/Link.ts";
import { Network } from "../simulation/Network.ts";
import { BlobCache } from "./BlobCache.ts";
import { DeviceDatabase } from "./DeviceDatabase.ts";
import { DeviceSchema } from "./DeviceSchema.ts";
import { Devices } from "./fixture/Devices.ts";
import { Notes } from "./fixture/Notes.ts";
import { NotesDevice } from "./fixture/NotesDevice.ts";
import { Outbox } from "./Outbox.ts";
import { Ports } from "./Ports.ts";
import { Supervisor } from "./Supervisor.ts";
import { SyncClient } from "./SyncClient.ts";
import { SyncQuery } from "./SyncQuery.ts";
import { WebSocketTransport } from "./WebSocketTransport.ts";
import { Ids } from "../protocol/Ids.ts";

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

type Services = SyncClient.Service | SqlClient.SqlClient | Reactivity.Reactivity | Scope.Scope;

/** Runs `body` on a fresh database of each SQLite build, with Lena's notebook and the engine. */
const onEachDevice = <E>(body: (driver: Devices.Driver) => Effect.Effect<void, E, Services>) =>
  Effect.forEach(
    Devices.drivers,
    (driver) =>
      Effect.gen(function* () {
        yield* Devices.space("nb-lena", "notebook", "owner");
        yield* body(driver).pipe(Effect.provide(engine));
      }).pipe(Effect.provide(Devices.database(driver)), Effect.scoped),
    { concurrency: 1, discard: true },
  );

const create = (id: string, title: string, notebook = "nb-lena") =>
  Effect.flatMap(SyncClient.Service, (sync) =>
    sync.mutate(Notes.create, { notebook, id: Notes.NoteId.make(id), title }),
  );

const notes = Effect.flatMap(DeviceDatabase.make, (db) =>
  db.select().from(NotesDevice.Note).orderBy(NotesDevice.Note.id),
);

const decodeNotes = DeviceSchema.decodeView(Notes.Note);

const overlay = Effect.flatMap(
  SqlClient.SqlClient,
  (sql) => sql<{ readonly id: string }>`select id from pending_row order by id`,
);

const mutationIds = Effect.map(Outbox.pending, (commands) =>
  commands.map((command) => command.mutationId),
);

/** The tag a command failed with before the outbox, or `queued`. */
const outcome = (effect: Effect.Effect<unknown, { readonly _tag: string }, Services>) =>
  Effect.match(effect, { onFailure: (error) => error._tag, onSuccess: () => "queued" });

describe("SyncClient.mutate", () => {
  it.effect("a write shows in the views at once and waits in the outbox", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const { mutationId } = yield* create("n1", "Vokabeln");

        expect(mutationId, driver).toBe(1);
        expect(yield* notes, driver).toEqual([
          { space: "nb-lena", id: "n1", title: "Vokabeln", done: null, signed: null },
        ]);
        expect(yield* decodeNotes(yield* notes), driver).toStrictEqual([
          { space: "nb-lena", id: "n1", title: "Vokabeln" },
        ]);
        expect(yield* Outbox.pending, driver).toEqual([
          {
            mutationId: 1,
            name: "note.create",
            version: 1,
            args: { notebook: "nb-lena", id: "n1", title: "Vokabeln" },
            at: 0,
            mode: "Seal",
            // The row as this run left it, which only the push seals.
            writes: [
              {
                space: "nb-lena",
                table: "Note",
                id: "n1",
                data: '{"title":"Vokabeln"}',
                base: Command.Absent.make({}),
              },
            ],
            failure: null,
            sealed: null,
            refused: null,
            saw: [
              {
                space: "nb-lena",
                table: "Note",
                id: "n1",
                seen: {},
                mine: { title: "Vokabeln" },
              },
            ],
            lost: null,
          },
        ]);
        expect((yield* (yield* SyncClient.Service).status.get).waiting, driver).toBe(1);
      }),
    ),
  );

  it.effect("a readable command waits as `Mutate`", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* Devices.space("igs", "school", "reader");
        yield* Devices.baseRow("igs", "Course", "ma", '{"name":"Mathe"}');
        yield* sync.mutate(Notes.choose, { notebook: "nb-lena", school: "igs", course: "ma" });

        expect(
          (yield* Outbox.pending).map((command) => command.mode),
          driver,
        ).toEqual(["Mutate"]);
      }),
    ),
  );

  it.effect("a failure between the overlay and the outbox leaves neither", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        yield* sql`
          create trigger outbox_full before insert on sync_outbox
          begin select raise(abort, 'disk full'); end
        `;

        const exit = yield* Effect.exit(create("n1", "Vokabeln"));

        expect(Exit.isFailure(exit), driver).toBe(true);
        expect(yield* overlay, driver).toEqual([]);
        expect(yield* Outbox.pending, driver).toEqual([]);
        expect((yield* Outbox.meta).lastMutationId, driver).toBe(0);
      }),
    ),
  );

  it.effect("the device refuses before queueing: ids, spaces, roles and the mutator", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        yield* Devices.space("nb-shared", "notebook", "guest");

        expect(yield* outcome(create("t1", "Mathe", "")), driver).toBe("Sync.InvalidArgs");
        expect(yield* outcome(create("t1", "Mathe", "nb-tom")), driver).toBe("Sync.NotMember");
        expect(yield* outcome(create("g1", "Mathe", "nb-shared")), driver).toBe("Sync.NotAllowed");

        for (const id of ["n1", "n2", "n3"]) yield* create(id, "Mathe");

        expect(yield* outcome(create("n4", "Mathe")), driver).toBe("Notes.Full");
        expect(yield* mutationIds, driver).toEqual([1, 2, 3]);
        expect(yield* overlay, driver).toEqual([{ id: "n1" }, { id: "n2" }, { id: "n3" }]);
      }),
    ),
  );

  it.effect("a command past a bound gets the server's refusal and never enters the outbox", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* Devices.space("igs", "school", "reader");
        yield* Devices.baseRow("igs", "Course", "ma", '{"name":"Mathe"}');
        yield* sync.mutate(Notes.choose, { notebook: "nb-lena", school: "igs", course: "ma" });

        const comment = (text: string) =>
          sync.mutate(Notes.comment, { notebook: "nb-lena", course: "ma", comment: text });

        const ids = Array.from({ length: Bounds.maxSealedWrites + 1 }, (_, index) =>
          Notes.NoteId.make(`n${index}`),
        );

        const invalidArgs = Refusal.InvalidArgs.make({ mutator: "choice.comment", version: 1 });

        expect(yield* Effect.flip(comment("x".repeat(Bounds.maxArgsBytes))), driver).toEqual(
          invalidArgs,
        );
        expect(yield* Effect.flip(comment("\u0000")), driver).toEqual(invalidArgs);
        expect(
          yield* Effect.flip(sync.mutate(Notes.createMany, { notebook: "nb-lena", ids })),
          driver,
        ).toEqual(Refusal.TooLarge.make({ space: "nb-lena", id: "n0" }));
        expect(
          yield* Effect.flip(
            sync.mutate(Notes.createMany, {
              notebook: "nb-lena",
              ids: [Notes.NoteId.make("n\u0000")],
            }),
          ),
          driver,
        ).toEqual(Refusal.BadEnvelope.make({ space: "nb-lena", id: "?" }));
        expect(yield* mutationIds, driver).toEqual([1]);
        expect(yield* overlay, driver).toEqual([{ id: "ma" }]);

        yield* comment("Leistungskurs");
        yield* sync.mutate(Notes.createMany, { notebook: "nb-lena", ids: ids.slice(1) });

        expect(yield* mutationIds, driver).toEqual([1, 2, 3]);
      }),
    ),
  );

  it.effect("a readable command that reads a note, or a stranger's mutator, dies", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* create("n1", "Mathe");

        const leak = yield* Effect.exit(
          sync.mutate(Notes.chooseByNote, { notebook: "nb-lena", id: Notes.NoteId.make("n1") }),
        );

        const stranger = yield* Effect.exit(
          sync.mutate(
            { ...Notes.create },
            { notebook: "nb-lena", id: Notes.NoteId.make("n2"), title: "Deutsch" },
          ),
        );

        expect(Exit.hasDies(leak), driver).toBe(true);
        expect(Exit.hasDies(stranger), driver).toBe(true);
        expect(yield* mutationIds, driver).toEqual([1]);
      }),
    ),
  );

  it.effect("a write invalidates the tables it wrote, and a refused one nothing", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        const invalidated: Array<string> = [];

        for (const table of ["Note", "Choice"]) {
          reactivity.registerUnsafe([table], () => invalidated.push(table));
        }

        yield* create("n1", "Vokabeln");
        yield* Effect.flip(create("t1", "Mathe", "nb-tom"));

        expect(invalidated, driver).toEqual(["Note"]);
      }),
    ),
  );
});

describe("SyncClient.mutateAll", () => {
  const note = (id: string, title: string, notebook = "nb-lena") =>
    SyncClient.call(Notes.create, { notebook, id: Notes.NoteId.make(id), title });

  it.effect("a failure in the third command queues none of them", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        const sql = yield* SqlClient.SqlClient;
        const reactivity = yield* Reactivity.Reactivity;
        const refreshed: Array<string> = [];

        for (const key of ["Note", SyncClient.keys.outbox]) {
          reactivity.registerUnsafe([key], () => refreshed.push(key));
        }

        const nothingQueued = Effect.gen(function* () {
          expect(yield* overlay, driver).toEqual([]);
          expect(yield* Outbox.pending, driver).toEqual([]);
          expect((yield* Outbox.meta).lastMutationId, driver).toBe(0);
          expect((yield* sync.status.get).waiting, driver).toBe(0);
          expect(refreshed, driver).toEqual([]);
        });

        const withThird = (third: ReturnType<typeof note>) =>
          sync.mutateAll([note("n1", "Mathe"), note("n2", "Deutsch"), third, note("n4", "Kunst")]);

        for (const [third, tag] of [
          [note("n1", "Mathe"), "Tx.RowExists"],
          [note("t1", "Mathe", "nb-tom"), "Sync.NotMember"],
          [note("t1", "Mathe", ""), "Sync.InvalidArgs"],
        ] as const) {
          expect(yield* outcome(withThird(third)), driver).toBe(tag);
          yield* nothingQueued;
        }

        yield* sql`
          create trigger outbox_full before insert on sync_outbox when new.mutation_id = 3
          begin select raise(abort, 'disk full'); end
        `;

        const exit = yield* Effect.exit(withThird(note("n3", "Kunst")));

        expect(Exit.isFailure(exit), driver).toBe(true);
        yield* nothingQueued;
      }),
    ),
  );

  it.effect("each command runs on the rows before it, and the screens refresh once", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        const reactivity = yield* Reactivity.Reactivity;
        const refreshes: Record<string, number> = {};

        for (const key of ["Note", "Pin", SyncClient.keys.outbox]) {
          reactivity.registerUnsafe([key], () => (refreshes[key] = (refreshes[key] ?? 0) + 1));
        }

        const id = Notes.NoteId.make("n1");
        yield* create("n0", "Kunst");

        const queued = yield* sync.mutateAll([
          note("n1", "Vokabeln"),
          SyncClient.call(Notes.rename, { notebook: "nb-lena", id, title: "Vokabeln 2" }),
          SyncClient.call(Notes.pin, {
            notebook: "nb-lena",
            id: Notes.PinId.make("p1"),
            title: "Mathe",
          }),
          SyncClient.call(Notes.rename, { notebook: "nb-lena", id, title: "Vokabeln 3" }),
          // The note's own command still waits, from before this call.
          SyncClient.call(Notes.rename, {
            notebook: "nb-lena",
            id: Notes.NoteId.make("n0"),
            title: "Kunst 2",
          }),
        ]);

        expect(
          queued.map((mutation) => mutation.mutationId),
          driver,
        ).toEqual([2, 3, 4, 5, 6]);
        expect(
          (yield* Outbox.pending).map((command) => [
            command.mutationId,
            command.name,
            command.writes?.map((write) => write.base),
          ]),
          driver,
        ).toEqual([
          [1, "note.create", [Command.Absent.make({})]],
          [2, "note.create", [Command.Absent.make({})]],
          [3, "note.rename", [Command.AfterMutation.make({ mutationId: 2 })]],
          [4, "pin.create", [Command.Absent.make({})]],
          [5, "note.rename", [Command.AfterMutation.make({ mutationId: 3 })]],
          [6, "note.rename", [Command.AfterMutation.make({ mutationId: 1 })]],
        ]);
        expect(
          (yield* notes).map((row) => row.title),
          driver,
        ).toEqual(["Kunst 2", "Vokabeln 3"]);
        // Once for the note before, once for the whole call.
        expect(refreshes, driver).toEqual({ Note: 2, Pin: 1, [SyncClient.keys.outbox]: 2 });
        expect((yield* sync.status.get).waiting, driver).toBe(6);

        expect(yield* sync.mutateAll([]), driver).toEqual([]);
        expect(yield* mutationIds, driver).toEqual([1, 2, 3, 4, 5, 6]);
      }),
    ),
  );
});

const NoteRow = Schema.Struct({
  space: Schema.String,
  id: Schema.String,
  title: Schema.String,
  done: Schema.NullOr(Schema.Boolean),
});

const notesIn = SyncQuery.make({
  tables: [Notes.Note],
  query: (db, notebook: string) =>
    db
      .select()
      .from(NotesDevice.Note)
      .where(eq(NotesDevice.Note.space, Ids.SpaceId.make(notebook))),
  result: NoteRow,
});

describe("SyncQuery.family", () => {
  it.effect("an atom over a table shows a write to it", () =>
    Effect.forEach(
      Devices.drivers,
      (driver) =>
        Effect.gen(function* () {
          const registry = AtomRegistry.make();
          yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));

          const runtime = Devices.space("nb-lena", "notebook", "owner").pipe(
            Layer.effectDiscard,
            Layer.provideMerge(engine),
            Layer.provideMerge(Devices.database(driver)),
            Atom.runtime,
          );

          const atom = SyncQuery.family(runtime, notesIn)("nb-lena");

          const write = runtime.fn((title: string) =>
            Effect.flatMap(SyncClient.Service, (sync) =>
              sync.mutate(Notes.create, {
                notebook: "nb-lena",
                id: Notes.NoteId.make("n1"),
                title,
              }),
            ),
          );

          registry.mount(atom);
          expect(yield* AtomRegistry.getResult(registry, atom), driver).toEqual([]);
          registry.set(write, "Vokabeln");

          const shown = yield* AtomRegistry.toStream(registry, atom).pipe(
            Stream.filter(AsyncResult.isSuccess),
            Stream.map((result) => result.value),
            Stream.filter((rows) => rows.length > 0),
            Stream.runHead,
          );

          expect(shown, driver).toEqual(
            Option.some([{ space: "nb-lena", id: "n1", title: "Vokabeln", done: null }]),
          );
        }).pipe(Effect.scoped),
      { concurrency: 1, discard: true },
    ),
  );
});

describe("SyncQuery.family's atom", () => {
  it("holds its value when a rerun reads equal rows, so nothing downstream runs again", () => {
    const runtime = Atom.runtime(engine.pipe(Layer.provideMerge(Devices.database("sqlite-wasm"))));
    const atom = SyncQuery.family(runtime, notesIn)("nb-lena");

    const read = (title: string) =>
      AsyncResult.success([{ space: "nb-lena", id: "n1", title, done: null }], { waiting: true });

    expect(atom.equals(read("Vokabeln"), read("Vokabeln"))).toBe(true);
    expect(atom.equals(read("Vokabeln"), read("Mathe"))).toBe(false);
  });
});

describe("SyncClient restarts", () => {
  it.effect("a new engine on the same database keeps the client id and numbers on", () =>
    Effect.forEach(
      Devices.drivers,
      (driver) =>
        Effect.gen(function* () {
          yield* Devices.space("nb-lena", "notebook", "owner");

          const before = yield* create("n1", "Mathe").pipe(
            Effect.andThen(Outbox.meta),
            Effect.provide(engine),
            Effect.scoped,
          );

          const { mutationId } = yield* Effect.scoped(
            Effect.provide(create("n2", "Deutsch"), engine),
          );

          expect(mutationId, driver).toBe(2);
          expect((yield* Outbox.meta).clientId, driver).toBe(before.clientId);
          expect(yield* notes, driver).toHaveLength(2);
        }).pipe(Effect.provide(Devices.database(driver)), Effect.scoped),
      { concurrency: 1, discard: true },
    ),
  );
});

describe("SyncClient.refresh", () => {
  it.effect("ends once the engine has closed", () =>
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const sync = Context.get(yield* Layer.buildWithScope(engine, scope), SyncClient.Service);
      yield* Scope.close(scope, Exit.void);

      const refreshed = yield* sync.refresh.pipe(
        Effect.timeoutOption("1 second"),
        Effect.forkChild,
      );

      yield* TestClock.adjust("1 second");

      expect(Option.isSome(yield* Fiber.join(refreshed))).toBe(true);
    }).pipe(Effect.provide(Devices.database(Devices.drivers[0])), Effect.scoped),
  );
});

const encodeReason = Schema.encodeEffect(Refusal.Engine);

describe("SyncClient refusals", () => {
  /** A refused command as a settled pull leaves it, here for a notebook the device may not know. */
  const seedRefusal = (notebook: string) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const args = `{"id":"n1","notebook":"${notebook}","title":"Vokabeln"}`;

      yield* sql`
        insert into sync_rejected_command (client_id, mutation_id, name, version, args, at, reason)
        values ('client-old', 7, 'note.create', 1, ${args}, 0,
          '{"_tag":"Sync.NotMember","space":"nb-lena"}')
      `;

      return {
        clientId: "client-old",
        mutationId: 7,
        name: "note.create",
        version: 1,
        args: { id: "n1", notebook, title: "Vokabeln" },
        at: 0,
        reason: yield* encodeReason(Refusal.NotMember.make({ space: "nb-lena" })),
      } satisfies Outbox.Rejected;
    });

  it.effect("a refusal is redone once from its stored arguments, or dismissed", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        const refused = yield* seedRefusal("nb-lena");

        expect(yield* SyncClient.refusals.run(), driver).toEqual([refused]);

        const [first, second] = yield* Effect.all([sync.redo(refused), sync.redo(refused)], {
          concurrency: 1,
        });

        expect(
          Option.map(first, (mutation) => mutation.mutationId),
          driver,
        ).toEqual(Option.some(1));
        expect(second, driver).toEqual(Option.none());
        expect(yield* Outbox.pending, driver).toHaveLength(1);
        expect((yield* Outbox.pending)[0]?.args, driver).toEqual(refused.args);
        expect(yield* SyncClient.refusals.run(), driver).toEqual([]);

        yield* sync.dismiss(yield* seedRefusal("nb-lena"));

        expect(yield* SyncClient.refusals.run(), driver).toEqual([]);
        expect(yield* Outbox.pending, driver).toHaveLength(1);
      }),
    ),
  );

  it.effect("a redo the device refuses keeps the refusal", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        const refused = yield* seedRefusal("nb-tom");

        expect(yield* outcome(sync.redo(refused)), driver).toBe("Sync.NotMember");
        expect(yield* SyncClient.refusals.run(), driver).toEqual([refused]);
        expect(yield* Outbox.pending, driver).toEqual([]);
      }),
    ),
  );
});

describe("SyncClient.mutateOrFile", () => {
  /** A note for a notebook the device may not know, from a form that is `open` or has gone. */
  const add = (notebook: string, title: string, filing: SyncClient.Filing) =>
    Effect.flatMap(SyncClient.Service, (sync) =>
      sync.mutateOrFile(Notes.create, { notebook, id: Notes.NoteId.make("n1"), title }, filing),
    );

  const gone = { open: () => false };

  const titles = Effect.map(SyncClient.refusals.run(), (refused) =>
    refused.map(({ args, reason }) => [args, reason._tag]),
  );

  const filed = (title: string) => [{ notebook: "nb-tom", id: "n1", title }, "Sync.NotMember"];

  it.effect("files a refusal once its form has gone, and only then", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const shown = yield* outcome(add("nb-tom", "offen", { open: () => true }));

        expect([shown, yield* titles], driver).toEqual(["Sync.NotMember", []]);

        // An open form that can't show this refusal.
        const other = {
          open: (refused: { readonly _tag: string }) => refused._tag !== "Sync.NotMember",
        };

        const mutation = yield* add("nb-tom", "zu", other);

        expect([mutation, yield* titles], driver).toEqual([Option.none(), [filed("zu")]]);
        expect(yield* Outbox.pending, driver).toEqual([]);
      }),
    ),
  );

  it.effect(
    "the newest try about an entry replaces the one filed before, and one that works drops it",
    () =>
      onEachDevice((driver) =>
        Effect.gen(function* () {
          const about = { ...gone, entry: "n1" };

          yield* add("nb-tom", "erst", about);
          yield* add("nb-tom", "dann", about);

          expect(yield* titles, driver).toEqual([filed("dann")]);

          yield* add("nb-lena", "geht", about);

          expect(yield* titles, driver).toEqual([]);
          expect(yield* mutationIds, driver).toEqual([1]);
        }),
      ),
  );

  it.effect("changes without an entry are each kept, and one that works drops none", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        yield* add("nb-tom", "erst", gone);
        yield* add("nb-tom", "dann", gone);
        yield* add("nb-lena", "geht", gone);

        expect(yield* titles, driver).toHaveLength(2);
      }),
    ),
  );

  it.effect("a filed command is redone or dismissed like one the server refused", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        yield* add("nb-tom", "nochmal", { ...gone, entry: "n1" });
        const at = SyncClient.filed(Notes.create, "n1");

        expect(yield* outcome(sync.redo(at)), driver).toBe("Sync.NotMember");
        expect(yield* titles, driver).toEqual([filed("nochmal")]);

        yield* Devices.space("nb-tom", "notebook", "owner");

        expect(Option.isSome(yield* sync.redo(at)), driver).toBe(true);
        expect([yield* titles, yield* mutationIds], driver).toEqual([[], [1]]);

        yield* add("nb-otto", "weg", { ...gone, entry: "n1" });
        yield* sync.dismiss(at);

        expect(yield* titles, driver).toEqual([]);
      }),
    ),
  );

  it.effect("text that can't be stored as canonical JSON is filed as it was typed", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const title = "Vokabeln \ud83d";
        yield* add("nb-lena", title, gone);

        expect(yield* titles, driver).toEqual([
          [{ notebook: "nb-lena", id: "n1", title }, "CanonicalJson.Unrepresentable"],
        ]);
      }),
    ),
  );
});

describe("SyncClient.mutateAllOrFile", () => {
  /** A note with two photographed sheets, as a homework with its photos. */
  const withPhotos = Effect.fnUntraced(function* (
    notebook: string,
    open: () => boolean,
    photosIn = notebook,
  ) {
    const sync = yield* SyncClient.Service;

    const sealed = yield* Effect.orDie(
      Effect.forEach([1, 2], (fill) => SealedBlob.seal(new Uint8Array(9).fill(fill)), {
        concurrency: 1,
      }).pipe(Effect.provide(TestCrypto.layer("photos"))),
    );

    const refs = sealed.map(({ hash, key }) => ({
      blob: hash,
      key,
      type: "image/jpeg",
      width: 4,
      height: 3,
    }));

    const answers = sync.mutateAllOrFile(
      [
        SyncClient.call(Notes.create, { notebook, id: Notes.NoteId.make("n4"), title: "Tafel" }),
        ...Arr.zipWith(refs, sealed, (photo, blob) =>
          SyncClient.call(
            Notes.photograph,
            { notebook: photosIn, id: Notes.SheetId.make(photo.blob), title: "Foto", photo },
            { blobs: [blob] },
          ),
        ),
      ],
      { open },
    );

    /** What a screen shows of each photo. */
    const files = Effect.forEach(refs, (ref) => sync.file(ref), { concurrency: 1 }).pipe(
      Effect.map((all) => all.map((file) => (file._tag === "Here" ? [...file.bytes] : file._tag))),
    );

    return { refs, answers, files };
  });

  const here = [Array.from({ length: 9 }, () => 1), Array.from({ length: 9 }, () => 2)];

  const reasons = Effect.map(SyncClient.refusals.run(), (refused) =>
    refused.map(({ name, reason }) => [name, reason._tag]),
  );

  const fill = Effect.forEach(["n1", "n2", "n3"], (id) => create(id, id), { concurrency: 1 });

  it.effect("files each refused command with its photos, which a retry still has", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;
        const { answers, files, refs } = yield* withPhotos("nb-tom", () => false);

        expect(yield* answers, driver).toEqual([Option.none(), Option.none(), Option.none()]);
        expect(yield* reasons, driver).toEqual([
          ["note.create", "Sync.NotMember"],
          ["sheet.photograph", "Sync.NotMember"],
          ["sheet.photograph", "Sync.NotMember"],
        ]);
        // As after a pull or a restart, which forget the photos nothing names.
        yield* BlobCache.sweep;
        expect(yield* files, driver).toEqual(here);

        yield* Devices.space("nb-tom", "notebook", "owner");

        for (const refused of yield* SyncClient.refusals.run()) yield* sync.redo(refused);

        expect([yield* reasons, yield* files], driver).toEqual([[], here]);

        // Each goes up before its command, in the order the student took them.
        const next = yield* BlobCache.nextUpload;

        expect(
          Option.map(next, ({ hash }) => hash),
          driver,
        ).toEqual(Option.fromNullishOr(refs[0]?.blob));
      }),
    ),
  );

  it.effect("a dismissed refusal lets its photo go", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        const { answers, files } = yield* withPhotos("nb-tom", () => false);
        yield* answers;
        const [, first] = yield* SyncClient.refusals.run();

        if (first === undefined) return yield* Effect.die("nothing was filed");
        yield* (yield* SyncClient.Service).dismiss(first);
        yield* BlobCache.sweep;

        expect(yield* files, driver).toEqual(["Coming", here[1]]);
      }),
    ),
  );

  it.effect("queues what can go when another command of the call is refused", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        yield* fill;
        const { answers, files } = yield* withPhotos("nb-lena", () => false);

        expect((yield* answers).map(Option.isSome), driver).toEqual([false, true, true]);
        expect(yield* reasons, driver).toEqual([["note.create", "Notes.Full"]]);
        expect([yield* mutationIds, yield* files], driver).toEqual([[1, 2, 3, 4, 5], here]);
      }),
    ),
  );

  it.effect("keeps nothing of a call whose form is open to show the refusal", () =>
    onEachDevice((driver) =>
      Effect.gen(function* () {
        // The note alone would go, but the student still sees the form and presses again.
        const { answers, files } = yield* withPhotos("nb-lena", () => true, "nb-tom");

        expect(yield* outcome(answers), driver).toBe("Sync.NotMember");
        expect([yield* reasons, yield* mutationIds, yield* notes], driver).toEqual([[], [], []]);
        expect(yield* files, driver).toEqual(["Coming", "Coming"]);
      }),
    ),
  );
});

describe("SyncClient online", () => {
  const ChooseArgs = Schema.Struct({ course: Schema.String });
  const decodeChoose = Schema.decodeUnknownEffect(ChooseArgs);

  /** A server that applies every push and returns the applied choices and the school's courses. */
  const server = Effect.gen(function* () {
    const pushed: Array<number> = [];
    const choices = new Map<number, string>();
    const pulled = yield* Queue.unbounded<void>();

    const handlers = Protocol.Rpcs.toLayer({
      "Sync.push": (request) =>
        Effect.gen(function* () {
          for (const command of request.commands) {
            pushed.push(command.mutationId);

            if (command._tag === "Mutate") {
              choices.set(
                command.mutationId,
                (yield* Effect.orDie(decodeChoose(command.args))).course,
              );
            }
          }

          return {
            lastMutationId: Math.max(0, ...choices.keys()),
            outcomes: request.commands.map((command) =>
              Protocol.Applied.make({ mutationId: command.mutationId }),
            ),
          };
        }),
      "Sync.pull": () =>
        Effect.gen(function* () {
          yield* Queue.offer(pulled, undefined);

          return {
            syncEpoch: "epoch-1",
            spaces: [
              {
                id: "nb-lena",
                kind: "notebook",
                role: "owner",
                version: choices.size,
                keyEpoch: null,
              },
              { id: "igs", kind: "school", role: "reader", version: 1, keyEpoch: null },
            ],
            patches: [
              {
                space: "igs",
                reset: true,
                to: 1,
                ops: [
                  {
                    tbl: "Course",
                    id: "ma",
                    version: 1,
                    row: Protocol.Readable.make({ data: { name: "Mathe" } }),
                  },
                ],
              },
              {
                space: "nb-lena",
                reset: true,
                to: choices.size,
                ops: [...choices.values()].map((course) => ({
                  tbl: "Choice",
                  id: course,
                  version: choices.size,
                  row: Protocol.Readable.make({ data: { course } }),
                })),
              },
            ],
            removed: [],
            lastMutationId: Math.max(0, ...choices.keys()),
            refusals: [],
            more: false,
          };
        }),
      "Sync.events": () => Stream.never,
    });

    const transport = Ports.Transport.of({
      connect: () =>
        Effect.gen(function* () {
          const link = yield* Link.make(() => Effect.void);
          yield* Network.serveSocket(Protocol.Rpcs, link.server).pipe(
            Effect.provide(handlers),
            Effect.forkScoped,
          );

          return yield* WebSocketTransport.fromSocket(link.device, Devices.noBlobs);
        }),
    });

    return { pushed, pulled, transport };
  });

  it.effect("a write leaves for the server by itself and settles", () =>
    Effect.forEach(
      Devices.drivers,
      (driver) =>
        Effect.gen(function* () {
          const { pushed, pulled, transport } = yield* server;

          const online = SyncClient.layer(Notes.schema).pipe(
            Layer.provideMerge(
              Layer.mergeAll(
                Devices.session,
                Devices.secrets,
                TestCrypto.layer("device"),
                Layer.succeed(Ports.Lifecycle, {
                  changes: Stream.make({ foreground: true, online: true }),
                }),
                Layer.succeed(Ports.Transport, transport),
              ),
            ),
            Layer.provideMerge(Devices.database(driver)),
          );

          yield* Effect.gen(function* () {
            const sync = yield* SyncClient.Service;

            const idle = sync.status.changes.pipe(
              Stream.filter((status) => !status.pulling && !status.pushing),
              Stream.runHead,
            );

            // The first round after connecting pulls the spaces and the school.
            yield* TestClock.adjust(Supervisor.debounce);
            yield* Queue.take(pulled);
            yield* idle;

            const { confirmed } = yield* sync.mutate(Notes.choose, {
              notebook: "nb-lena",
              school: "igs",
              course: "ma",
            });

            yield* TestClock.adjust(Supervisor.debounce);
            yield* confirmed;

            expect(pushed, driver).toEqual([1]);
            expect(yield* Outbox.pending, driver).toEqual([]);
            expect(yield* overlay, driver).toEqual([]);
            expect((yield* sync.status.get).connection, driver).toBe("online");
          }).pipe(Effect.provide(online));
        }).pipe(Effect.scoped),
      { concurrency: 1, discard: true },
    ),
  );
});
