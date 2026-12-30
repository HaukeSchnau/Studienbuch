import { RegistryContext } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import { Course, Homework, Notebook } from "@stu/core";
import { Ports, SyncClient } from "@stu/sync/client";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { Text } from "react-native";

import RootLayout from "../../app/_layout.tsx";
import { AuthApiTesting } from "../../infra/auth/AuthApiTesting.ts";
import { SessionStore } from "../../infra/auth/SessionStore.ts";
import { HandOver } from "../../infra/device/HandOver.ts";
import { Names } from "../../infra/device/Names.ts";
import { DeviceSessions } from "../../infra/keychain/DeviceSessions.ts";
import { Keychain } from "../../infra/keychain/Keychain.ts";
import { PdfFile } from "../../infra/pdf/PdfFile.ts";
import { JpegTesting } from "../../infra/photos/JpegTesting.ts";
import { Photos } from "../../infra/photos/Photos.ts";
import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { Layers } from "../../infra/runtime/Layers.ts";
import { AccountEngineTesting } from "../../infra/runtime/AccountEngineTesting.ts";
import { render } from "../../infra/testing/render.tsx";
import { AppLockState } from "../app-lock/AppLockState.ts";
import { EntriesState } from "../export/EntriesState.ts";
import { SchoolEndedGate } from "./AccountGates.tsx";
import { AccountState } from "./AccountState.ts";
import { Deletion } from "./Deletion.ts";
import { DeletionServer } from "./DeletionServer.ts";
import { SchoolEndedScreen } from "./SchoolEndedScreen.tsx";

// The last step of a student whose school left Studienbuch while the phone was off: the device
// keeps the entries for the PDF until "Weiter" (docs/product/scenarios/school-exit.md).

const passed = "2020-07-31";

const afterTheDay = TestClock.setTime(
  DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-24T08:00:00Z")),
);

const json = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const signIn = (accountId: string, publicComputer = false) =>
  Effect.flatMap(SessionStore.Service, (store) =>
    store.signedIn(
      { accountId, token: Redacted.make(`token-${accountId}`), demo: false },
      publicComputer,
    ),
  );

const engineOf = (accountId: string) =>
  Effect.flatMap(AccountEngine.Engines, (engines) => engines.context(accountId));

/** A notebook with one homework, opened on this device or never, at a school that ends `endsOn`. */
const seed = Effect.fn("Test.seed")(function* (
  accountId: string,
  { endsOn, opened }: { readonly endsOn: string | undefined; readonly opened: boolean },
) {
  const engine = yield* engineOf(accountId);
  yield* Context.get(engine, SyncClient.Service).setOffline(true);
  const sql = Context.get(engine, SqlClient.SqlClient);
  const notebook = `nb-${accountId}`;

  if (opened) {
    yield* Context.get(engine, Ports.DeviceSecrets).set("root-key", new Uint8Array(32).fill(7));
  }

  yield* sql`
    insert into sync_space (id, kind, role, version, synced_at, first_synced_at) values
      (${notebook}, 'notebook', 'owner', 1, 0, 0), ('demo', 'school', 'reader', 1, 0, 0)
  `;

  const rows = [
    [notebook, "Notebook", notebook, { schoolId: "demo" }],
    [
      notebook,
      "Homework",
      "hw-1",
      {
        courseId: "ma",
        title: "Vokabeln Kapitel 3",
        assignedOn: "2026-12-01",
        dueOn: "2026-12-08",
      },
    ],
    ["demo", "School", "demo", { name: "Demo-Gymnasium", timeZone: "Europe/Berlin" }],
    ...(endsOn === undefined ? [] : [["demo", "SchoolEnd", "demo", { endsOn }] as const]),
  ] as const;

  for (const [space, table, id, data] of rows) {
    yield* sql`
      insert into base_row (space, tbl, id, version, data)
      values (${space}, ${table}, ${id}, 1, ${json(data)})
    `;
  }
});

const device = (name: string) =>
  AccountEngine.engines.pipe(
    Layer.provideMerge(SessionStore.layer),
    Layer.provideMerge(Layers.device({ name })),
    Layer.provideMerge(AuthApiTesting.layer({ signOut: () => Effect.void })),
    Layer.provideMerge(AtomRegistry.layer),
  );

/** Reads or writes the account's own key-value store, which holds its drafts and settings. */
const keptIn = <A, E>(
  accountId: string,
  use: (store: KeyValueStore.KeyValueStore) => Effect.Effect<A, E>,
) =>
  Effect.flatMap(engineOf(accountId), (engine) =>
    Effect.flatMap(KeyValueStore.KeyValueStore, use).pipe(
      Effect.provide(KeyValueStore.layerSql().pipe(Layer.provide(Layer.succeedContext(engine)))),
    ),
  );

const holding = Effect.map(
  Effect.flatMap(SessionStore.Service, (store) => store.current),
  Option.map((signed) => signed.schoolEnded),
);

