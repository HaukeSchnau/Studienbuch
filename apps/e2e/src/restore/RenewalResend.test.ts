import * as NodeServices from "@effect/platform-node/NodeServices";
import * as PgClient from "@effect/sql-pg/PgClient";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { describe, expect, layer } from "@effect/vitest";
import { Api } from "@stu/api";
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

    return HttpRouter.serve(Layer.merge(calls, SyncServer.routes), {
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
  const engine = RpcClient.make(Keys.Rpcs).pipe(
    Effect.map((keys) =>
      SyncClient.layer(Studienbuch.schema, {
        ownSeal: keys["Keys.ownSeal"]().pipe(
          Effect.map(Option.fromNullishOr),
          Effect.orElseSucceed(() => Option.none<Keys.OwnSeal>()),
        ),
      }),
    ),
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

/** One installation of the app signed in as `sessionId`, and what a student does on it. */
const device = Effect.fnUntraced(function* (account: string, sessionId: string) {
  const { address } = yield* HttpServer.HttpServer;

  if (address._tag === "UnixPathAddress") return yield* Effect.die("The server has no port");

  // Signed as a sign-in hands it to a device. `KeyStoreTesting.signedIn` makes the token the id.
  const cookie = yield* Effect.promise(() => serializeSignedCookie("", sessionId, authSecret));
  const token = cookie.replace("=", "");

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
      stands = yield* run(NotebookKeys.reconcile);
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

  const waiting = run(Effect.flatMap(SyncClient.Service, (sync) => sync.status.get)).pipe(
    Effect.map((status) => status.waiting),
  );

  return { run, latch, until, settled, homework, waiting };
});

const decodeHomework = Schema.decodeUnknownEffect(Homework.create.args);
const school = School.Id.make("schule");

/** A student's account with a notebook nobody wrote in yet, at a school. */
const student = Effect.fnUntraced(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;
  const spaces = yield* Spaces.Service;
  const notebook = Notebook.Id.make(`notebook-${account}`);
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

describe.skipIf((Postgres18.socket ?? null) === null)("A server that went back to a backup", () => {
  layer(server, { excludeTestServices: true })((it) => {
    // The soak's sequence of 21.12. The backup is from before the notebook's first entry, so the
    // restored server lists no key for it, and the laptop holds a newer one than it will ever hear of
    // unless it sends the renewal again.
    it.effect(
      "gets homework back that was written before a key renewal the backup doesn't have, on the student's other device too, and the removed phone stays out",
      () =>
        Effect.gen(function* () {
          // The server ran before the backup, so the restore is its second epoch.
          yield* KeyStore.restoreStarted;
          const notebook = yield* student("lena");
          const phone = yield* KeyStoreTesting.signedIn("lena", 3);
          const laptop = yield* device("lena", yield* KeyStoreTesting.signedIn("lena", 1));
          const tablet = yield* device("lena", yield* KeyStoreTesting.signedIn("lena", 2));
          const prf = Redacted.make(new Uint8Array(32).fill(7));

          yield* laptop.until("online");
          yield* laptop.run(NotebookKeys.settle);
          yield* laptop.settled;
          yield* laptop.run(NotebookKeys.addPasskeyWrapper("credential", prf));
          yield* tablet.until("online");
          yield* tablet.run(NotebookKeys.usePasskey("credential", Option.some(prf)));
          const before = { laptop: yield* laptop.settled, tablet: yield* tablet.settled };
          yield* tablet.latch(true);
          yield* KeyStoreTesting.backup;

          const id = "7f0f1f0e-5f0a-4d3c-8b1a-2f6d1c9e4a55";

          const homework = yield* decodeHomework({
            notebook,
            id,
            courseId: "MA23",
            title: "Seite 42, Nummer 3",
            dueOn: "2027-01-11",
          });

          yield* laptop.run(
            Effect.flatMap(SyncClient.Service, (sync) => sync.mutate(Homework.create, homework)),
          );
          yield* laptop.settled;

          yield* laptop.run(
            Effect.flatMap(WaysInServer.Service, (ways) =>
              ways.remove({ sessions: [phone], passkeys: [], card: false }),
            ),
          );
          yield* laptop.settled;

          const renewed = {
            stored: yield* stored(notebook, id),
            due: yield* KeyStore.renewalDue("lena"),
            phone: (yield* sessions("lena")).includes(phone),
          };

          yield* laptop.latch(true);
          yield* KeyStoreTesting.restore;

          const restored = {
            stored: yield* stored(notebook, id),
            phone: (yield* sessions("lena")).includes(phone),
          };

          yield* laptop.latch(false);
          const stands = yield* laptop.settled;
          yield* tablet.latch(false);
          yield* tablet.settled;

          expect({ before, renewed, restored }).toEqual({
            before: { laptop: "current", tablet: "current" },
            renewed: { stored: 1, due: false, phone: false },
            restored: { stored: 0, phone: true },
          });

          expect({
            laptop: { stands, homework: yield* laptop.homework, waiting: yield* laptop.waiting },
            server: {
              stored: yield* stored(notebook, id),
              phone: (yield* sessions("lena")).includes(phone),
            },
            tablet: yield* tablet.homework,
          }).toEqual({
            laptop: { stands: "current", homework: ["Seite 42, Nummer 3"], waiting: 0 },
            server: { stored: 1, phone: false },
            tablet: ["Seite 42, Nummer 3"],
          });
        }),
    );
  });
});
