import * as NodeServices from "@effect/platform-node/NodeServices";
import * as PgClient from "@effect/sql-pg/PgClient";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { describe, expect, layer } from "@effect/vitest";
import { Api } from "@stu/api";
import { Accounts } from "@stu/api/Accounts";
import { Keys } from "@stu/api/Keys";
import { WaysIn as WaysInApi } from "@stu/api/WaysIn";
import { KeyServer } from "@stu/app/src/features/keys/KeyServer.ts";
import { NotebookKeys } from "@stu/app/src/features/keys/NotebookKeys.ts";
import { WaysInServer } from "@stu/app/src/features/ways-in/WaysInServer.ts";
import { SessionStore } from "@stu/app/src/infra/auth/SessionStore.ts";
import { Device } from "@stu/app/src/infra/device/Device.ts";
import { DeviceSessions } from "@stu/app/src/infra/keychain/DeviceSessions.ts";
import { Keychain } from "@stu/app/src/infra/keychain/Keychain.ts";
import { MemoryKeychain } from "@stu/app/src/infra/keychain/MemoryKeychain.ts";
import { KeptRenewals } from "@stu/app/src/infra/runtime/KeptRenewals.ts";
import migrations from "@stu/app/src/infra/sqlite/migrations/migrations.js";
import { Schema as Tables } from "@stu/app/src/infra/sqlite/Schema.ts";
import { Homework, Notebook, School, Studienbuch } from "@stu/core";
import { CryptoSuite } from "@stu/e2ee";
import { WaysIn } from "@stu/server/src/account/WaysIn.ts";
import { Deletion } from "@stu/server/src/account/Deletion.ts";
import { Auth } from "@stu/server/src/auth/Auth.ts";
import { AuthTesting } from "@stu/server/src/auth/AuthTesting.ts";
import { Deployment } from "@stu/server/src/infra/config/Deployment.ts";
import { Database } from "@stu/server/src/infra/database/Database.ts";
import { DatabaseTesting } from "@stu/server/src/infra/database/DatabaseTesting.ts";
import { HttpServerTesting } from "@stu/server/src/infra/http/HttpServerTesting.ts";
import { Mail } from "@stu/server/src/infra/mail/Mail.ts";
import { KeyCalls } from "@stu/server/src/keys/KeyCalls.ts";
import { KeyStore } from "@stu/server/src/keys/KeyStore.ts";
import { KeyStoreTesting } from "@stu/server/src/keys/KeyStoreTesting.ts";
import { SchoolTesting } from "@stu/server/src/school/SchoolTesting.ts";
import { Notebooks } from "@stu/server/src/sync/Notebooks.ts";
import { Sync } from "@stu/server/src/sync/Sync.ts";
import { DeviceDatabase, Ports, SyncClient, WebSocketTransport } from "@stu/sync/client";
import { Listener, Spaces, SyncServer } from "@stu/sync/server";
import { Postgres18 } from "@stu/sync/testing";
import { serializeSignedCookie } from "better-call";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Redacted from "effect/Redacted";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcServer from "effect/rpc/RpcServer";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

// The app's key steps (`NotebookKeys`) and its engine on a device database, over HTTP and the sync
// WebSocket, against the server's own handlers on PostgreSQL 18.

const authSecret = "a test secret that is long enough for Better Auth";

const env = (database: string) => ({
  STUDIENBUCH_ENVIRONMENT: "development",
  DATABASE_URL: `postgresql://postgres@localhost/${database}?host=${encodeURIComponent(Postgres18.socket ?? "")}`,
  PUBLIC_URL: "http://localhost:3000",
  AUTH_SECRET: authSecret,
  PASSKEY_RP_ID: "localhost",
  MAIL_URL: "capture:",
  MAIL_FROM: "Studienbuch <studienbuch@localhost>",
});

const calls = RpcServer.layerHttp({
  group: Keys.Rpcs.merge(WaysInApi.Rpcs),
  path: Api.path,
  protocol: "http",
}).pipe(Layer.provide([KeyCalls.handlers, WaysIn.handlers, Api.serialization]));