// Only the school's end holds the wipe back, and only where the student can still save something.
it.effect.each([
  { name: "told", held: true },
  // The server didn't note why, so the day the device holds decides.
  { name: "ended", why: "perhapsSchoolEnded", endsOn: passed, held: true },
  { name: "not-yet", why: "perhapsSchoolEnded", endsOn: "2099-07-31", wiped: "accountDeleted" },
  { name: "no-notice", why: "perhapsSchoolEnded", wiped: "accountDeleted" },
  // The device missed that the exit was cancelled, and the student deleted the account elsewhere.
  { name: "own", why: "accountDeleted", endsOn: passed, wiped: "accountDeleted" },
  { name: "removed", why: "deviceRemoved", endsOn: passed, wiped: "deviceRemoved" },
  { name: "never-opened", opened: false, wiped: "schoolEnded" },
  { name: "public", publicComputer: true, wiped: "schoolEnded" },
] as const)("the entries wait for the last step only at the school's end: $name", (row) =>
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    const accountId = `last-${row.name}`;
    yield* afterTheDay;

    yield* signIn(accountId, "publicComputer" in row);
    yield* seed(accountId, {
      endsOn: "endsOn" in row ? row.endsOn : undefined,
      opened: !("opened" in row),
    });

    // "Konto löschen" failed here before, and the account stood.
    registry.set(AccountState.deletionProblem, Option.some("not-fresh"));
    const why = "why" in row && row.why !== undefined ? row.why : "schoolEnded";
    yield* AccountState.leaveEnded(accountId, why);

    const now = { held: yield* holding, wiped: registry.get(AccountState.wiped) };

    if ("held" in row) {
      const problem = registry.get(AccountState.deletionProblem);

      expect({ ...now, problem }).toEqual({
        held: Option.some(true),
        wiped: Option.none(),
        problem: Option.none(),
      });
    } else {
      expect(now).toEqual({ held: Option.none(), wiped: Option.some(row.wiped) });
    }
  }).pipe(Effect.provide(device(`last-step-${row.name}`))),
);

const keychainEntry = (deviceName: string, accountId: string, name: string) =>
  Effect.flatMap(Keychain.Store, (store) =>
    store.get(
      `secret.${Names.secrets(new URL(window.location.origin), deviceName, accountId)}.${name}`,
    ),
  );

// The student closes the app on the step, and opens it again in flight mode. The server is never
// asked, and what an earlier run kept is still there: the entries, a draft and the key.
it.effect("the step comes back after a restart with everything, and its wipe leaves nothing", () =>
  Effect.gen(function* () {
    yield* afterTheDay;
    const name = "last-step-restart";
    const accountId = "restart-lena";
    const inRun = Effect.provide(device(name));

    const silent = Layer.succeed(DeletionServer.Service)({
      delete: () => Effect.die("asked to delete"),
      endedBy: () => Effect.die("asked why"),
    });

    const kept = Effect.gen(function* () {
      const engine = yield* engineOf(accountId);

      const homework = yield* Context.get(engine, SqlClient.SqlClient)`
        select id from base_row where tbl = 'Homework'
      `;

      const draft = yield* keptIn(accountId, (store) => store.get("homework-new"));

      return {
        homework: homework.length,
        draft: draft !== undefined,
        key: Option.isSome(yield* keychainEntry(name, accountId, "root-key")),
      };
    });

    yield* Effect.gen(function* () {
      yield* signIn(accountId);
      yield* seed(accountId, { endsOn: passed, opened: true });
      yield* keptIn(accountId, (store) => store.set("homework-new", "Ein Entwurf"));
      yield* AccountState.leaveEnded(accountId, "perhapsSchoolEnded");
    }).pipe(inRun);

    const restarted = yield* Effect.gen(function* () {
      yield* Effect.forkChild(
        Deletion.forgetWhenDeleted(AccountState.leaveEnded).pipe(Effect.provide(silent)),
        { startImmediately: true },
      );

      return { held: yield* holding, kept: yield* kept };
    }).pipe(inRun);

    const wiped = yield* Effect.gen(function* () {
      yield* AccountState.wipeHeld(accountId);
      const left = yield* holding;
      // The same account's storage, opened afresh, shows what the wipe left behind.
      yield* signIn(accountId);

      return { left, held: yield* holding, kept: yield* kept };
    }).pipe(inRun);

    expect({ restarted, wiped }).toEqual({
      restarted: { held: Option.some(true), kept: { homework: 1, draft: true, key: true } },
      wiped: {
        left: Option.none(),
        held: Option.some(false),
        kept: { homework: 0, draft: false, key: false },
      },
    });
  }),
);

/** What the keychain refuses now, by the start of an entry's name. */
class Refusing extends Context.Service<
  Refusing,
  Ref.Ref<{ readonly get: string; readonly set: string }>
>()("@stu/app/features/account/SchoolEndedScreen.browser.test/Refusing") {}

const nothing = { get: "nothing", set: "nothing" };

/** `device` whose keychain refuses what `Refusing` says. */
const refusingDevice = (name: string) =>
  AccountEngine.engines.pipe(
    Layer.provideMerge(SessionStore.layer),
    // Fresh, or it would be the build below, which reads the platform's keychain.
    Layer.provideMerge(Layer.fresh(DeviceSessions.layer)),
    Layer.provideMerge(
      Layer.effect(Keychain.Store)(
        Effect.gen(function* () {
          const store = yield* Keychain.Store;
          const refusing = yield* Refusing;

          const unless = <A,>(
            operation: "get" | "set",
            entry: string,
            run: Effect.Effect<A, Keychain.Unavailable>,
          ) =>
            Effect.flatMap(Ref.get(refusing), (now) =>
              entry.startsWith(now[operation])
                ? Effect.fail(Keychain.Unavailable.make({ operation, cause: "locked" }))
                : run,
            );

          return Keychain.Store.of({
            ...store,
            get: (entry) => unless("get", entry, store.get(entry)),
            set: (entry, value) => unless("set", entry, store.set(entry, value)),
          });
        }),
      ),
    ),
    Layer.provideMerge(Layers.device({ name })),
    Layer.provideMerge(Layer.effect(Refusing)(Ref.make(nothing))),
    Layer.provideMerge(AuthApiTesting.layer({ signOut: () => Effect.void })),
    Layer.provideMerge(AtomRegistry.layer),
  );

