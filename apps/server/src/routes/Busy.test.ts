import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, layer } from "@effect/vitest";
import { Api } from "@stu/api";
import { Access } from "@stu/api/Access";
import { Accounts } from "@stu/api/Accounts";
import { Keys } from "@stu/api/Keys";
import { School } from "@stu/core";
import { TestCrypto } from "@stu/e2ee/testing";
import { Postgres18 } from "@stu/sync/testing";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as Layer from "effect/Layer";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { AccountLock } from "../account/AccountLock.ts";
import { Auth } from "../auth/Auth.ts";
import { AuthTesting } from "../auth/AuthTesting.ts";
import { Deployment } from "../infra/config/Deployment.ts";
import { Database } from "../infra/database/Database.ts";
import { DatabaseTesting } from "../infra/database/DatabaseTesting.ts";
import { HttpServerTesting } from "../infra/http/HttpServerTesting.ts";
import { Mail } from "../infra/mail/Mail.ts";
import { KeyStore } from "../keys/KeyStore.ts";
import { KeyStoreTesting } from "../keys/KeyStoreTesting.ts";
import { AccessCodes } from "../school/AccessCodes.ts";
import { Rpc as Route } from "./Rpc.ts";

const publicUrl = "http://localhost:3000";
const code = "B5Y0-0000-0000-0001";

/** The auth route and every RPC with `serve`'s own limits, and a school whose code signs up. */
const server = Layer.unwrap(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ readonly name: string }>`select current_database() as name`;
    const school = School.Id.make("busy-school");

    yield* sql`insert into space (id, kind) values (${school}, 'school')`;
    yield* AccessCodes.ensure({ school, kind: "student", maxUses: 100 }, code);

    const env = {
      STUDIENBUCH_ENVIRONMENT: "development",
      DATABASE_URL: `postgresql://postgres@localhost/${row?.name}?host=${encodeURIComponent(Postgres18.socket ?? "")}`,
      PUBLIC_URL: publicUrl,
      AUTH_SECRET: "a test secret that is long enough for Better Auth",
      PASSKEY_RP_ID: "localhost",
      MAIL_URL: "capture:",
      MAIL_FROM: "Studienbuch <studienbuch@localhost>",
      DEMO_KEY_SEED: "a demo key seed that is long enough for the tests",
    };

    return HttpRouter.serve(Layer.mergeAll(Auth.route, Route.layer), {
      disableLogger: true,
      disableListenLog: true,
    }).pipe(
      Layer.provideMerge(HttpServerTesting.layer),
      Layer.provideMerge(Auth.layer({ password: AuthTesting.password, keys: KeyStore.authSteps })),
      Layer.provideMerge(Mail.layer),
      Layer.provide(Database.layer),
      Layer.provideMerge(Deployment.layer),
      Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))),
    );
  }),
).pipe(Layer.provideMerge(DatabaseTesting.prepared), Layer.provideMerge(NodeServices.layer));

/** The HTTP protocol of a device's RPC client. */
const protocol = Layer.unwrap(
  Effect.map(HttpServer.HttpServer, ({ address }) =>
    RpcClient.layerProtocolHttp({
      url:
        address._tag === "UnixPathAddress"
          ? HttpServer.formatAddress(address)
          : `http://localhost:${address.port}${Api.path}`,
    }),
  ),
).pipe(Layer.provide([FetchHttpClient.layer, Api.serialization]));

const bearer = (token: string) => ({ headers: { authorization: `Bearer ${token}` } });

const SignedUp = Schema.Struct({ user: Schema.Struct({ id: Schema.String }) });

/** A student signed up with the Notfallkarte `fill` makes, whose device published its first key. */
const student = Effect.fnUntraced(function* (fill: number) {
  const sql = yield* SqlClient.SqlClient;
  const client = yield* RpcClient.make(Api.Rpcs);
  const login = KeyStoreTesting.loginOf(fill);
  const { token: reservation } = yield* client["Access.redeem"]({ code });

  const signedUp = yield* (yield* HttpClient.HttpClient).execute(
    HttpClientRequest.post(`${Accounts.path}${Accounts.cardSignUpPath}`, {
      headers: { origin: publicUrl, [Access.reservationHeader]: reservation },
    }).pipe(HttpClientRequest.bodyJsonUnsafe({ login })),
  );

  const { user } = yield* HttpClientResponse.schemaBodyJson(SignedUp)(signedUp);

  const as = bearer(signedUp.headers["set-auth-token"] ?? "no token");
  const { keys, record, device } = yield* KeyStoreTesting.firstDevice(user.id, fill);
  yield* client["Keys.init"]({ record, wrapper: device }, as);
  const card = yield* KeyStoreTesting.cardFrom(`${user.id}-card`, fill, keys);

  return { account: user.id, as, client, login, card, sql };
});