/** The key calls, the ways in and sync as `serve` runs them, on a prepared database. */
const server = Layer.unwrap(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ readonly name: string }>`select current_database() as name`;

    const engine = SyncServer.layer(Studienbuch.schema).pipe(
      Layer.provide(
        Layer.mergeAll(
          Listener.layer(PgClient.PgClient, (notification) => notification.payload),
          Sync.accountKeys,
          Deletion.accounts,
          CryptoSuite.layer,
        ),
      ),
    );

    return HttpRouter.serve(Layer.mergeAll(calls, SyncServer.routes, Auth.route), {
      disableListenLog: true,
    }).pipe(
      Layer.provideMerge(engine),
      Layer.provideMerge(HttpServerTesting.layer),
      Layer.provideMerge(Auth.layer({ password: AuthTesting.password, keys: KeyStore.authSteps })),
      Layer.provideMerge(Mail.layer),
      Layer.provideMerge(Database.layer),
      Layer.provideMerge(Deployment.layer),
      Layer.provideMerge(
        ConfigProvider.layer(ConfigProvider.fromEnv({ env: env(row?.name ?? "") })),
      ),
    );
  }),
).pipe(Layer.provideMerge(DatabaseTesting.prepared), Layer.provideMerge(NodeServices.layer));

/** What one installation of the app runs on, signed in to `account` with the session `token` names. */
const layers = (account: string, token: string, origin: URL) => {
  const protocol = RpcClient.layerProtocolHttp({ url: `${origin.origin}${Api.path}` }).pipe(
    Layer.provide(
      Layer.effect(HttpClient.HttpClient)(
        Effect.map(
          HttpClient.HttpClient,
          HttpClient.mapRequest(HttpClientRequest.bearerToken(token)),
        ),
      ),
    ),
    Layer.provide([FetchHttpClient.layer, Api.serialization]),
  );

  // As `AccountEngine` builds the engine, whose own imports need React Native.
  const engine = KeptRenewals.ownSeal.pipe(
    Effect.map((ownSeal) => SyncClient.layer(Studienbuch.schema, { ownSeal })),
    Layer.unwrap,
    Layer.provide(protocol),
  );

  const database = DeviceDatabase.migrate(migrations.migrations, Studienbuch.tables).pipe(
    Layer.effectDiscard,
    Layer.provideMerge(SqliteClient.layer({ filename: ":memory:" })),
    Layer.provideMerge(Layer.fresh(Reactivity.layer)),
  );

  const signedIn = Option.some(Redacted.make(token));

  const session = Layer.succeed(Ports.Session)({
    accountId: account,
    token: Effect.succeed(signedIn),
    changes: Stream.concat(Stream.make(signedIn), Stream.never),
    ended: () => Effect.void,
  });

  const lifecycle = Layer.succeed(Ports.Lifecycle)({
    changes: Stream.concat(Stream.make({ foreground: true, online: true }), Stream.never),
  });

  return Layer.mergeAll(
    NotebookKeys.keyring,
    NotebookKeys.guard,
    KeyServer.layer.pipe(Layer.provide(protocol)),
    WaysInServer.layer.pipe(Layer.provide(protocol)),
    SessionStore.layer.pipe(Layer.provide(DeviceSessions.layer)),
  ).pipe(
    Layer.provideMerge(engine),
    Layer.provideMerge(WebSocketTransport.layer),
    Layer.provideMerge(
      Layer.mergeAll(
        session,
        lifecycle,
        database,
        Keychain.secrets("test"),
        Keychain.keyPin("test"),
        Device.layer({ name: "test" }),
        Layer.succeed(Device.PublicComputer)(false),
        Layer.succeed(Ports.Server)({ origin }),
        FetchHttpClient.layer,
        Socket.layerWebSocketConstructorGlobal,
        CryptoSuite.layer,
      ),
    ),
    // Each device has a keychain and an engine of its own.
    Layer.provideMerge(Layer.fresh(MemoryKeychain.layer())),
  );
};

type Running = Layer.Success<ReturnType<typeof layers>>;

/** A session's token, signed as a sign-in hands it out. `KeyStoreTesting.signedIn` makes it the id. */
const tokenOf = (sessionId: string) =>
  Effect.map(
    Effect.promise(() => serializeSignedCookie("", sessionId, authSecret)),
    (cookie) => cookie.replace("=", ""),
  );