// A wipe can't be taken back, so a device that can't open its rows asks itself again rather than
// guess. One that can't keep the note shows the step already, and a clock set back changes neither.
it.effect("a keychain that refuses for a while neither wipes the entries nor opens the app", () =>
  Effect.gen(function* () {
    const name = "last-step-refusing";
    const accountId = "refusing-lena";
    yield* afterTheDay;

    yield* Effect.andThen(
      signIn(accountId),
      seed(accountId, { endsOn: passed, opened: true }),
    ).pipe(Effect.provide(device(name)));

    const seen = yield* Effect.gen(function* () {
      const refusing = yield* Refusing;
      const leave = Effect.exit(AccountState.leaveEnded(accountId, "perhapsSchoolEnded"));

      const tried = Effect.map(
        Effect.all([leave, holding], { concurrency: 1 }),
        ([exit, held]) => ({
          done: Exit.isSuccess(exit),
          held,
        }),
      );

      yield* Ref.set(refusing, { ...nothing, get: "database." });
      const unread = yield* tried;
      yield* Ref.set(refusing, { ...nothing, set: "school-ended." });
      const unkept = yield* tried;
      yield* Ref.set(refusing, nothing);
      yield* TestClock.setTime(0);

      return { unread, unkept, kept: yield* tried };
    }).pipe(Effect.provide(refusingDevice(name)));

    const restarted = yield* Effect.provide(holding, device(name));

    expect({ ...seen, restarted }).toEqual({
      unread: { done: false, held: Option.some(false) },
      unkept: { done: false, held: Option.some(true) },
      kept: { done: true, held: Option.some(true) },
      restarted: Option.some(true),
    });
  }),
);

/** The last step as `registry` shows it. */
const step = (registry: AtomRegistry.AtomRegistry, accountId: string) =>
  Effect.acquireDisposable(
    Effect.promise(() =>
      render(
        <RegistryContext.Provider value={registry}>
          <SchoolEndedScreen accountId={accountId} />
        </RegistryContext.Provider>,
      ),
    ),
  );

/** A photo this device never got. */
const elsewhere = {
  blob: "a".repeat(64),
  key: "A".repeat(43),
  type: "image/jpeg",
  width: 2,
  height: 3,
};

/** The next file the page hands to the browser, as `download.web.ts` does. */
const nextDownload = Effect.fn("Test.nextDownload")(function* () {
  const file = Promise.withResolvers<{ readonly name: string; readonly bytes: Uint8Array }>();

  const listen = (event: MouseEvent) => {
    const link = event.target;

    if (!(link instanceof HTMLAnchorElement) || link.download === "") return;

    event.preventDefault();
    file.resolve(
      fetch(link.href)
        .then((answer) => answer.arrayBuffer())
        .then((bytes) => ({ name: link.download, bytes: new Uint8Array(bytes) })),
    );
  };

  yield* Effect.acquireRelease(
    Effect.sync(() => window.addEventListener("click", listen, true)),
    () => Effect.sync(() => window.removeEventListener("click", listen, true)),
  );

  return { file: Effect.promise(() => file.promise) };
});

/** Runs `effect` on this tab's own device, as the app's atoms do. */
const here = <A, E>(
  registry: AtomRegistry.AtomRegistry,
  effect: Effect.Effect<
    A,
    E,
    Layer.Success<typeof AccountEngine.device> | AtomRegistry.AtomRegistry
  >,
) =>
  AtomRegistry.getResult(registry, Atom.runtime(AccountEngine.device).atom(effect), {
    suspendOnWaiting: true,
  });

/** This tab's own device, whose account went with its school. */
const heldHere = Effect.fn("Test.heldHere")(function* (
  registry: AtomRegistry.AtomRegistry,
  accountId: string,
) {
  // Every test here shares the browser's storage, so the account goes with the test, pass or fail.
  yield* Effect.addFinalizer(() => Effect.orDie(here(registry, AccountState.wipeHeld(accountId))));
  yield* here(registry, signIn(accountId));
  yield* here(registry, seed(accountId, { endsOn: passed, opened: true }));
  yield* here(
    registry,
    Effect.flatMap(SessionStore.Service, (store) => store.holdAtSchoolEnd(accountId)),
  );
});

