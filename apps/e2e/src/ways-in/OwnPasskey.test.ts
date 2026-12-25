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
import { WaysIn as Rows } from "@stu/app/src/features/ways-in/WaysIn.ts";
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
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as DateTime from "effect/DateTime";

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
const layers = (account: string, tokens: SubscriptionRef.SubscriptionRef<string>, origin: URL) => {
  const protocol = RpcClient.layerProtocolHttp({ url: `${origin.origin}${Api.path}` }).pipe(
    Layer.provide(
      Layer.effect(HttpClient.HttpClient)(
        Effect.map(
          HttpClient.HttpClient,
          HttpClient.mapRequestEffect((request) =>
            Effect.map(SubscriptionRef.get(tokens), (token) => HttpClientRequest.bearerToken(request, token)),
          ),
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

  const session = Layer.succeed(Ports.Session)({
    accountId: account,
    token: Effect.map(SubscriptionRef.get(tokens), (token) => Option.some(Redacted.make(token))),
    changes: Stream.map(SubscriptionRef.changes(tokens), (token) => Option.some(Redacted.make(token))),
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

  const tokens = yield* SubscriptionRef.make(yield* tokenOf(sessionId));

  const context = yield* Layer.build(
    layers(account, tokens, new URL(`http://localhost:${address.port}`)),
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

  const status = run(Effect.flatMap(SyncClient.Service, (sync) => sync.status.get));
  const waiting = Effect.map(status, (now) => now.waiting);
  /** Why the engine holds what waits back. */
  const held = Effect.map(status, (now) => now.held);

  /** "Kurz bestätigen" as `Account.keep` does it: a new session, then the old one signs out. */
  const confirm = Effect.fnUntraced(function* (next: string) {
    yield* SubscriptionRef.set(tokens, yield* tokenOf(next));
    yield* signOut(sessionId);
  });

  return { confirm, run, latch, until, settled, homework, waiting, held };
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


const passkeyRow = (account: string, id: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`
      insert into auth_passkey (id, "publicKey", "userId", "credentialID", counter, "deviceType",
        "backedUp", transports, "createdAt", aaguid)
      values (${`${account}-${id}`}, 'key', ${account}, ${`${account}-cred-${id}`}, 0, 'multiDevice', true,
        'internal,hybrid', now(), '00000000-0000-0000-0000-000000000000')
    `,
  );

const prf = (fill: number) => Redacted.make(new Uint8Array(32).fill(fill));
const names: Rows.Names = { here: "Laptop", bySession: () => Option.none() };

describe.skipIf((Postgres18.socket ?? null) === null)("Removing a way in after Kurz bestätigen", () => {
  layer(server, { excludeTestServices: true })((it) => {
    it.effect.each([
      { account: "ann", remove: "passkey", by: "password" },
      { account: "ben", remove: "passkey", by: "passkey" },
      { account: "cem", remove: "card", by: "password" },
      { account: "dea", remove: "card", by: "passkey" },
    ] as const)("the student's own passkey still opens the notebook on a new device: $remove removed, confirmed by $by", ({ account, remove, by }) =>
      Effect.gen(function* () {
        const notebook = yield* student(account);
        yield* passkeyRow(account, "own");
        const own = `${account}-cred-own`;
        const laptop = yield* device(account, yield* KeyStoreTesting.signedIn(account, 1));
        yield* laptop.until("online");
        yield* laptop.run(NotebookKeys.settle);
        yield* laptop.settled;
        yield* laptop.run(NotebookKeys.addPasskeyWrapper(own, prf(7)));
        const homework = yield* decodeHomework({ notebook, id: "7f0f1f0e-5f0a-4d3c-8b1a-2f6d1c9e4a55", courseId: "MA23", title: "Seite 42", dueOn: "2027-01-11" });
        yield* laptop.run(Effect.flatMap(SyncClient.Service, (sync) => sync.mutate(Homework.create, homework)));
        yield* laptop.settled;

        if (remove === "passkey") {
          yield* passkeyRow(account, "second");
          yield* laptop.run(NotebookKeys.addPasskeyWrapper(`${account}-cred-second`, prf(8)));
        } else yield* laptop.run(Effect.andThen(NotebookKeys.replaceCard, NotebookKeys.cardSaved));

        /** Signs in on a new device with the student's own passkey: what it opens there. */
        const elsewhere = Effect.fnUntraced(function* (minutes: number) {
          const fresh = yield* device(account, yield* KeyStoreTesting.signedIn(account, minutes));
          yield* fresh.until("online");
          const problem = yield* fresh.run(
            NotebookKeys.usePasskey(own, Option.some(prf(7))).pipe(
              Effect.as("opened"),
              Effect.catchTags({ "NotebookKeys.Problem": ({ reason }) => Effect.succeed(reason) }),
            ),
          );

          if (problem === "opened") yield* fresh.settled;

          return { problem, homework: yield* fresh.homework };
        });

        const before = yield* elsewhere(2);

        // Later that week: the sign-in is too old, so the student confirms.
        yield* laptop.confirm(yield* KeyStoreTesting.signedIn(account, 0));

        if (by === "passkey") yield* laptop.run(NotebookKeys.afterConfirmation(own, Option.some(prf(7))));
        yield* laptop.run(NotebookKeys.settle);
        yield* laptop.settled;

        // "Entfernen" and "Entfernen?", as `WaysInSections` sends it.
        const shown = Effect.gen(function* () {
          yield* NotebookKeys.ownWrapperNow;
          const list = yield* Effect.flatMap(WaysInServer.Service, (ways) => ways.list);

          return { list, rows: Rows.rows(list, names, yield* DateTime.now) };
        });

        yield* laptop.run(
          Effect.gen(function* () {
            const ways = yield* WaysInServer.Service;
            const { list, rows } = yield* shown;
            const row = remove === "card" ? Option.getOrThrow(rows.card) : rows.passkeys.find((each) => each.passkey === `${account}-second`);
            if (row === undefined) return yield* Effect.die("nothing to remove");
            const choice = Rows.chosen(rows, new Set([row.key]));
            yield* NotebookKeys.removeRenewing(list.keys, Rows.dropped(list, rows, choice), (rotation) =>
              ways.remove({ sessions: [...choice.sessions], passkeys: [...choice.passkeys], card: choice.card, rotation }),
            );
          }),
        );
        yield* laptop.run(NotebookKeys.settle);
        yield* laptop.settled;

        const { rows } = yield* laptop.run(shown);
        const after = yield* elsewhere(3);

        expect({ before, says: rows.passkeys.map((row) => row.detail), after }).toEqual({
          before: { problem: "opened", homework: ["Seite 42"] },
          says: [expect.stringContaining("öffnet dein Notizbuch")],
          after: { problem: "opened", homework: ["Seite 42"] },
        });
      }),
    );
  });
});