/** "Abmelden", as `AuthApi.signOut` sends it. */
const signOut = Effect.fnUntraced(function* (sessionId: string) {
  const client = yield* HttpClient.HttpClient;

  const request = HttpClientRequest.post(`${Accounts.path}/sign-out`).pipe(
    HttpClientRequest.bearerToken(yield* tokenOf(sessionId)),
    HttpClientRequest.bodyJsonUnsafe({}),
  );

  const { status } = yield* client.execute(request);
  expect(status).toBe(200);
});

/** One installation of the app signed in as `sessionId`, and what a student does on it. */
const device = Effect.fnUntraced(function* (account: string, sessionId: string) {
  const { address } = yield* HttpServer.HttpServer;

  if (address._tag === "UnixPathAddress") return yield* Effect.die("The server has no port");

  const token = yield* tokenOf(sessionId);

  const context = yield* Layer.build(
    layers(account, token, new URL(`http://localhost:${address.port}`)),
  );

  const run = <A, E>(effect: Effect.Effect<A, E, Running>) => Effect.provide(effect, context);

  const until = (connection: "online" | "offline") =>
    run(
      Effect.flatMap(SyncClient.Service, (sync) =>
        sync.status.changes.pipe(
          Stream.filter((status) => (status.connection === "online") === (connection === "online")),
          Stream.runHead,
          Effect.timeout("10 seconds"),
        ),
      ),
    );

  const latch = (offline: boolean) =>
    SyncClient.Service.pipe(
      Effect.flatMap((sync) => sync.setOffline(offline)),
      run,
      Effect.andThen(until(offline ? "offline" : "online")),
    );

  /**
   * What the app does once its engine is online (`KeysState.reconciled`): the key steps, with sync
   * rounds around them. Several, since a step may wait for what another device or round sends.
   */
  const settled = Effect.gen(function* () {
    let stands: NotebookKeys.Reconciled = "current";

    for (let round = 0; round < 3; round += 1) {
      yield* run(Effect.flatMap(SyncClient.Service, (sync) => sync.refresh));
      stands = yield* run(Effect.tap(NotebookKeys.reconcile, NotebookKeys.keepServed));
    }

    yield* run(Effect.flatMap(SyncClient.Service, (sync) => sync.refresh));

    return stands;
  });

  /** The titles of the homework on its screen. */
  const homework = run(
    Effect.gen(function* () {
      const db = yield* DeviceDatabase.make;
      const rows = yield* db.select().from(Tables.Homework);

      return rows.map((row) => row.title);
    }),
  );

  const status = run(Effect.flatMap(SyncClient.Service, (sync) => sync.status.get));
  const waiting = Effect.map(status, (now) => now.waiting);
  /** Why the engine holds what waits back. */
  const held = Effect.map(status, (now) => now.held);

  return { run, latch, until, settled, homework, waiting, held };
});

const decodeHomework = Schema.decodeUnknownEffect(Homework.create.args);

/** A student's account with a notebook nobody wrote in yet, at a school. */
const student = Effect.fnUntraced(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;
  const spaces = yield* Spaces.Service;
  const notebook = Notebook.Id.make(`notebook-${account}`);
  const school = School.Id.make(`schule-${account}`);
  yield* SchoolTesting.account(account);
  yield* spaces.create(school, School.Space);
  yield* Notebooks.create(notebook, school);
  yield* sql`
    insert into space_member (space_id, account_id, role) values (${notebook}, ${account}, 'owner')
  `;

  return notebook;
});

const sessions = (account: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly id: string }>`
      select id from auth_session where "userId" = ${account} order by id
    `,
  ).pipe(Effect.map((rows) => rows.map(({ id }) => id)));

/** The encrypted homework the server holds in `notebook`, which it can't read. */
const stored = (notebook: string, id: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`
      select 1 from sync_row where space_id = ${notebook} and id = ${id} and ct is not null
    `,
  ).pipe(Effect.map((rows) => rows.length));

const write = (
  one: Effect.Success<ReturnType<typeof device>>,
  homework: typeof Homework.create.args.Type,
) => one.run(Effect.flatMap(SyncClient.Service, (sync) => sync.mutate(Homework.create, homework)));

/**
 * The soak's sequence of 21.12.: the backup is from before the notebook's first entry. Then the
 * laptop writes homework and removes a phone, which renews the key, and the server goes back. The
 * tablet has been offline since the backup, or since it saw the renewal when `tabletSaw`, and the
 * laptop is offline at the end.
 */
