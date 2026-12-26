/**
 * The app's key steps (`NotebookKeys`) and its engine on a device database, over HTTP and the sync
 * WebSocket, against the server's own handlers on PostgreSQL 18.
 */
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as PgClient from "@effect/sql-pg/PgClient";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Api } from "@stu/api";
import { Accounts } from "@stu/api/Accounts";
import { Keys } from "@stu/api/Keys";
import { WaysIn as WaysInApi } from "@stu/api/WaysIn";
import { KeyServer } from "@stu/app/src/features/keys/KeyServer.ts";
import { KeptRenewals } from "@stu/app/src/infra/runtime/KeptRenewals.ts";
import { NotebookKeys } from "@stu/app/src/features/keys/NotebookKeys.ts";
import { WaysInServer } from "@stu/app/src/features/ways-in/WaysInServer.ts";
import { AuthApi } from "@stu/app/src/infra/auth/AuthApi.ts";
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
import { SchoolTesting } from "@stu/server/src/school/SchoolTesting.ts";
import { Notebooks } from "@stu/server/src/sync/Notebooks.ts";
import { PhotoAccounts } from "@stu/server/src/sync/PhotoAccounts.ts";
import { Sync } from "@stu/server/src/sync/Sync.ts";
import { Busy } from "@stu/server/src/routes/Busy.ts";
import { DeviceDatabase, Ports, SyncClient, WebSocketTransport } from "@stu/sync/client";
import { Listener, Spaces, SyncServer } from "@stu/sync/server";
import { MemoryBucket, Postgres18 } from "@stu/sync/testing";
import { serializeSignedCookie } from "better-call";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Redacted from "effect/Redacted";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcServer from "effect/rpc/RpcServer";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

export * as AppServerTesting from "./AppServerTesting.ts";

const authSecret = "a test secret that is long enough for Better Auth";

const env = (database: string) => ({
  STUDIENBUCH_ENVIRONMENT: "development",
  DATABASE_URL: `postgresql://postgres@localhost/${database}?host=${encodeURIComponent(Postgres18.socket ?? "")}`,
  PUBLIC_URL: "http://localhost:3000",
  AUTH_SECRET: authSecret,
  PASSKEY_RP_ID: "localhost",
  MAIL_URL: "capture:",
  MAIL_FROM: "Studienbuch <studienbuch@localhost>",
  PHOTO_ACCOUNTS: "*",
});

const calls = RpcServer.layerHttp({
  group: Keys.Rpcs.merge(WaysInApi.Rpcs),
  path: Api.path,
  protocol: "http",
}).pipe(Layer.provide([KeyCalls.handlers, WaysIn.handlers, Busy.layer, Api.serialization]));

/** Every mail the server sent, also the ones it sends after its answer. */
export class Mailbox extends Context.Service<Mailbox, Queue.Queue<Mail.Message>>()(
  "@stu/e2e/device/AppServerTesting/Mailbox",
) {}

const mail = Layer.effect(Mail.Service)(
  Effect.gen(function* () {
    const { send } = yield* Mail.Service;
    const mailbox = yield* Mailbox;

    return Mail.Service.of({
      send: (message) => Effect.tap(send(message), Queue.offer(mailbox, message)),
    });
  }),
).pipe(
  Layer.provide(Mail.layer),
  Layer.provideMerge(Layer.effect(Mailbox)(Queue.unbounded<Mail.Message>())),
);

/** The key calls, the ways in and sync as `serve` runs them, on a prepared database. */
export const server = Layer.unwrap(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ readonly name: string }>`select current_database() as name`;

    // The blob routes use some of these too.
    const engine = SyncServer.layer(Studienbuch.schema).pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          Listener.layer(PgClient.PgClient, (notification) => notification.payload),
          Sync.accountKeys,
          Deletion.accounts,
          MemoryBucket.layer,
          PhotoAccounts.layer,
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
      Layer.provideMerge(mail),
      Layer.provideMerge(Database.layer),
      Layer.provideMerge(Deployment.layer),
      Layer.provideMerge(
        ConfigProvider.layer(ConfigProvider.fromEnv({ env: env(row?.name ?? "") })),
      ),
    );
  }),
).pipe(Layer.provideMerge(DatabaseTesting.prepared), Layer.provideMerge(NodeServices.layer));

/** How a test's device differs from a student's own one that starts for the first time. */
export interface Options {
  /** "Öffentlicher Computer" (`Device.PublicComputer`). */
  readonly publicComputer?: boolean;
  /** What an earlier run of the app left in this device's keychain. */
  readonly keychain?: Keychain.Store["Service"];
  /** What the network does to a key call with this body. It delivers each by default. */
  readonly network?: (body: string) => Network;
}

/**
 * Whether a call arrives, is lost on its way, was taken and its answer is lost, or arrives twice, as
 * when something on the way sends it again.
 */
export type Network = "delivers" | "loses the call" | "loses the answer" | "delivers twice";

const bodyOf = ({ body }: HttpClientRequest.HttpClientRequest) =>
  body._tag === "Uint8Array" ? new TextDecoder().decode(body.body) : "";

/** Does to each call what `network` says of its body. */
const over = (client: HttpClient.HttpClient, network: (body: string) => Network) =>
  HttpClient.transform(client, (answer, request) => {
    const does = network(bodyOf(request));

    if (does === "delivers") return answer;

    if (does === "delivers twice") return Effect.andThen(answer, answer);

    const lost = Effect.fail(
      new HttpClientError.HttpClientError({
        reason: new HttpClientError.TransportError({ request }),
      }),
    );

    return does === "loses the call" ? lost : Effect.andThen(answer, lost);
  });