it.effect("the step stands in for the app, saves the entries without a session, then wipes", () =>
  Effect.gen(function* () {
    const registry = AtomRegistry.make();
    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
    const accountId = "step-lena";
    yield* heldHere(registry, accountId);
    const { file } = yield* nextDownload();

    const view = yield* Effect.acquireDisposable(
      Effect.promise(() =>
        render(
          <RegistryContext.Provider value={registry}>
            <SchoolEndedGate>
              <Text>Moin!</Text>
            </SchoolEndedGate>
          </RegistryContext.Provider>,
        ),
      ),
    );

    const app = view.getByText("Moin!");
    const save = view.getByRole("button", { name: "Einträge sichern" });

    yield* Effect.promise(async () => {
      await expect
        .element(view.getByRole("heading", { name: "Studienbuch ist an deiner Schule beendet." }))
        .toBeVisible();
      await expect.element(app).not.toBeInTheDocument();
      await expect.element(save).toBeEnabled();
    });

    const source = registry.get(EntriesState.source(accountId));

    yield* Effect.promise(() => save.click());
    const { name, bytes } = yield* file;

    // A sign-out confirmed just before the end came, which would delete the last copy.
    registry.mount(AccountState.signOut);
    registry.set(AccountState.signOut, Option.none());
    yield* Effect.exit(
      AtomRegistry.getResult(registry, AccountState.signOut, { suspendOnWaiting: true }),
    );
    yield* Effect.promise(() => expect.element(save).toBeVisible());

    yield* Effect.promise(async () => {
      await view.getByRole("button", { name: "Weiter" }).click();
      await expect.element(app).toBeVisible();
    });

    expect({
      entries: source.pipe(
        AsyncResult.value,
        Option.flatten,
        Option.map((held) => held.homework.map((each) => each.title)),
      ),
      name: /^Studienbuch-Eintraege-.*\.pdf$/.test(name),
      pdf: new TextDecoder().decode(bytes.slice(0, 5)),
      wiped: registry.get(AccountState.wiped),
      current: AsyncResult.value(registry.get(AccountState.current)),
    }).toEqual({
      entries: Option.some(["Vokabeln Kapitel 3"]),
      name: true,
      pdf: "%PDF-",
      wiped: Option.some("schoolEnded"),
      current: Option.some(Option.none()),
    });
  }).pipe(Effect.scoped),
);

// The step offers every entry as a file, so whoever holds the phone must unlock it first, and
// "Abmelden" there would let whoever can't delete the last copy.
it.effect("the app lock stands before the step, and opens on it", () =>
  Effect.gen(function* () {
    // A phone with a screen lock, which a browser never has.
    const registry = AtomRegistry.make({
      initialValues: [
        [AppLockState.method, AsyncResult.success("biometrics"), { skipInitialRun: true }],
      ],
    });

    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
    registry.mount(AppLockState.method);
    const accountId = "locked-lena";
    yield* heldHere(registry, accountId);

    // As the switch on Profil keeps it (`AppLockState.turn`).
    yield* here(
      registry,
      keptIn(accountId, (store) => store.set("app-lock", json(true))),
    );

    const view = yield* Effect.acquireDisposable(
      Effect.promise(() =>
        render(<Text>Moin!</Text>, {
          routes: {
            _layout: () => (
              <RegistryContext.Provider value={registry}>
                <RootLayout />
              </RegistryContext.Provider>
            ),
          },
        }),
      ),
    );

    const shown = () =>
      ["heading", "button"].flatMap((role) =>
        view
          .getByRole(role)
          .elements()
          .map((each) => each.textContent),
      );

    const titled = (name: string) =>
      Effect.promise(() => expect.element(view.getByRole("heading", { name })).toBeVisible());

    yield* titled("Studienbuch ist gesperrt");
    yield* Effect.promise(() =>
      expect.poll(shown).toEqual(["Studienbuch ist gesperrt", "Entsperren"]),
    );
    registry.set(AppLockState.on(accountId), false);
    yield* titled("Studienbuch ist an deiner Schule beendet.");
    yield* Effect.promise(() =>
      expect
        .poll(shown)
        .toEqual(["Studienbuch ist an deiner Schule beendet.", "Einträge sichern", "Weiter"]),
    );
  }).pipe(Effect.scoped),
);

/**
 * Takes the account's database, which allows one user at a time, once it is this one's turn. `noted`: it
 * held the note of a save that has begun by then.
 */
const holdDatabase = Effect.fn("Test.holdDatabase")(function* (
  registry: AtomRegistry.AtomRegistry,
  accountId: string,
) {
  const held = yield* Deferred.make<boolean>();
  const release = yield* Deferred.make<void>();

  registry.mount(
    Atom.runtime(AccountEngine.app(accountId)).atom(
      Effect.flatMap(SqlClient.SqlClient, (sql) =>
        sql.withTransaction(
          Effect.gen(function* () {
            const notes = yield* sql`
              select id from effect_key_value_store where id = 'entries-last-save'
            `;

            yield* Deferred.succeed(held, notes.length > 0);
            yield* Deferred.await(release);
          }),
        ),
      ),
    ),
  );

  const noted = yield* Deferred.await(held);

  return { noted, release: Deferred.succeed(release, undefined) };
});

// With many photos the file takes a moment, and "Weiter" deletes what it is made from.
it.effect('"Weiter" waits for a file being made', () =>
  Effect.gen(function* () {
    const accountId = "last-step-saving";
    const { registry } = yield* AccountEngineTesting.offline(accountId, []);
    const view = yield* step(registry, accountId);
    const next = view.getByRole("button", { name: "Weiter" });
    yield* Effect.promise(() => expect.element(next).toBeEnabled());

    // The file reads the account's database, which something else holds for the whole test.
    yield* holdDatabase(registry, accountId);
    registry.set(EntriesState.save(accountId), "with-photos");
    yield* Effect.promise(() => expect.element(next).toBeDisabled());
  }).pipe(Effect.scoped),
);