const wentBack = Effect.fnUntraced(function* (account: string, tabletSaw: boolean) {
  const sql = yield* SqlClient.SqlClient;
  yield* KeyStoreTesting.neverRestored;
  const notebook = yield* student(account);
  yield* sql`
    insert into auth_passkey (id, "publicKey", "userId", "credentialID", counter, "deviceType",
      "backedUp", "createdAt")
    values (${`${account}-passkey`}, 'key', ${account}, ${`${account}-credential`}, 0, 'multiDevice',
      true, now())
  `;
  const phone = yield* KeyStoreTesting.signedIn(account, 3);
  const laptop = yield* device(account, yield* KeyStoreTesting.signedIn(account, 1));
  const tablet = yield* device(account, yield* KeyStoreTesting.signedIn(account, 2));
  const prf = Redacted.make(new Uint8Array(32).fill(7));
  const credential = `${account}-credential`;

  yield* laptop.until("online");
  yield* laptop.run(NotebookKeys.settle);
  yield* laptop.settled;
  yield* laptop.run(NotebookKeys.addPasskeyWrapper(credential, prf));
  yield* tablet.until("online");
  yield* tablet.run(NotebookKeys.usePasskey(credential, Option.some(prf)));
  const before = { laptop: yield* laptop.settled, tablet: yield* tablet.settled };
  yield* tablet.latch(true);
  yield* KeyStoreTesting.backup;

  const homework = (id: string, title: string) =>
    decodeHomework({ notebook, id, courseId: "MA23", title, dueOn: "2027-01-11" });

  const first = yield* homework("7f0f1f0e-5f0a-4d3c-8b1a-2f6d1c9e4a55", "Seite 42, Nummer 3");
  yield* write(laptop, first);
  yield* laptop.settled;
  const nothing = { sessions: [], passkeys: [], card: false };

  yield* laptop.run(
    Effect.flatMap(WaysInServer.Service, (ways) => ways.remove({ ...nothing, sessions: [phone] })),
  );
  yield* laptop.settled;

  /** What the server holds of the laptop's homework, and whether the phone is signed in. */
  const server = Effect.all(
    {
      stored: stored(notebook, first.id),
      phone: Effect.map(sessions(account), (all) => all.includes(phone)),
    },
    { concurrency: 1 },
  );

  const renewed = yield* server;
  const due = yield* KeyStore.renewalDue(account);
  yield* laptop.latch(true);

  if (tabletSaw) {
    yield* tablet.latch(false);
    yield* tablet.settled;
    yield* tablet.latch(true);
  }

  yield* KeyStoreTesting.restore;

  expect({ before, renewed, due, restored: yield* server }).toEqual({
    before: { laptop: "current", tablet: "current" },
    renewed: { stored: 1, phone: false },
    due: false,
    restored: { stored: 0, phone: true },
  });

  return { laptop, tablet, server, homework, nothing };
});