/** The tag a call failed with, or `Defect` for a failure without one, or `answered`. */
const outcome = <A, E extends { readonly _tag: string }, R>(call: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.exit(call), (exit) =>
    Exit.isSuccess(exit)
      ? "answered"
      : Exit.findErrorOption(exit).pipe((found) =>
          found._tag === "Some" ? found.value._tag : "Defect",
        ),
  );

describe.skipIf(Postgres18.socket === null)("Busy on PostgreSQL 18", () => {
  // The live clock: PostgreSQL ends a wait for a lock in real time.
  layer(server, { excludeTestServices: true })((it) => {
    it.effect(
      "a call that gave up on a lock says to try again, and the same call then goes through once",
      () =>
        Effect.gen(function* () {
          const reading = yield* student(1);
          const { account, as, client, login, card, sql } = yield* student(2);

          // The day a session check notes, which another request of the account writes just now.
          yield* sql`
            update account_activity set active_on = active_on - 1
            where account_id = ${reading.account}
          `;

          const send = client["Keys.addWrapper"]({ wrapper: card, login }, as);

          const day = yield* DatabaseTesting.holding(
            sql`select 1 from account_activity where account_id = ${reading.account} for update`,
          );

          // The account, held by another of the student's devices.
          const held = yield* DatabaseTesting.holding(AccountLock.alone(account));

          const outcomes = yield* Effect.all(
            {
              state: outcome(reading.client["Keys.state"](undefined, reading.as)),
              added: outcome(send),
            },
            { concurrency: "unbounded" },
          );

          yield* day.release;
          yield* held.release;

          assert.deepStrictEqual(outcomes, { state: "Busy.TryAgain", added: "Busy.TryAgain" });

          // Twice more, as after an answer that got lost.
          yield* send;
          yield* send;
          const { wrappers } = yield* client["Keys.state"](undefined, as);

          const logins = yield* sql`
            select 1 from auth_account where "userId" = ${account} and "providerId" = 'recovery-code'
          `;

          assert.strictEqual(
            wrappers.filter(({ statement }) => statement.id === card.statement.id).length,
            1,
          );
          assert.strictEqual(logins.length, 1);
        }).pipe(
          Effect.provide([protocol, TestCrypto.layer("Busy.test"), KeyStoreTesting.receipts]),
        ),
    );

    it.effect("every call that checks the session says so when the check gave up", () =>
      Effect.gen(function* () {
        const { as, client, sql } = yield* student(3);

        // The app one release back, whose `Keys.state` knows no such answer.
        const before = yield* RpcClient.make(
          RpcGroup.make(Rpc.make("Keys.state", { success: Keys.State, error: Keys.SignedOut })),
        );

        const held = yield* DatabaseTesting.holding(
          sql`lock table auth_session in access exclusive mode`,
        );

        const outcomes = yield* Effect.all(
          {
            state: outcome(client["Keys.state"](undefined, as)),
            seals: outcome(client["Keys.fetchSeals"]({ method: Keys.RecoveryCode.make({}) }, as)),
            ways: outcome(client["WaysIn.list"](undefined, as)),
            devices: outcome(client["Devices.list"](undefined, as)),
            deletion: outcome(client["AccountDeletion.delete"](undefined, as)),
            demo: outcome(client["Demo.rootKey"](undefined, as)),
            oldApp: outcome(before["Keys.state"](undefined, as)),
          },
          { concurrency: "unbounded" },
        );

        yield* held.release;

        assert.deepStrictEqual(outcomes, {
          state: "Busy.TryAgain",
          seals: "Busy.TryAgain",
          ways: "Busy.TryAgain",
          devices: "Busy.TryAgain",
          deletion: "Busy.TryAgain",
          demo: "Busy.TryAgain",
          // As it read the server's `Defect` before.
          oldApp: "Defect",
        });
      }).pipe(Effect.provide([protocol, TestCrypto.layer("Busy.test"), KeyStoreTesting.receipts])),
    );
  });
});