// The iPhone's Safari opens the file in the app's own tab, and coming back loads the app anew, with
// only what the device stored.
it.effect("what the last file lacks stands without the app's memory, until one is complete", () =>
  Effect.gen(function* () {
    const registry = AtomRegistry.make();
    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
    const accountId = "last-step-lacking";
    const lacking = EntriesState.lacking(accountId);
    // The account's database stays open while no screen shows.
    registry.mount(Atom.runtime(AccountEngine.device));
    yield* heldHere(registry, accountId);

    const note =
      "In der PDF fehlt ein Foto, weil es nicht auf diesem Gerät ist. Vielleicht ist es noch auf einem anderen Gerät.";

    /** Opens the step with these photos in the homework, saves the file and closes it again. */
    const save = Effect.fn("Test.save")(function* (
      attachments: ReadonlyArray<typeof elsewhere>,
      noted: boolean,
    ) {
      yield* here(
        registry,
        Effect.flatMap(
          engineOf(accountId),
          (engine) => Context.get(engine, SqlClient.SqlClient)`
            update base_row set data = json_set(data, '$.attachments', json(${json(attachments)}))
            where tbl = 'Homework'
          `,
        ),
      );

      yield* Effect.gen(function* () {
        const { file } = yield* nextDownload();
        const view = yield* step(registry, accountId);
        const button = view.getByRole("button", { name: "Einträge sichern" });
        yield* Effect.promise(() => expect.element(button).toBeEnabled());
        yield* AtomRegistry.getResult(registry, lacking);

        yield* Effect.promise(() =>
          noted
            ? expect.element(view.getByText(note)).toBeVisible()
            : expect.element(view.getByText(note)).not.toBeInTheDocument(),
        );

        yield* Effect.promise(() => button.click());
        yield* file;
      }).pipe(Effect.scoped);

      yield* Effect.promise(() => expect.poll(() => registry.getNodes().has(lacking)).toBe(false));
    });

    yield* save([elsewhere], false);
    yield* save([], true);
    yield* save([], false);
  }).pipe(Effect.scoped),
);

const withPhoto = Schema.decodeSync(Homework.create.args)({
  notebook: Notebook.Id.make("nb-lena"),
  id: Homework.Id.make("6f9619ff-8b86-4011-b42d-00c04fc964ff"),
  courseId: Course.Id.make("c-1"),
  title: "Siehe Foto",
  dueOn: "2026-11-20",
});

// An Android phone without the memory for the photos opens no print view, and "Weiter" would delete
// entries the student takes for saved.
it.effect('a save that failed says so, goes without the photos, and has "Weiter" ask first', () =>
  Effect.gen(function* () {
    const accountId = "last-step-refused";
    const files: Array<HandOver.File> = [];
    let opens = true;

    const print = HandOver.printed((file) => {
      // oxlint-disable-next-line schnau/no-throwing-errors -- the print view refuses as the native module does
      if (!opens) return Promise.reject(new Error("No memory left"));
      files.push(file);

      return Promise.resolve();
    });

    const { registry, result } = yield* AccountEngineTesting.offline(
      accountId,
      [],
      [[PdfFile.handOver, Option.some(print)]],
    );

    const run = <A, E>(effect: Effect.Effect<A, E, AccountEngine.Running>) =>
      result(Atom.runtime(AccountEngine.app(accountId)).atom(effect));

    const { ref, ct } = yield* run(
      Photos.seal({ jpeg: JpegTesting.photo(2, 3), width: 16, height: 24 }),
    );

    const { notebook, id } = withPhoto;

    yield* run(
      Effect.flatMap(SyncClient.Service, (sync) =>
        sync.mutateAll([
          SyncClient.call(Homework.create, withPhoto),
          SyncClient.call(
            Homework.addPhoto,
            { notebook, id, photo: ref },
            { blobs: [{ hash: ref.blob, key: ref.key, ct }] },
          ),
          SyncClient.call(Homework.addPhoto, { notebook, id, photo: { ...ref, ...elsewhere } }),
        ]),
      ),
    );

    yield* here(
      registry,
      Effect.flatMap(SessionStore.Service, (store) => store.holdAtSchoolEnd(accountId)),
    );

    const view = yield* step(registry, accountId);

    const press = (name: string) =>
      Effect.promise(() => view.getByRole("button", { name, exact: true }).click());

    const lacking = view.getByText(/^In der PDF fehlt ein Foto/u);

    const failed = view.getByText(
      "Deine Einträge wurden gerade nicht gesichert, weil sich die Druckansicht nicht geöffnet hat. Versuch es noch einmal. Tipp erst auf „Weiter“, wenn du die PDF hast.",
    );

    const question = view.getByRole("heading", { name: "Einträge löschen?" });

    yield* press("Einträge sichern");
    yield* Effect.promise(() => expect.element(lacking).toBeVisible());
    yield* Effect.promise(() => expect.element(failed).not.toBeInTheDocument());

    // The next file would hold every photo, and it never reaches the student.
    yield* run(
      Effect.flatMap(SyncClient.Service, (sync) =>
        sync.mutate(Homework.removePhoto, { notebook, id, blob: elsewhere.blob }),
      ),
    );
    opens = false;
    yield* press("Einträge sichern");
    yield* Effect.promise(() => expect.element(failed).toBeVisible());
    yield* Effect.promise(() => expect.element(lacking).toBeVisible());

    yield* press("Weiter");
    yield* Effect.promise(() => expect.element(question).toBeVisible());
    yield* press("Noch einmal sichern");
    yield* Effect.promise(() => expect.element(question).not.toBeInTheDocument());
    yield* Effect.promise(() => expect.element(failed).toBeVisible());
    expect(registry.get(AccountState.leaveSchool)).toEqual(AsyncResult.initial());

    opens = true;
    yield* press("Ohne Fotos sichern");
    yield* Effect.promise(() => expect.element(failed).not.toBeInTheDocument());
    yield* Effect.promise(() => expect.element(lacking).toBeVisible());
    const text = (file: HandOver.File) => new TextDecoder("latin1").decode(file.bytes);
    expect(files.map((file) => text(file).includes("/DCTDecode"))).toEqual([true, false]);

    yield* press("Weiter");
    yield* Effect.promise(() => expect.element(question).not.toBeInTheDocument());
    expect(registry.get(AccountState.leaveSchool)).not.toEqual(AsyncResult.initial());
  }).pipe(Effect.scoped),
);