describe.skipIf((Postgres18.socket ?? null) === null)("A server that went back to a backup", () => {
  layer(server, { excludeTestServices: true })((it) => {
    // The restored server lists no key for the notebook, and the laptop holds a newer one than it
    // will ever hear of unless it sends the renewal again.
    it.effect(
      "gets homework back that was written before a key renewal the backup doesn't have, on the student's other device too, and the removed phone stays out",
      () =>
        Effect.gen(function* () {
          const { laptop, tablet, server: holds } = yield* wentBack("lena", false);
          yield* laptop.latch(false);
          const stands = yield* laptop.settled;
          yield* tablet.latch(false);
          yield* tablet.settled;

          // Within the 35 days, Lena signs out on a school computer, as every day.
          const computer = yield* KeyStoreTesting.signedIn("lena", 0);
          yield* signOut(computer);

          const signedOut = {
            listed: (yield* sessions("lena")).includes(computer),
            due: yield* KeyStore.renewalDue("lena"),
            laptop: yield* laptop.settled,
          };

          expect({
            laptop: { stands, homework: yield* laptop.homework, waiting: yield* laptop.waiting },
            server: yield* holds,
            tablet: yield* tablet.homework,
            signedOut,
          }).toEqual({
            laptop: { stands: "current", homework: ["Seite 42, Nummer 3"], waiting: 0 },
            server: { stored: 1, phone: false },
            tablet: ["Seite 42, Nummer 3"],
            signedOut: { listed: false, due: false, laptop: "current" },
          });
        }),
    );

    // The laptop that removed the phone never comes back, as when it's lost or reinstalled.
    it.effect.each([
      { account: "noor", tabletSaw: true, phone: false },
      // Nothing tells the tablet: the server it finds is the one it knew.
      { account: "olga", tabletSaw: false, phone: true },
    ])(
      "a phone removed after the backup is signed in again, unless another device saw the removal: $tabletSaw",
      ({ account, tabletSaw, phone }) =>
        Effect.gen(function* () {
          const { tablet, server: holds } = yield* wentBack(account, tabletSaw);
          yield* tablet.latch(false);
          const stands = yield* tablet.settled;

          expect({ stands, phone: (yield* holds).phone }).toEqual({ stands: "current", phone });
        }),
    );

    // The tablet opened the notebook anew before the laptop came back, so the renewal sent again
    // can't open its next key epoch, and another one waits for the student. Only the tablet can make
    // it: the laptop holds no key for what the tablet wrote.
    it.effect(
      "asks the student once where another device wrote first, even right after a sign-in, and then both devices hold everything",
      () =>
        Effect.gen(function* () {
          const {
            laptop,
            tablet,
            server: holds,
            homework,
            nothing,
          } = yield* wentBack("mia", false);

          yield* tablet.latch(false);
          yield* tablet.settled;

          yield* write(
            tablet,
            yield* homework("1f0f1f0e-5f0a-4d3c-8b1a-2f6d1c9e4a55", "Vokabeln Unit 4"),
          );
          yield* tablet.settled;

          // Both signed in minutes ago, which reviews nothing.
          yield* laptop.latch(false);
          const stands = { laptop: yield* laptop.settled, tablet: yield* tablet.settled };

          const waits = {
            waiting: yield* laptop.waiting,
            held: yield* laptop.held,
            server: yield* holds,
          };

          // "Ja, das gehört alles mir", as `WaysInState.remove` sends it.
          const review = Effect.gen(function* () {
            const ways = yield* WaysInServer.Service;
            const { keys, fresh } = yield* ways.list;
            const send = (rotation: Keys.Rotation) => ways.removeRenewing(nothing, rotation);
            expect(fresh).toBe(true);
            yield* NotebookKeys.removeRenewing(keys, new Set(), send);
            yield* NotebookKeys.renewReviewed(
              new Set(keys.wrappers.map(({ statement }) => statement.id)),
              send,
            );
          });

          // As if the tablet were lost: the laptop can't confirm in its place, and shows its homework.
          const alone = {
            refused: yield* Effect.flip(laptop.run(review)),
            homework: yield* laptop.homework,
          };

          // The tablet could confirm, but its connection broke off in the middle of the snapshot.
          yield* tablet.latch(true);
          yield* tablet.run(
            Effect.flatMap(SqlClient.SqlClient, (sql) =>
              Effect.andThen(
                sql`update sync_space set version = null`,
                sql`update base_row set version = 0`,
              ),
            ),
          );
          const cutOff = yield* Effect.flip(tablet.run(review));
          yield* tablet.latch(false);

          yield* tablet.run(review);

          const reviewed = { tablet: yield* tablet.settled, laptop: yield* laptop.settled };
          yield* tablet.settled;
          const both = ["Seite 42, Nummer 3", "Vokabeln Unit 4"];

          expect({
            stands,
            waits,
            alone,
            cutOff,
            reviewed,
            waiting: [yield* laptop.waiting, yield* tablet.waiting],
            server: yield* holds,
            laptop: (yield* laptop.homework).toSorted(),
            tablet: (yield* tablet.homework).toSorted(),
          }).toEqual({
            stands: { laptop: "keys-missing", tablet: "unreviewed" },
            waits: {
              waiting: 1,
              held: Option.some("old-epoch"),
              server: { stored: 0, phone: false },
            },
            alone: {
              refused: NotebookKeys.Problem.make({ reason: "keys-missing" }),
              homework: ["Seite 42, Nummer 3"],
            },
            cutOff: NotebookKeys.Problem.make({ reason: "offline" }),
            reviewed: { tablet: "current", laptop: "current" },
            waiting: [0, 0],
            server: { stored: 1, phone: false },
            laptop: both,
            tablet: both,
          });
        }),
    );
  });
});
