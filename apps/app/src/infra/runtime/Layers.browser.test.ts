import { assert, it } from "@effect/vitest";
import { Ports } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { SessionStore } from "../auth/SessionStore.ts";
import { Names } from "../device/Names.ts";
import { DeviceSessions } from "../keychain/DeviceSessions.ts";
import { Keychain } from "../keychain/Keychain.ts";
import { Forgetting } from "./Forgetting.ts";
import { Layers } from "./Layers.ts";

const origin = new URL(window.location.origin);

const device = "shared";

/** The account signs in on the shared device, stores its key and a row, and the tab closes. */
const visit = (accountId: string, publicComputer: boolean) =>
  Effect.gen(function* () {
    const secrets = yield* Ports.DeviceSecrets;
    const sql = yield* SqlClient.SqlClient;

    yield* secrets.set("root-key", crypto.getRandomValues(new Uint8Array(32)));
    yield* sql`insert into base_row (space, tbl, id, version, data) values ('n', 'Homework', 'h', 1, '{}')`;
  }).pipe(
    Effect.provide(
      Layers.account(accountId, publicComputer).pipe(
        Layer.provideMerge(Layers.device({ name: device })),
      ),
    ),
  );

const keychainEntries = Effect.promise(
  () =>
    new Promise<ReadonlyArray<IDBValidKey>>((resolve, reject) => {
      const open = indexedDB.open("studienbuch-keychain");

      open.addEventListener("error", () => reject(open.error));
      open.addEventListener("success", () => {
        const keys = open.result.transaction("entries").objectStore("entries").getAllKeys();

        keys.addEventListener("error", () => reject(keys.error));
        keys.addEventListener("success", () => {
          open.result.close();
          resolve(keys.result);
        });
      });
    }),
);

const opfsDatabases = Effect.promise(async () => {
  const root = await navigator.storage.getDirectory();
  const studienbuch = await root.getDirectoryHandle("studienbuch", { create: true });
  const shared = await studienbuch.getDirectoryHandle(device, { create: true });
  const names: Array<string> = [];

  for await (const [name] of shared.entries()) names.push(name);

  return names;
});

// On a public computer, closing the tab must leave nothing of the account behind, even on a
// device that keeps another account's data.
it.effect("a public computer's account keeps nothing in IndexedDB or OPFS", () =>
  Effect.gen(function* () {
    yield* visit("lena", false);
    yield* visit("tom", true);

    const entries = yield* keychainEntries;
    const databases = yield* opfsDatabases;

    const rootKey = (accountId: string) =>
      `secret.${Names.secrets(origin, device, accountId)}.root-key`;

    // The same visit by an account the device keeps leaves both, so the checks can see them.
    assert.include(entries, rootKey("lena"));
    assert.include(databases, Names.database(origin, device, "lena"));

    assert.notInclude(entries, rootKey("tom"));
    assert.notInclude(databases, Names.database(origin, device, "tom"));
  }),
);

/**
 * The next `times` opens of the keychain's database fail with a VersionError, as one does while a
 * browser is busy. They open a newer database of another name, so other test files keep theirs.
 * `throws` makes them throw instead, as a browser that blocks the site's storage does.
 */
const failKeychainOpens = Effect.fn("Test.failKeychainOpens")(function* (
  times: number,
  throws: boolean = false,
) {
  const newer = "keychain-test-newer";

  yield* Effect.callback<void>((resume) => {
    const created = indexedDB.open(newer, 2);

    created.addEventListener("success", () => {
      created.result.close();
      resume(Effect.void);
    });
  });

  const open = indexedDB.open.bind(indexedDB);
  let left = times;

  yield* Effect.acquireRelease(
    Effect.sync(() => {
      indexedDB.open = (name, version) => {
        if (name !== "studienbuch-keychain" || left === 0) return open(name, version);

        left -= 1;

        // oxlint-disable-next-line schnau/no-throwing-errors -- it plays a browser that throws at `open`
        if (throws) throw new DOMException("The operation is insecure.", "SecurityError");

        return open(newer, version);
      };
    }),
    () => Effect.sync(() => void (indexedDB.open = open)),
  );
});

const held = Effect.gen(function* () {
  const sessions = yield* DeviceSessions.Service;

  return {
    sessions: (yield* sessions.all).map((session) => session.accountId),
    pending: yield* Forgetting.pending,
  };
});

// The device's layers are one build that every screen shares, so a failed start would fail every
// screen until a reload. Tom's sign-out stopped halfway. One failed read of its note is tried again,
// so the start finishes it before his session could load; after two, it stays begun, which keeps
// his engine off, and the next start finishes it.
it.effect.each([
  { failures: 1, started: { sessions: ["lena"], pending: [] } },
  { failures: 2, started: { sessions: ["lena", "tom"], pending: ["tom"] } },
])("a keychain that fails $failures times while the device starts", ({ failures, started }) =>
  Effect.gen(function* () {
    const layer = Layers.device({ name: `starts-after-${failures}-failures` });

    yield* Effect.gen(function* () {
      const sessions = yield* DeviceSessions.Service;

      for (const accountId of ["lena", "tom"]) {
        yield* sessions.set({ accountId, token: Redacted.make(accountId), demo: false });
      }

      yield* Forgetting.begin("tom");
    }).pipe(Effect.provide(layer));

    const failedStart = yield* Effect.scoped(
      Effect.andThen(failKeychainOpens(failures), Effect.exit(Effect.provide(held, layer))),
    );

    const nextStart = yield* Effect.provide(held, layer);

    assert.deepStrictEqual(
      { failedStart: Exit.getSuccess(failedStart), nextStart },
      {
        failedStart: Option.some(started),
        nextStart: { sessions: ["lena"], pending: [] },
      },
    );
  }),
);

const isKeychainFailure = Schema.is(Keychain.Unavailable);

// A keychain that fails every open fails the device's start with `Keychain.Unavailable`, also where
// the browser throws at `open`: the app tells that from signed out (`Account.access`), and a defect
// would leave it empty tabs. Once the keychain works again, the next start ("Neu laden") finds the
// account.
it.effect.each([
  { failing: "refuses", throws: false },
  { failing: "throws at", throws: true },
])("a keychain that $failing every open while the device starts", ({ throws }) =>
  Effect.gen(function* () {
    const layer = SessionStore.layer.pipe(
      Layer.provideMerge(Layers.device({ name: `keychain-${String(throws)}` })),
    );

    const current = Effect.flatMap(SessionStore.Service, (store) => store.current);

    const signIn = Effect.flatMap(DeviceSessions.Service, (sessions) =>
      sessions.set({ accountId: "lena", token: Redacted.make("lena"), demo: false }),
    );

    yield* Effect.provide(signIn, layer);

    const failedStart = yield* Effect.scoped(
      Effect.andThen(
        failKeychainOpens(Infinity, throws),
        Effect.exit(Effect.provide(current, layer)),
      ),
    );

    const nextStart = yield* Effect.provide(current, layer);

    assert.deepStrictEqual(
      {
        failedStart: Exit.findErrorOption(failedStart).pipe(Option.map(isKeychainFailure)),
        nextStart: Option.map(nextStart, (signed) => signed.accountId),
      },
      { failedStart: Option.some(true), nextStart: Option.some("lena") },
    );
  }),
);