const notSaved = /^Deine Einträge wurden gerade nicht gesichert/u;
const maybeSaved = /^Dieses Gerät weiß nicht, ob deine Einträge gesichert wurden\./u;
const maybeWorked = /^Dieses Gerät weiß nicht, ob das Sichern geklappt hat\./u;

/** This tab's own device at its school's end, whose platform hands files over with `print`. */
const heldWith = Effect.fn("Test.heldWith")(function* (
  accountId: string,
  print: HandOver.HandOver,
) {
  const registry = AtomRegistry.make({
    initialValues: [[PdfFile.handOver, Option.some(print)]],
  });

  yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
  // The account's database stays open while no screen shows.
  registry.mount(Atom.runtime(AccountEngine.device));
  yield* heldHere(registry, accountId);

  yield* here(
    registry,
    Effect.flatMap(
      engineOf(accountId),
      (engine) => Context.get(engine, SqlClient.SqlClient)`
        update base_row set data = json_set(data, '$.attachments', json(${json([elsewhere])}))
        where tbl = 'Homework'
      `,
    ),
  );

  return registry;
});

/** Hands files over to `files`, as a phone does or as a browser, which never says what became of them. */
const handing = (platform: "phone" | "browser", files: Array<HandOver.File>): HandOver.HandOver => {
  const give = (file: HandOver.File) =>
    Effect.sync(() => {
      files.push(file);
    });

  return platform === "phone" ? { give, tellsWithin: Duration.seconds(5) } : { give };
};

/** Once no screen shows, the app has nothing in memory. */
const forgotten = (registry: AtomRegistry.AtomRegistry, accountId: string) =>
  Effect.promise(() =>
    expect
      .poll(() =>
        [EntriesState.save(accountId), EntriesState.failed(accountId)].some((each) =>
          registry.getNodes().has(each),
        ),
      )
      .toBe(false),
  );

// With very many photos Android ends the app rather than failing, a browser's tab may be loaded anew,
// and nobody is left to say so.
it.effect.each(["phone", "browser"] as const)(
  "a save the app never finished on a %s leaves its question, and can be made up for",
  (platform) =>
    Effect.gen(function* () {
      const accountId = `last-step-unfinished-${platform}`;
      const files: Array<HandOver.File> = [];
      const registry = yield* heldWith(accountId, handing(platform, files));

      yield* Effect.gen(function* () {
        const view = yield* step(registry, accountId);
        const button = view.getByRole("button", { name: "Einträge sichern" });
        yield* Effect.promise(() => expect.element(button).toBeEnabled());

        // The database lets in one after the other: this, what the save notes first, and the next
        // one, which keeps the photos from it.
        const before = yield* holdDatabase(registry, accountId);
        yield* Effect.promise(() => button.click());

        yield* Effect.promise(() =>
          expect.poll(() => registry.get(EntriesState.save(accountId)).waiting).toBe(true),
        );

        const photos = yield* Effect.forkScoped(holdDatabase(registry, accountId));
        yield* before.release;
        const held = yield* Fiber.join(photos);
        expect([before.noted, held.noted]).toEqual([false, true]);
        // The app ends here, with all it had in memory.
        yield* Effect.addFinalizer(() => held.release);
      }).pipe(Effect.scoped);

      yield* forgotten(registry, accountId);
      expect(files).toEqual([]);

      const view = yield* step(registry, accountId);
      const next = view.getByRole("button", { name: "Weiter" });
      yield* Effect.promise(() => next.click());
      yield* Effect.promise(() => expect.element(view.getByText(maybeWorked)).toBeVisible());
      yield* Effect.promise(() => expect.element(view.getByText(maybeSaved)).toBeInTheDocument());

      yield* Effect.promise(() =>
        expect
          .element(view.getByRole("button", { name: "Ohne Fotos sichern", includeHidden: true }))
          .toBeInTheDocument(),
      );

      yield* Effect.promise(() =>
        view.getByRole("button", { name: "Noch einmal sichern" }).click(),
      );
      yield* Effect.promise(() => expect.poll(() => files.length).toBe(1));

      yield* Effect.promise(() =>
        expect.element(view.getByText(maybeSaved)).not.toBeInTheDocument(),
      );
    }).pipe(Effect.scoped),
);