/** What one installation of the app runs on, signed in to `account` with the session `token` names. */
const layers = (
  account: string,
  tokens: SubscriptionRef.SubscriptionRef<string>,
  origin: URL,
  { publicComputer = false, keychain, network = () => "delivers" }: Options,
) => {
  const protocol = RpcClient.layerProtocolHttp({ url: `${origin.origin}${Api.path}` }).pipe(
    Layer.provide(
      Layer.effect(HttpClient.HttpClient)(
        Effect.map(HttpClient.HttpClient, (client) =>
          HttpClient.mapRequestEffect(over(client, network), (request) =>
            Effect.map(SubscriptionRef.get(tokens), (token) =>
              HttpClientRequest.bearerToken(request, token),
            ),
          ),
        ),
      ),
    ),
    Layer.provide([FetchHttpClient.layer, Api.serialization]),
  );

  // As `AccountEngine` builds the engine, whose own imports need React Native.
  const engine = KeptRenewals.ownSeal.pipe(
    Effect.map((ownSeal) =>
      SyncClient.layer(Studienbuch.schema, {
        ownSeal,
        downloads: publicComputer ? "opened" : "all",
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
    changes: Stream.map(SubscriptionRef.changes(tokens), (token) =>
      Option.some(Redacted.make(token)),
    ),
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
    AuthApi.layer.pipe(Layer.provide(protocol)),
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
        Layer.succeed(Device.PublicComputer)(publicComputer),
        Layer.succeed(Ports.Server)({ origin }),
        FetchHttpClient.layer,
        Socket.layerWebSocketConstructorGlobal,
        CryptoSuite.layer,
      ),
    ),
    // Each device has a keychain and an engine of its own.
    Layer.provideMerge(
      keychain === undefined
        ? Layer.fresh(MemoryKeychain.layer())
        : Layer.succeed(Keychain.Store)(keychain),
    ),
  );
};

type Running = Layer.Success<ReturnType<typeof layers>>;

/** A session's token, signed as a sign-in hands it out. `KeyStoreTesting.signedIn` makes it the id. */
export const tokenOf = (sessionId: string) =>
  Effect.map(
    Effect.promise(() => serializeSignedCookie("", sessionId, authSecret)),
    (cookie) => cookie.replace("=", ""),
  );

export const decodeHomework = Schema.decodeUnknownEffect(Homework.create.args);

/** One installation of the app signed in as `sessionId`, and what a student does on it. */
export const device = Effect.fnUntraced(function* (
  account: string,
  sessionId: string,
  options: Options = {},
) {
  const { address } = yield* HttpServer.HttpServer;

  if (address._tag === "UnixPathAddress") return yield* Effect.die("The server has no port");

  const tokens = yield* SubscriptionRef.make(yield* tokenOf(sessionId));

  const context = yield* Layer.build(
    layers(account, tokens, new URL(`http://localhost:${address.port}`), options),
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

  const online = until("online");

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
      yield* run(
        NotebookKeys.upkeep((found) =>
          Effect.sync(() => {
            stands = found;
          }),
        ),
      );
    }

    yield* run(Effect.flatMap(SyncClient.Service, (sync) => sync.refresh));

    return stands;
  });

  const write = (homework: typeof Homework.create.args.Type) =>
    run(Effect.flatMap(SyncClient.Service, (sync) => sync.mutate(Homework.create, homework)));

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

  // `Account.keep` reads the device's keychain, and a public computer has its card in memory only.
  const endWord = run(
    Effect.flatMap(Device.PublicComputer, (publicComputer) =>
      publicComputer ? Effect.void : NotebookKeys.endWord,
    ),
  );

  /** "Kurz bestätigen" as `Account.keep` does it: a new session, then the old one signs out. */
  const confirm = Effect.fnUntraced(function* (next: string) {
    const token = yield* tokenOf(next);
    yield* endWord;
    const old = yield* SubscriptionRef.getAndSet(tokens, token);
    yield* run(
      Effect.flatMap(AuthApi.Service, (api) =>
        api.signOut(Redacted.make(old), Redacted.make(token)),
      ),
    );
  });

  /** A new sign-in after the session ended, which leaves nothing to sign out. */
  const signInAgain = (next: string) =>
    Effect.andThen(
      endWord,
      Effect.flatMap(tokenOf(next), (token) => SubscriptionRef.set(tokens, token)),
    );

  return { confirm, signInAgain, run, online, latch, settled, write, homework, waiting, held };
});

/** A student's account with a notebook nobody wrote in yet, at a school. */
export const student = Effect.fnUntraced(function* (account: string) {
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

/** A passkey of the account as the server lists it: `cred-<id>`, saved with its transports. */
export const passkeyRow = (account: string, id: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`
      insert into auth_passkey (id, "publicKey", "userId", "credentialID", counter, "deviceType",
        "backedUp", transports, "createdAt", aaguid)
      values (${`${account}-${id}`}, 'key', ${account}, ${`${account}-cred-${id}`}, 0, 'multiDevice', true,
        'internal,hybrid', now(), '00000000-0000-0000-0000-000000000000')
    `,
  );

/** `/sign-out` with the token of `old`, naming `body.replacedBy`, as anyone holding them can. */
export const signOut = Effect.fnUntraced(function* (
  old: string,
  body: { readonly replacedBy?: string } = {},
) {
  const request = HttpClientRequest.post(`${Accounts.path}/sign-out`).pipe(
    HttpClientRequest.bearerToken(yield* tokenOf(old)),
    HttpClientRequest.bodyJsonUnsafe(body),
  );

  yield* (yield* HttpClient.HttpClient).execute(request);
});