it.effect("a save whose screen closes before the device noted it is noted all the same", () =>
  Effect.gen(function* () {
    const accountId = "last-step-closed";
    const registry = yield* heldWith(accountId, handing("phone", []));

    const before = yield* Effect.gen(function* () {
      const view = yield* step(registry, accountId);
      const button = view.getByRole("button", { name: "Einträge sichern" });
      yield* Effect.promise(() => expect.element(button).toBeEnabled());
      const held = yield* holdDatabase(registry, accountId);
      yield* Effect.promise(() => button.click());

      yield* Effect.promise(() =>
        expect.poll(() => registry.get(EntriesState.save(accountId)).waiting).toBe(true),
      );

      return held;
    }).pipe(Effect.scoped);

    yield* forgotten(registry, accountId);
    yield* before.release;

    const view = yield* step(registry, accountId);
    yield* Effect.promise(() => expect.element(view.getByText(maybeSaved)).toBeVisible());
  }).pipe(Effect.scoped),
);

// iOS says what became of the file only as its print sheet closes, and might never.
it.effect("a print view that says nothing yet is no success and no failure", () =>
  Effect.gen(function* () {
    const accountId = "last-step-silent";
    let closes = Promise.withResolvers<void>();
    let opens = true;

    const registry = yield* heldWith(
      accountId,
      HandOver.printed(
        // oxlint-disable-next-line schnau/no-throwing-errors -- the print view refuses as the native module does
        () => (opens ? closes.promise : Promise.reject(new Error("No memory left"))),
        Duration.millis(100),
      ),
    );

    const view = yield* step(registry, accountId);
    const next = view.getByRole("button", { name: "Weiter" });
    const question = view.getByRole("heading", { name: "Einträge löschen?" });
    yield* Effect.promise(() => view.getByRole("button", { name: "Einträge sichern" }).click());
    yield* Effect.promise(() => expect.element(next).toBeDisabled());
    yield* Effect.promise(() => expect.element(next).toBeEnabled());
    yield* Effect.promise(() => expect.element(view.getByText(maybeSaved)).toBeVisible());

    yield* Effect.promise(() =>
      expect.element(view.getByRole("button", { name: "Ohne Fotos sichern" })).toBeVisible(),
    );

    yield* Effect.promise(() => next.click());
    yield* Effect.promise(() => expect.element(question).toBeVisible());
    yield* Effect.promise(() => expect.element(view.getByText(maybeWorked)).toBeVisible());
    yield* Effect.promise(() => view.getByRole("button", { name: "Abbrechen" }).click());

    // A later save fails, and the older one's word comes only then.
    opens = false;
    yield* Effect.promise(() => view.getByRole("button", { name: "Einträge sichern" }).click());
    yield* Effect.promise(() => expect.element(view.getByText(notSaved)).toBeVisible());
    closes.resolve();
    yield* TestClock.withLive(Effect.sleep("200 millis"));
    yield* Effect.promise(() => expect.element(view.getByText(notSaved)).toBeVisible());

    const last = Promise.withResolvers<void>();
    closes = last;
    opens = true;
    yield* Effect.promise(() => view.getByRole("button", { name: "Einträge sichern" }).click());
    yield* Effect.promise(() => expect.element(next).toBeDisabled());
    yield* Effect.promise(() => expect.element(next).toBeEnabled());
    last.resolve();

    yield* Effect.promise(() =>
      expect
        .poll(() => AsyncResult.value(registry.get(EntriesState.failed(accountId))))
        .toEqual(Option.some(Option.none())),
    );
    yield* Effect.promise(() => next.click());
    yield* Effect.promise(() => expect.element(question).not.toBeInTheDocument());
    expect(registry.get(AccountState.leaveSchool)).not.toEqual(AsyncResult.initial());
  }).pipe(Effect.scoped),
);

it.effect('"Weiter" asks where the device can\'t read whether the last save failed', () =>
  Effect.gen(function* () {
    const accountId = "last-step-unreadable";

    const registry = yield* heldWith(
      accountId,
      HandOver.printed(() => Promise.resolve()),
    );

    yield* here(
      registry,
      Effect.flatMap(engineOf(accountId), (engine) => {
        const sql = Context.get(engine, SqlClient.SqlClient);

        return Effect.andThen(
          sql`drop table if exists effect_key_value_store`,
          sql`create table effect_key_value_store (id text primary key)`,
        );
      }),
    );

    const view = yield* step(registry, accountId);
    yield* Effect.promise(() => expect.element(view.getByText(maybeSaved)).toBeVisible());
    yield* Effect.promise(() => view.getByRole("button", { name: "Weiter" }).click());

    yield* Effect.promise(() => expect.element(view.getByText(maybeWorked)).toBeVisible());
  }).pipe(Effect.scoped),
);

it.effect("a save that breaks before it could note anything says so too", () =>
  Effect.gen(function* () {
    const accountId = "last-step-broken";

    const registry = yield* heldWith(accountId, {
      get give(): HandOver.HandOver["give"] {
        // oxlint-disable-next-line schnau/no-throwing-errors -- a fault in the app itself is the test's subject
        throw new Error("Broken");
      },
    });

    const view = yield* step(registry, accountId);
    yield* Effect.promise(() => view.getByRole("button", { name: "Einträge sichern" }).click());
    yield* Effect.promise(() => expect.element(view.getByText(notSaved)).toBeVisible());
    yield* Effect.promise(() => view.getByRole("button", { name: "Weiter" }).click());

    yield* Effect.promise(() =>
      expect.element(view.getByText(/^Das Sichern hat gerade nicht geklappt\./u)).toBeVisible(),
    );
  }).pipe(Effect.scoped),
);

const unsavedYet = /^Sichere sie vorher, wenn du noch keine PDF hast, in der alles steht\./u;

// A PDF from Profil may lack what was entered since, and only a notebook read whole can be empty.
it.effect.each([
  { name: "nothing-tried", asks: true },
  { name: "saved-on-profil", onProfil: "before", asks: true },
  { name: "saved-across-the-end", onProfil: "across", asks: true },
  { name: "failed-on-profil", onProfil: "fails", asks: true },
  { name: "nothing-entered", homework: 0, asks: false },
  { name: "still-arriving", homework: 0, arriving: true, asks: true },
  { name: "only-begun", homework: 0, begun: true, asks: true },
] as const)('"Weiter" asks unless a save on the last step worked: $name', (row) =>
  Effect.gen(function* () {
    const accountId = `last-step-${row.name}`;
    const files: Array<HandOver.File> = [];
    const opens = yield* Deferred.make<void, HandOver.Refused>();
    const { give, ...phone } = handing("phone", files);

    let first = true;

    // The first file waits until the row lets the print view open, or not.
    const print: HandOver.HandOver = {
      ...phone,
      give: (file) =>
        Effect.suspend(() => {
          const answer = first ? Deferred.await(opens) : Effect.void;
          first = false;

          return Effect.andThen(answer, give(file));
        }),
    };

    const registry = AtomRegistry.make({
      initialValues: [[PdfFile.handOver, Option.some(print)]],
    });

    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
    registry.mount(Atom.runtime(AccountEngine.device));
    yield* Effect.addFinalizer(() =>
      Effect.orDie(here(registry, AccountState.wipeHeld(accountId))),
    );
    yield* here(registry, signIn(accountId));
    yield* here(registry, seed(accountId, { endsOn: passed, opened: true }));

    if ("homework" in row) {
      yield* here(
        registry,
        Effect.flatMap(engineOf(accountId), (engine) => {
          const sql = Context.get(engine, SqlClient.SqlClient);

          return Effect.andThen(
            sql`delete from base_row where tbl = 'Homework'`,
            "arriving" in row ? sql`update sync_space set version = null` : Effect.void,
          );
        }),
      );
    }

    if ("begun" in row) {
      yield* here(
        registry,
        keptIn(accountId, (store) => store.set("homework-touched-new", json({ title: "Aufsatz" }))),
      );
    }

    const onProfil = "onProfil" in row ? row.onProfil : undefined;
    const save = EntriesState.save(accountId);

    const ended = here(
      registry,
      Effect.flatMap(SessionStore.Service, (store) => store.holdAtSchoolEnd(accountId)),
    );

    if (onProfil !== undefined) {
      registry.mount(save);
      registry.set(save, "with-photos");
      yield* Effect.promise(() => expect.poll(() => registry.get(save).waiting).toBe(true));
    }

    if (onProfil === "across") yield* ended;

    yield* onProfil === "fails"
      ? Deferred.fail(opens, HandOver.Refused.make())
      : Deferred.succeed(opens, undefined);

    if (onProfil !== undefined) {
      yield* Effect.promise(() => expect.poll(() => registry.get(save).waiting).toBe(false));
    }

    if (onProfil !== "across") yield* ended;

    const before = files.length;

    const view = yield* step(registry, accountId);
    const next = view.getByRole("button", { name: "Weiter" });
    const question = view.getByText(unsavedYet);
    yield* Effect.promise(() => expect.element(next).toBeEnabled());

    // What it holds is read, or never will be.
    yield* Effect.promise(() =>
      expect
        .poll(() =>
          [EntriesState.source(accountId), AccountState.unsent(accountId)].some((each) =>
            AsyncResult.isInitial(registry.get<AsyncResult.AsyncResult<unknown, unknown>>(each)),
          ),
        )
        .toBe(false),
    );
    yield* Effect.promise(() => next.click());

    if (!row.asks) {
      yield* Effect.promise(() => expect.element(question).not.toBeInTheDocument());
      expect(registry.get(AccountState.leaveSchool)).not.toEqual(AsyncResult.initial());

      return;
    }

    yield* Effect.promise(() => expect.element(question).toBeVisible());
    yield* Effect.promise(() => expect.element(view.getByText(notSaved)).not.toBeInTheDocument());
    yield* Effect.promise(() => view.getByRole("button", { name: "Jetzt sichern" }).click());
    yield* Effect.promise(() => expect.poll(() => files.length).toBe(before + 1));
    yield* Effect.promise(() => expect.element(next).toBeEnabled());
    yield* Effect.promise(() => next.click());
    yield* Effect.promise(() => expect.element(question).not.toBeInTheDocument());
    expect(registry.get(AccountState.leaveSchool)).not.toEqual(AsyncResult.initial());
  }).pipe(Effect.scoped),
);
