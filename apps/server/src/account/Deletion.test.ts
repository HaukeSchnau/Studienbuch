import { HttpServerTesting } from "../infra/http/HttpServerTesting.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, layer } from "@effect/vitest";
import { Api } from "@stu/api";
import { Access } from "@stu/api/Access";
import { Accounts } from "@stu/api/Accounts";
import { Dev } from "@stu/api/Dev";
import { Keys } from "@stu/api/Keys";
import { School } from "@stu/core";
import { AccountKey, Wrapper } from "@stu/e2ee";
import { TestCrypto } from "@stu/e2ee/testing";
import { Ports } from "@stu/sync/server";
import { Postgres18 } from "@stu/sync/testing";
import * as Arr from "effect/Array";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";
import * as RpcClient from "effect/rpc/RpcClient";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { Pool } from "pg";
import { Auth } from "../auth/Auth.ts";
import { Containment } from "./Containment.ts";
import { AuthTesting } from "../auth/AuthTesting.ts";
import { CardLogins } from "../auth/CardLogins.ts";
import { Lockouts } from "../auth/Lockouts.ts";
import { Deletion } from "./Deletion.ts";
import { InstructedDeletion } from "./InstructedDeletion.ts";
import { DemoAccounts } from "../demo/DemoAccounts.ts";
import { Seed } from "../demo/Seed.ts";
import { Deployment } from "../infra/config/Deployment.ts";
import { Database } from "../infra/database/Database.ts";
import { DatabaseTesting } from "../infra/database/DatabaseTesting.ts";
import { Mail } from "../infra/mail/Mail.ts";
import { Rpc } from "../routes/Rpc.ts";
import { AccessCodes } from "../school/AccessCodes.ts";
import { KeyStore } from "../keys/KeyStore.ts";
import { KeyStoreTesting } from "../keys/KeyStoreTesting.ts";
import { SchoolTesting } from "../school/SchoolTesting.ts";

const publicUrl = "http://localhost:3000";

/** Every mail the server hands to `Mail`, also the ones it sends after answering. */
class Outbox extends Context.Service<Outbox, Queue.Queue<Mail.Message>>()(
  "@stu/server/account/Deletion.test/Outbox",
) {}

const watchedMail = Layer.effect(Mail.Service)(
  Effect.gen(function* () {
    const mail = yield* Mail.Service;
    const outbox = yield* Outbox;

    return Mail.Service.of({
      send: (message) => Effect.tap(mail.send(message), () => Queue.offer(outbox, message)),
    });
  }),
).pipe(
  Layer.provide(Mail.layer),
  Layer.provideMerge(Layer.effect(Outbox)(Queue.unbounded<Mail.Message>())),
);

const authSecret = "a test secret that is long enough for Better Auth";

/** A development server's environment on the test's database, with `secrets` over the defaults. */
const envOf = Effect.fn("DeletionTest.envOf")(function* (
  secrets: Readonly<Record<string, string>> = {},
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ readonly name: string }>`select current_database() as name`;
  const socket = encodeURIComponent(Postgres18.socket ?? "");

  return {
    STUDIENBUCH_ENVIRONMENT: "development",
    DATABASE_URL: `postgresql://postgres@localhost/${row?.name}?host=${socket}`,
    PUBLIC_URL: publicUrl,
    AUTH_SECRET: authSecret,
    PASSKEY_RP_ID: "localhost",
    MAIL_URL: "capture:",
    MAIL_FROM: "Studienbuch <studienbuch@localhost>",
    DEMO_KEY_SEED: "a demo key seed that is long enough for the tests",
    DEMO_PASSWORD: "a review password long enough",
    ...secrets,
  };
});

/** The auth route and every RPC as a development server under `env`. */
const serving = (env: Readonly<Record<string, string>>) =>
  HttpRouter.serve(Layer.mergeAll(Auth.route, Rpc.layer), {
    disableLogger: true,
    disableListenLog: true,
  }).pipe(
    Layer.provideMerge(HttpServerTesting.layer),
    Layer.provideMerge(Auth.layer({ password: AuthTesting.password, keys: KeyStore.authSteps })),
    Layer.provideMerge(watchedMail),
    Layer.provideMerge(Database.layer),
    Layer.provideMerge(Deployment.layer),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))),
  );

/** The auth route and every RPC on a database the demo seed filled, as a development server. */
const server = Layer.unwrap(
  Effect.gen(function* () {
    const env = yield* envOf();

    yield* Seed.run.pipe(
      Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))),
      Effect.provideService(Deployment.Current, { revision: "test", environment: "development" }),
    );

    return serving(env);
  }),
).pipe(
  Layer.provide([DatabaseTesting.prepared, DemoAccounts.seeding]),
  Layer.provideMerge(NodeServices.layer),
);

/** The `Api.Rpcs` client over HTTP, as a device calls it. */
const rpc = Effect.gen(function* () {
  const server = yield* HttpServer.HttpServer;
  const url = new URL(Api.path, HttpServer.formatAddress(server.address));

  return yield* RpcClient.make(Api.Rpcs).pipe(
    Effect.provide(
      RpcClient.layerProtocolHttp({ url: url.toString() }).pipe(
        Layer.provide([FetchHttpClient.layer, Api.serialization]),
      ),
    ),
  );
});

const bearer = (token: string) => ({ headers: { authorization: `Bearer ${token}` } });

const encoder = new TextEncoder();

/** `token` with the server's signature, as a bearer token carries it. */
const signed = (token: string) =>
  Effect.promise(() =>
    crypto.subtle
      .importKey("raw", encoder.encode(authSecret), { name: "HMAC", hash: "SHA-256" }, false, [
        "sign",
      ])
      .then((key) => crypto.subtle.sign("HMAC", key, encoder.encode(token)))
      .then((signature) => `${token}.${Base64.encode(new Uint8Array(signature))}`),
  );

/** The session token in a signed bearer, as `auth_session` keeps it. */
const rawOf = (signed: string) => decodeURIComponent(signed).split(".")[0] ?? "";

/**
 * How many rows of each table name any of `needles` anywhere, a table per line. A row is read as
 * its whole text, so a column added later is searched too.
 */
const mentions = (needles: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const tables = yield* sql<{ readonly name: string }>`
      select table_name as name from information_schema.tables
      where table_schema = 'public' and table_type = 'BASE TABLE'
        and table_name not like 'cluster_%' and table_name <> 'studienbuch_migration'
      order by table_name
    `;

    const counts = yield* Effect.forEach(
      tables,
      ({ name }) =>
        Effect.map(
          sql<{ readonly count: number }>`
          select count(*)::int as count from ${sql(name)} t
          where exists (select 1 from unnest(${needles}::text[]) n where strpos(t::text, n) > 0)
        `,
          ([row]) => [name, row?.count ?? 0] as const,
        ),
      { concurrency: 1 },
    );

    return counts.filter(([, count]) => count > 0).map(([name, count]) => `${name} ${count}`);
  });

/** All that names a deleted account: its entry, until the job copies it out within a minute (`DeletionList`). */
const onTheList = ["listed_deletion 1"];

/** Lena's id, address and notebook, which nothing else may name after her deletion. */
const lena = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql<{ readonly email: string; readonly notebook: string }>`
    select u.email, a.notebook_id as notebook
    from auth_user u join school_access a on a.account_id = u.id
    where u.id = 'demo-lena'
  `;

  return ["demo-lena", row?.email ?? "missing", row?.notebook ?? "missing"];
});

/** A Notfallkarte for Lena, sealed to her demo root key. */
const card = (rootKey: Uint8Array) =>
  Effect.gen(function* () {
    const keys = yield* AccountKey.derive(Redacted.make(rootKey), "demo-lena", 0);

    const made = yield* Wrapper.create(
      { id: "lena-card", kind: "code", place: "card", credentialId: "" },
      Redacted.make(new Uint8Array(16).fill(2)),
      keys,
    );

    return Keys.Sealed.make(made);
  }).pipe(Effect.provide(TestCrypto.layer("Deletion.test")));

/**
 * Lena on two devices, with a passkey, a Notfallkarte she used once and a reset code waiting. She
 * uploaded two photos, and an entry names one.
 */
const lenaEverywhere = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const client = yield* rpc;
  const phone = yield* client["Demo.signIn"]({ persona: "lena" });
  const laptop = yield* client["Demo.signIn"]({ persona: "lena" });

  yield* client["Keys.addWrapper"]({ wrapper: yield* card(phone.rootKey) }, bearer(phone.token));
  yield* client["Keys.fetchSeals"]({ method: Keys.RecoveryCode.make({}) }, bearer(laptop.token));

  yield* sql`
    insert into auth_passkey
      (id, "publicKey", "userId", "credentialID", counter, "deviceType", "backedUp", "createdAt")
    values ('lena-passkey', 'key', 'demo-lena', 'lena-credential', 0, 'multiDevice', true, now())
  `;

  yield* sql`
    insert into blob (hash, account_id, bytes)
    values ('named', 'demo-lena', 65564), ('waiting', 'demo-lena', 65564)
  `;

  yield* sql`
    insert into sync_row (space_id, tbl, id, version, envelope, ct)
    select notebook_id, '', 'with-photo', 1, '{"blobs":["named"]}', '\\x00'
    from school_access where account_id = 'demo-lena'
  `;

  yield* (yield* HttpClient.HttpClient).execute(
    HttpClientRequest.post(`${Accounts.path}/email-otp/request-password-reset`, {
      headers: { origin: publicUrl },
    }).pipe(HttpClientRequest.bodyJsonUnsafe({ email: "lena@demo.studienbuch.app" })),
  );

  // The reset starts after the answer; its mail goes once its code is stored.
  yield* Queue.take(yield* Outbox);

  return { phone: phone.token, laptop: laptop.token };
});

/** A Notfallkarte's login, 32 bytes of `byte`, as a device sends it. */
const loginOf = (byte: number) => Base64Url.encode(new Uint8Array(32).fill(byte));

/** Posts `body` to the auth route's `path`, as a device does. */
const post = (
  path: string,
  body: Readonly<Record<string, string>>,
  headers: Readonly<Record<string, string>> = {},
) =>
  Effect.flatMap(HttpClient.HttpClient, (http) =>
    http.execute(
      HttpClientRequest.post(`${Accounts.path}${path}`, {
        headers: { origin: publicUrl, ...headers },
      }).pipe(HttpClientRequest.bodyJsonUnsafe(body)),
    ),
  );

/** Signs up or in at the auth route's `path` with the Notfallkarte of `byte`s. */
const withCard = (path: string, byte: number, headers: Readonly<Record<string, string>> = {}) =>
  post(path, { login: loginOf(byte) }, headers);

/** The six digits of the next mail to `email` that carries a code. */
const codeFor = (email: string) =>
  Effect.flatMap(Outbox, (outbox) =>
    Queue.take(outbox).pipe(
      Effect.map(({ to, text }) =>
        Option.fromUndefinedOr(
          to === email ? /\b(?<code>\d{6})\b/u.exec(text)?.groups?.code : undefined,
        ),
      ),
      Effect.repeat({ until: Option.isSome }),
      Effect.map(Option.getOrElse(() => "no code")),
    ),
  );

const tokenOf = (response: HttpClientResponse.HttpClientResponse) =>
  Option.getOrElse(Headers.get(response.headers, "set-auth-token"), () => "no token");

/**
 * An account at the demo school without an address, signed up with the Notfallkarte of `byte`s:
 * its id, placeholder address, notebook and the signing-up device's bearer token.
 */
const cardAccount = (byte: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const client = yield* rpc;
    const { token: reservation } = yield* client["Access.redeem"]({ code: Dev.demoSchoolCode });

    const token = tokenOf(
      yield* withCard(Accounts.cardSignUpPath, byte, { [Access.reservationHeader]: reservation }),
    );

    const [account] = yield* sql<{
      readonly id: string;
      readonly email: string;
      readonly notebook: string;
    }>`
      select u.id, u.email, a.notebook_id as notebook
      from auth_session s join auth_user u on u.id = s."userId"
      join school_access a on a.account_id = u.id
      where s.token = ${rawOf(token)}
    `;

    return {
      id: account?.id ?? "missing",
      email: account?.email ?? "missing",
      notebook: account?.notebook ?? "missing",
      token,
    };
  });

/** Ages the session behind `token` past `Keys.freshSignInMinutes`. */
const ageSession = (token: string) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    Effect.flatMap(Ports.SessionResolver, (resolver) =>
      Effect.flatMap(resolver.resolve(Headers.fromInput(bearer(token).headers)), (session) =>
        Option.match(session, {
          onNone: () => Effect.die("no session"),
          onSome: ({ sessionId }) =>
            sql`
              update auth_session
              set "createdAt" = now() - make_interval(mins => ${Keys.freshSignInMinutes + 1})
              where id = ${sessionId}
            `,
        }),
      ),
    ),
  );

const sessionOf = (token: string) =>
  Effect.flatMap(Ports.SessionResolver, (resolver) =>
    Effect.map(resolver.resolve(Headers.fromInput(bearer(token).headers)), (session) =>
      Option.map(session, ({ sessionId }) => sessionId),
    ),
  );

describe.skipIf(Postgres18.socket === null)("Account deletion on PostgreSQL 18", () => {
  // The live clock: the wait for revocations has a real deadline.
  layer(server, { excludeTestServices: true })((it) => {
    it.effect(
      "leaves no row of the account in any table, ends every device's session and tells only its devices",
      () =>
        Effect.gen(function* () {
          const client = yield* rpc;
          const sql = yield* SqlClient.SqlClient;
          const resolver = yield* Ports.SessionResolver;
          const devices = yield* lenaEverywhere;
          // A shared persona can't delete itself (D98), so Lena's account stands for a student's own.
          yield* sql`delete from demo_account where account_id = 'demo-lena'`;
          const tom = (yield* client["Demo.signIn"]({ persona: "tom" })).token;
          const needles = yield* lena;
          const before = yield* mentions(needles);
          const toms = yield* mentions(["demo-tom"]);
          const sessions = [yield* sessionOf(devices.phone), yield* sessionOf(devices.laptop)];

          // A sign-in older than ten minutes proves nothing, and nobody signed out deletes anything.
          yield* ageSession(devices.laptop);

          const stale = yield* Effect.flip(
            client["AccountDeletion.delete"](undefined, bearer(devices.laptop)),
          );

          const nobody = yield* Effect.flip(client["AccountDeletion.delete"](undefined));

          const revoked = yield* Effect.forkChild(
            Stream.runCollect(Stream.take(resolver.revoked, 2)),
            { startImmediately: true },
          );

          yield* client["AccountDeletion.delete"](undefined, bearer(devices.phone));

          expect({
            stale: stale._tag,
            nobody: nobody._tag,
            before: before.length > 8,
            // So `after` shows the log's rows went with the devices' sync identities.
            logged: before.some((line) => line.startsWith("command_log ")),
            after: yield* mentions(needles),
            toms: yield* mentions(["demo-tom"]),
            revoked: Option.map(
              yield* Effect.timeoutOption(Fiber.join(revoked), "10 seconds"),
              (ids) => [...ids].toSorted(),
            ),
            resolved: [yield* sessionOf(devices.phone), yield* sessionOf(devices.laptop)],
            deleted: {
              phone: yield* client["AccountDeletion.deleted"](undefined, bearer(devices.phone)),
              laptop: yield* client["AccountDeletion.deleted"](undefined, bearer(devices.laptop)),
              tom: yield* client["AccountDeletion.deleted"](undefined, bearer(tom)),
              nobody: yield* client["AccountDeletion.deleted"](undefined),
              // A backup holds the phone's raw token, without the signature only the device has.
              raw: yield* client["AccountDeletion.deleted"](
                undefined,
                bearer(rawOf(devices.phone)),
              ),
              forged: yield* client["AccountDeletion.deleted"](
                undefined,
                bearer(`${rawOf(devices.phone)}.${btoa("not the server's signature")}`),
              ),
            },
            endedBy: {
              phone: yield* client["AccountDeletion.endedBy"](undefined, bearer(devices.phone)),
              tom: yield* client["AccountDeletion.endedBy"](undefined, bearer(tom)),
            },
            // The files go later (`BlobJob`), so their rows stay, and say since when.
            photos: yield* sql`
              select hash, unreferenced_since is not null as marked from blob
              where hash in ('named', 'waiting') order by hash
            `,
          }).toEqual({
            stale: "AccountDeletion.NotFresh",
            nobody: "AccountDeletion.SignedOut",
            before: true,
            logged: true,
            after: onTheList,
            toms,
            revoked: Option.some(Arr.getSomes(sessions).toSorted()),
            resolved: [Option.none(), Option.none()],
            deleted: {
              phone: true,
              laptop: true,
              tom: false,
              nobody: false,
              raw: false,
              forged: false,
            },
            endedBy: { phone: "accountDeleted", tom: null },
            photos: [
              { hash: "named", marked: true },
              { hash: "waiting", marked: false },
            ],
          });
        }),
    );

    // Whoever holds an unlocked phone and its mail app can reset the password, which deleted the
    // whole notebook a moment later.
    it.effect(
      "deletes nothing by a password reset less than a day ago, and at once by a passkey",
      () =>
        Effect.gen(function* () {
          const client = yield* rpc;
          const sql = yield* SqlClient.SqlClient;
          const { id, token } = yield* cardAccount(90);

          const deleting = Effect.match(
            client["AccountDeletion.delete"](undefined, bearer(token)),
            { onFailure: (error) => error._tag, onSuccess: () => "deleted" },
          );

          const signedInBy = (way: string) => sql`
          update auth_session set way = ${way}, "createdAt" = now() where "userId" = ${id}
        `;

          yield* ageSession(token);
          const old = yield* deleting;
          yield* sql`update auth_user set "passwordResetAt" = now() where id = ${id}`;
          yield* signedInBy("password");
          const afterReset = yield* deleting;
          yield* signedInBy("passkey");

          expect({ old, afterReset, byPasskey: yield* deleting }).toEqual({
            old: "AccountDeletion.NotFresh",
            afterReset: "AccountDeletion.NotFresh",
            byPasskey: "deleted",
          });
        }),
    );

    // A passkey or card counts at once after a reset, so the new password must not make one (ADR 0056).
    it.effect(
      "for a day a new password makes and confirms no card, changes no address and deletes nothing",
      () =>
        Effect.gen(function* () {
          const client = yield* rpc;
          const sql = yield* SqlClient.SqlClient;
          const email = "nele.neu@example.org";
          const first = { email, password: "ein-langes-passwort-1" };
          const second = { email, password: "ein-neues-passwort-2" };

          const { token: reservation } = yield* client["Access.redeem"]({
            code: Dev.demoSchoolCode,
          });

          const reserved = { [Access.reservationHeader]: reservation };

          yield* post("/sign-up/email", { ...first, name: "" }, reserved);

          const own = tokenOf(
            yield* post(
              "/email-otp/verify-email",
              { ...first, otp: yield* codeFor(email) },
              reserved,
            ),
          );

          const [account] = yield* sql<{ readonly id: string }>`
            select id from auth_user where email = ${email}
          `;

          const id = account?.id ?? "missing";
          const device = yield* KeyStoreTesting.firstDevice(id, 140);

          yield* client["Keys.init"](
            { record: device.record, wrapper: device.device },
            bearer(own),
          );

          const card = (fill: number) =>
            KeyStoreTesting.cardFrom(`nele-${fill}`, fill, device.keys);

          // It waits for the student to confirm it.
          const waiting = yield* client["Keys.newCard"](
            { wrapper: yield* card(142), login: loginOf(142), confirms: true },
            bearer(own),
          );

          yield* post("/email-otp/request-password-reset", { email });

          const reset = yield* post("/email-otp/reset-password", {
            ...second,
            otp: yield* codeFor(email),
          });

          // The notice about it goes out in the background, and no later test may find it.
          const { subject } = yield* Queue.take(yield* Outbox);
          const later = bearer(tokenOf(yield* post("/sign-in/email", second)));

          const answer = <A, E extends { readonly _tag: string }, R>(
            call: Effect.Effect<A, E, R>,
          ) => Effect.match(call, { onFailure: ({ _tag }) => _tag, onSuccess: () => "done" });

          const status = Effect.map(
            (response: HttpClientResponse.HttpClientResponse) => response.status,
          );

          const deleting = answer(client["AccountDeletion.delete"](undefined, later));
          const wrapper = yield* card(143);
          const login = loginOf(143);

          const day = {
            makes: yield* answer(client["Keys.newCard"]({ wrapper, login, confirms: true }, later)),
            makesOneThatSignsIn: yield* answer(
              client["Keys.newCard"]({ wrapper, login, confirms: true, signsIn: true }, later),
            ),
            asTheReleaseBefore: yield* answer(client["Keys.addWrapper"]({ wrapper, login }, later)),
            confirms: yield* answer(client["Keys.confirmCard"]({ login }, later)),
            confirmsTheWaitingOne: yield* answer(
              client["Keys.confirmCard"]({ login: loginOf(142) }, later),
            ),
            signsInWithEither: [
              yield* status(withCard(Accounts.cardSignInPath, 142)),
              yield* status(withCard(Accounts.cardSignInPath, 143)),
            ],
            changesTheAddress: yield* status(
              post(
                Accounts.requestAddressPath,
                { newEmail: "nele.anders@example.org" },
                later.headers,
              ),
            ),
            removesTheAddress: yield* status(
              post(Accounts.removeAddressPath, { email }, later.headers),
            ),
            deletes: yield* deleting,
          };

          yield* sql`
            update auth_user set "passwordResetAt" = now() - interval '25 hours' where id = ${id}
          `;

          expect({
            waiting,
            reset: [reset.status, subject],
            day,
            after: yield* deleting,
          }).toEqual({
            waiting: "added",
            reset: [200, "Dein Passwort wurde geändert"],
            day: {
              makes: "Keys.NotFresh",
              makesOneThatSignsIn: "Keys.NotFresh",
              asTheReleaseBefore: "Keys.NotFresh",
              confirms: "Keys.Invalid",
              confirmsTheWaitingOne: "Keys.NotFresh",
              signsInWithEither: [401, 401],
              changesTheAddress: 403,
              removesTheAddress: 403,
              deletes: "AccountDeletion.NotFresh",
            },
            after: "done",
          });
        }).pipe(Effect.provide(TestCrypto.layer("Deletion.test"))),
    );

    // D98: every tester shares the personas, so none deletes one or removes another's device. The
    // refusal comes before the sign-in check, so a stale sign-in isn't asked to confirm only to be
    // refused.
    it.effect(
      "refuses to delete a demo persona's account or remove its devices, and leaves every row",
      () =>
        Effect.gen(function* () {
          const client = yield* rpc;
          const tom = (yield* client["Demo.signIn"]({ persona: "tom" })).token;
          const other = (yield* client["Demo.signIn"]({ persona: "tom" })).token;
          // His first requests note his day (`InactiveAccounts.seen`) before the refusal.
          const otherId = Option.getOrElse(yield* sessionOf(other), () => "");
          yield* sessionOf(tom);
          const before = yield* mentions(["demo-tom"]);
          const deleting = client["AccountDeletion.delete"](undefined, bearer(tom));
          const removing = client["Devices.remove"]({ id: otherId }, bearer(tom));
          const fresh = [yield* Effect.flip(deleting), yield* Effect.flip(removing)];
          yield* ageSession(tom);
          const stale = [yield* Effect.flip(deleting), yield* Effect.flip(removing)];

          expect({
            refused: [...fresh, ...stale].map((error) => error._tag),
            rows: before.length > 4,
            after: yield* mentions(["demo-tom"]),
            sessions: [
              Option.isSome(yield* sessionOf(tom)),
              Option.isSome(yield* sessionOf(other)),
            ],
          }).toEqual({
            refused: [
              "AccountDeletion.DemoAccount",
              "Devices.DemoAccount",
              "AccountDeletion.DemoAccount",
              "Devices.DemoAccount",
            ],
            rows: true,
            after: before,
            sessions: [true, true],
          });
        }),
    );

    // The question about an ended session meets a failing database. The device can't tell yet
    // whether the account was deleted, so the answer is an error it asks again after.
    it.effect("a database failure answers why a session ended with Unavailable", () =>
      Effect.gen(function* () {
        const client = yield* rpc;
        const sql = yield* SqlClient.SqlClient;
        const tom = (yield* client["Demo.signIn"]({ persona: "tom" })).token;

        const failed = yield* Effect.acquireUseRelease(
          sql`alter table deleted_session rename to deleted_session_away`,
          () =>
            Effect.all(
              [
                Effect.flip(client["AccountDeletion.deleted"](undefined, bearer(tom))),
                Effect.flip(client["AccountDeletion.endedBy"](undefined, bearer(tom))),
                Effect.flip(client["AccountDeletion.whyEnded"](undefined, bearer(tom))),
              ],
              { concurrency: 1 },
            ),
          () => Effect.orDie(sql`alter table deleted_session_away rename to deleted_session`),
        );

        expect(failed.map((error) => error._tag)).toEqual([
          "AccountDeletion.Unavailable",
          "AccountDeletion.Unavailable",
          "AccountDeletion.Unavailable",
        ]);
      }),
    );

    // "Geräte" (ADR 0039): Tom lists his devices on his laptop and removes the phone he lost. The
    // phone's session ends, and it learns why when it comes back, also as the release before
    // `endedBy` asks. Nobody removes a device of another account, or their own.
    it.effect("removes another device of the account, which wipes itself when it comes back", () =>
      Effect.gen(function* () {
        const client = yield* rpc;
        const sql = yield* SqlClient.SqlClient;
        const resolver = yield* Ports.SessionResolver;
        const signIn = Effect.map(client["Demo.signIn"]({ persona: "tom" }), (in_) => in_.token);
        const phone = yield* signIn;
        const laptop = yield* signIn;
        const old = yield* signIn;
        // A shared persona's devices stay (D98), so Tom's account stands for a student's own.
        yield* sql`delete from demo_account where account_id = 'demo-tom'`;

        const idOf = (token: string) =>
          Effect.map(
            sessionOf(token),
            Option.getOrElse(() => ""),
          );

        const [phoneId, laptopId] = [yield* idOf(phone), yield* idOf(laptop)];
        yield* ageSession(old);

        yield* sql`
          insert into auth_user (id, name, email, "emailVerified")
          values ('stranger', '', 'stranger@example.org', true)
        `;

        yield* sql`
          insert into auth_session (id, "expiresAt", token, "userId")
          values ('stranger-phone', now() + interval '1 day', 'token-stranger-phone', 'stranger')
        `;

        const listed = (yield* client["Devices.list"](undefined, bearer(laptop))).filter(
          (device) => device.id === phoneId || device.id === laptopId,
        );

        const refused = {
          stale: yield* Effect.flip(client["Devices.remove"]({ id: phoneId }, bearer(old))),
          self: yield* Effect.flip(client["Devices.remove"]({ id: laptopId }, bearer(laptop))),
          stranger: yield* Effect.flip(
            client["Devices.remove"]({ id: "stranger-phone" }, bearer(laptop)),
          ),
          nobody: yield* Effect.flip(client["Devices.remove"]({ id: phoneId })),
        };

        const revoked = yield* Effect.forkChild(Stream.runHead(resolver.revoked), {
          startImmediately: true,
        });

        yield* client["Devices.remove"]({ id: phoneId }, bearer(laptop));

        const strangers = yield* sql`select 1 from auth_session where id = 'stranger-phone'`;
        yield* sql`delete from auth_user where id = 'stranger'`;

        expect({
          listed: listed.map((device) => [device.id, device.current]),
          refused: Object.fromEntries(
            Object.entries(refused).map(([name, error]) => [name, error._tag]),
          ),
          revoked: Option.flatten(yield* Effect.timeoutOption(Fiber.join(revoked), "10 seconds")),
          resolved: [yield* sessionOf(phone), yield* sessionOf(laptop)],
          again: (yield* Effect.flip(client["Devices.remove"]({ id: phoneId }, bearer(laptop))))
            ._tag,
          deleted: yield* client["AccountDeletion.deleted"](undefined, bearer(phone)),
          endedBy: {
            phone: yield* client["AccountDeletion.endedBy"](undefined, bearer(phone)),
            laptop: yield* client["AccountDeletion.endedBy"](undefined, bearer(laptop)),
          },
          strangers: strangers.length,
        }).toEqual({
          listed: [
            [phoneId, false],
            [laptopId, true],
          ],
          refused: {
            stale: "Devices.NotFresh",
            self: "Devices.NotFound",
            stranger: "Devices.NotFound",
            nobody: "Devices.SignedOut",
          },
          revoked: Option.some(phoneId),
          resolved: [Option.none(), Option.some(laptopId)],
          again: "Devices.NotFound",
          deleted: true,
          endedBy: { phone: "deviceRemoved", laptop: null },
          strangers: 1,
        });

        // An operator then locks Tom's account from the console, which ends its sessions. The lost
        // phone still wipes itself when it comes back, and the laptop keeps its data.
        yield* Containment.lock("demo-tom", "incident-1");

        expect({
          resolved: yield* sessionOf(laptop),
          deleted: yield* client["AccountDeletion.deleted"](undefined, bearer(phone)),
          phone: yield* client["AccountDeletion.endedBy"](undefined, bearer(phone)),
          laptop: yield* client["AccountDeletion.endedBy"](undefined, bearer(laptop)),
        }).toEqual({
          resolved: Option.none(),
          deleted: true,
          phone: "deviceRemoved",
          laptop: null,
        });
      }),
    );

    // A school has a locked student's account deleted (`accounts delete`). The devices the lock
    // signed out keep their copy while it stands, an unlock too, and wipe themselves after. Nobody
    // else learns of it: an id, a card or an unsigned token answers as for an account that never
    // existed (legal thread, 12.12.).
    it.effect(
      "a device a lock signed out wipes itself once the school has the account deleted",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const client = yield* rpc;
          const paul = yield* cardAccount(11);
          const laptop = tokenOf(yield* withCard(Accounts.cardSignInPath, 11));

          const [school] = yield* sql<{ readonly id: string }>`
          select school_id as id from school_access where account_id = ${paul.id}
        `;

          const endedBy = (token: string) =>
            client["AccountDeletion.endedBy"](undefined, bearer(token));

          const devices = Effect.all(
            {
              phone: endedBy(paul.token),
              laptop: endedBy(laptop),
              // As the release before `endedBy` asks.
              deleted: client["AccountDeletion.deleted"](undefined, bearer(paul.token)),
            },
            { concurrency: 1 },
          );

          /** What someone hears who holds the card of `byte`s, the account `id` or a session's `raw` token. */
          const stranger = (byte: number, id: string, raw: string) =>
            Effect.gen(function* () {
              const signIn = yield* withCard(Accounts.cardSignInPath, byte);

              return {
                card: { status: signIn.status, body: yield* signIn.json },
                // Even with the server's own signature, an id is no token.
                id: yield* endedBy(yield* signed(id)),
                // A backup holds the raw token, without the signature only the device has.
                raw: yield* endedBy(raw),
                forged: yield* endedBy(`${raw}.${btoa("not the server's signature")}`),
                nobody: yield* client["AccountDeletion.endedBy"](undefined),
              };
            });

          yield* Containment.lock(paul.id, "qa1212f-delete");
          const locked = yield* devices;
          yield* Lockouts.unlock(paul.id);
          const unlocked = yield* devices;
          yield* Containment.lock(paul.id, "qa1212f-delete");

          const deletion = yield* InstructedDeletion.run(
            paul.id,
            School.Id.make(school?.id ?? "missing"),
            {
              reference: "Schreiben vom 12.12.2026",
              by: "deletion-test",
            },
          );

          expect({
            locked,
            unlocked,
            deletion,
            deleted: yield* devices,
            stranger: yield* stranger(11, paul.id, rawOf(paul.token)),
            after: yield* mentions([paul.id, paul.email, paul.notebook]),
          }).toEqual({
            locked: { phone: null, laptop: null, deleted: false },
            unlocked: { phone: null, laptop: null, deleted: false },
            deletion: { deleted: true, sessions: 0 },
            deleted: { phone: "accountDeleted", laptop: "accountDeleted", deleted: true },
            stranger: yield* stranger(12, "never-signed-up", "a-token-no-session-had"),
            after: onTheList,
          });
        }),
    );

    // A phone that was off during the school's whole notice asks whether the school was the reason.
    // `endedBy` still says `accountDeleted`, which the app a release back can read. Any other
    // deletion says no, a release that didn't note it leaves it open, and only the session's own
    // signed token learns anything.
    it.effect("only a session a school's exit ended learns that the school was the reason", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const client = yield* rpc;
        const leaver = yield* cardAccount(21);
        const deleter = yield* cardAccount(22);
        const earlier = yield* cardAccount(23);
        yield* Deletion.run(leaver.id, { listed: true, schoolEnded: true });
        yield* Deletion.run(deleter.id, { listed: true });
        yield* Deletion.run(earlier.id, { listed: true });

        // As the release before writes it.
        yield* sql`
          update deleted_session set school_ended = default
          where token_hash = encode(sha256(convert_to(${rawOf(earlier.token)}, 'UTF8')), 'hex')
        `;

        const why = (token: string) => client["AccountDeletion.whyEnded"](undefined, bearer(token));

        expect({
          leaver: yield* why(leaver.token),
          before: yield* client["AccountDeletion.endedBy"](undefined, bearer(leaver.token)),
          deleter: yield* why(deleter.token),
          earlier: yield* why(earlier.token),
          raw: yield* why(rawOf(leaver.token)),
          id: yield* why(yield* signed(leaver.id)),
          nobody: yield* client["AccountDeletion.whyEnded"](undefined),
        }).toEqual({
          leaver: { ending: "accountDeleted", schoolEnded: true },
          before: "accountDeleted",
          deleter: { ending: "accountDeleted", schoolEnded: false },
          earlier: { ending: "accountDeleted", schoolEnded: null },
          raw: null,
          id: null,
          nobody: null,
        });
      }),
    );

    // A card sign-in holds its login while Better Auth's own pool adds the session, and the
    // account's deletion starts in between. The sign-in finishes, and the deletion ends its session
    // too, with nothing of the account left.
    it.effect(
      "a card sign-in under way and a deletion both finish, and nothing of it remains",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const login = Base64Url.encode(new Uint8Array(32).fill(9));

          const [database] = yield* sql<{
            readonly name: string;
          }>`select current_database() as name`;

          // Better Auth's pool: a session insert of its own, outside the sign-in's transaction.
          const pool = yield* Effect.acquireRelease(
            Effect.sync(
              () =>
                new Pool({
                  connectionString: `postgresql://postgres@localhost/${database?.name}?host=${encodeURIComponent(Postgres18.socket ?? "")}`,
                  statement_timeout: 15_000,
                }),
            ),
            (opened) => Effect.promise(() => opened.end()),
          );

          yield* sql`
          insert into auth_user (id, name, email, "emailVerified")
          values ('carded', '', 'carded@konto.placeholder.invalid', false)
        `;

          yield* sql`
          insert into auth_account (id, "accountId", "providerId", "userId")
          values ('carded-card', ${yield* CardLogins.digest(login)}, ${CardLogins.provider}, 'carded')
        `;

          const held = yield* Deferred.make<void>();
          const release = yield* Deferred.make<void>();

          const signingIn = yield* Effect.forkChild(
            CardLogins.signingIn(login, (account) =>
              Effect.gen(function* () {
                yield* Deferred.succeed(held, undefined);
                yield* Deferred.await(release);

                yield* Effect.tryPromise(() =>
                  pool.query(
                    `insert into auth_session (id, "expiresAt", token, "userId")
                   values ('carded-session', now() + interval '1 day', 'token-carded', $1)`,
                    [account],
                  ),
                );
              }),
            ),
          );

          yield* Deferred.await(held);
          const deleting = yield* Effect.forkChild(Deletion.run("carded", { listed: true }));

          // The deletion runs to its end, or waits for the login the sign-in holds.
          yield* Effect.raceFirst(
            deleting.pipe(Fiber.await, Effect.asVoid),
            DatabaseTesting.someoneWaits,
          );

          yield* Deferred.succeed(release, undefined);

          const finished = {
            // Each ended within the time, and succeeded: the sign-in made its session.
            signIn: Option.exists(
              yield* Effect.timeoutOption(Fiber.await(signingIn), "10 seconds"),
              (exit) => Exit.isSuccess(exit) && Option.isSome(exit.value),
            ),
            deletion: Option.exists(
              yield* Effect.timeoutOption(Fiber.await(deleting), "10 seconds"),
              Exit.isSuccess,
            ),
          };

          expect({
            finished,
            left: yield* mentions(["carded", "carded@konto.placeholder.invalid", "token-carded"]),
          }).toEqual({ finished: { signIn: true, deletion: true }, left: onTheList });
        }),
    );

    // A deletion outside the app, as the inactivity job or the operator will run it, closes the
    // account's connections as the app's does.
    it.effect("any caller of run ends the account's sessions for the resolver", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const resolver = yield* Ports.SessionResolver;

        yield* sql`
          insert into auth_user (id, name, email, "emailVerified")
          values ('inactive', '', 'inactive@example.org', true)
        `;

        yield* sql`
          insert into auth_session (id, "expiresAt", token, "userId") values
            ('inactive-phone', now() + interval '1 day', 'token-inactive-phone', 'inactive'),
            ('inactive-laptop', now() + interval '1 day', 'token-inactive-laptop', 'inactive')
        `;

        const revoked = yield* Effect.forkChild(
          Stream.runCollect(Stream.take(resolver.revoked, 2)),
          { startImmediately: true },
        );

        yield* Deletion.run("inactive", { listed: true });

        expect(
          Option.map(yield* Effect.timeoutOption(Fiber.join(revoked), "10 seconds"), (ids) =>
            [...ids].toSorted(),
          ),
        ).toEqual(Option.some(["inactive-laptop", "inactive-phone"]));
      }),
    );

    it.effect(
      "a deletion, and a reset of a sign-up that shares its reservation, wait out a publish past the pool's limits",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`insert into space (id, kind) values ('held-school', 'school')`;

          yield* sql`
          insert into auth_user (id, name, email, "emailVerified")
          values ('held-ida', '', 'held-ida@example.org', true)
        `;

          yield* sql`
          insert into space_member (space_id, account_id, role) values ('held-school', 'held-ida', 'reader')
        `;

          // Ida's code use, with which Ole's unconfirmed sign-up of a mistyped address came too.
          const [code] = yield* sql<{ readonly id: string }>`
          insert into access_code (school_id, kind, secret_hash, max_uses, uses)
          values ('held-school', 'student', 'held-code', 30, 1) returning id
        `;

          const [reservation] = yield* sql<{ readonly id: string }>`
          insert into access_reservation (code_id, token_hash, expires_at, spent_at, spent_by)
          values (${code?.id}, 'held-token', now() + interval '1 hour', now(), 'held-ida')
          returning id
        `;

          yield* sql`
          insert into auth_user (id, name, email, "emailVerified")
          values ('held-ole', '', 'held-ole@example.org', false)
        `;

          yield* sql`
          insert into access_sign_up (account_id, reservation_id, password_hash)
          values ('held-ole', ${reservation?.id}, 'hash-ole')
        `;

          // As a publish holds its school's space for its whole run.
          const { release } = yield* DatabaseTesting.holding(
            sql`select 1 from space where id = 'held-school' for no key update`,
          );

          const deleting = yield* Effect.forkChild(Deletion.run("held-ida", { listed: true }));
          yield* DatabaseTesting.someoneWaits;
          // Ole asks for a reset meanwhile, which waits for the reservation the deletion holds.
          const forgetting = yield* Effect.forkChild(AccessCodes.forgetSignUpPasswords("held-ole"));

          const both = Effect.all([Fiber.join(deleting), Fiber.join(forgetting)], {
            concurrency: 2,
          });

          // A path that gave up fails the race with the pool's lock timeout.
          yield* Effect.raceFirst(
            DatabaseTesting.waitedFor(2, Database.limits.lock + 1_000),
            Effect.asVoid(both),
          );

          yield* release;
          yield* both;

          expect({
            ida: yield* sql`select 1 from auth_user where id = 'held-ida'`,
            ole: yield* sql`select password_hash as hash from access_sign_up where account_id = 'held-ole'`,
          }).toEqual({ ida: [], ole: [{ hash: null }] });
        }),
    );

    it.effect(
      "deletes the codes of its own address only, though `_` matches any letter in LIKE",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          yield* sql`
          insert into auth_user (id, name, email, "emailVerified") values
            ('a-under-b', '', 'a_b@example.org', true), ('a-x-b', '', 'axb@example.org', true)
        `;

          yield* sql`
          insert into auth_verification (id, identifier, value, "expiresAt") values
            ('code-a-under-b', 'email-verification-otp-a_b@example.org', 'hash:0', now() + interval '1 hour'),
            ('code-a-x-b', 'email-verification-otp-axb@example.org', 'hash:0', now() + interval '1 hour'),
            ('code-a-under-b-change', 'change-email-otp-a_b@example.org-neu@example.org', 'hash:0', now() + interval '1 hour'),
            ('code-a-x-b-change', 'change-email-otp-axb@example.org-neu@example.org', 'hash:0', now() + interval '1 hour')
        `;

          yield* Deletion.run("a-under-b", { listed: true });

          const codes = yield* sql<{ readonly id: string }>`
          select id from auth_verification where id like 'code-a-%' order by id
        `;

          expect(codes.map((row) => row.id)).toEqual(["code-a-x-b", "code-a-x-b-change"]);
        }),
    );

    it.effect(
      "deletes an account without an address, with its card login and passkey, and mails nothing",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const client = yield* rpc;
          const outbox = yield* Outbox;
          const account = yield* cardAccount(7);
          const needles = [account.id, account.email];

          yield* sql`
            insert into auth_passkey
              (id, "publicKey", "userId", "credentialID", counter, "deviceType", "backedUp", "createdAt")
            values ('card-passkey', 'key', ${account.id}, 'card-credential', 0, 'singleDevice', true, now())
          `;

          const before = yield* mentions([...needles, account.notebook]);
          yield* client["AccountDeletion.delete"](undefined, bearer(account.token));

          expect({
            placeholder: Accounts.isPlaceholder(account.email),
            before: before.filter((line) => /^auth_(account|passkey|user) /u.test(line)),
            after: yield* mentions([...needles, account.notebook]),
            mailed: yield* Queue.size(outbox),
          }).toEqual({
            placeholder: true,
            before: ["auth_account 1", "auth_passkey 1", "auth_user 1"],
            after: onTheList,
            mailed: 0,
          });
        }),
    );
  });

  // An operator rotates `AUTH_SECRET` in an incident (docs/operations/incident-response.md). Tom
  // removed his lost phone before, and it comes back after the rotation with a bearer the old
  // secret signed.
  layer(server, { excludeTestServices: true })((it) => {
    it.effect(
      "a removed device still wipes itself after AUTH_SECRET rotates, and the old secret opens nothing else",
      () =>
        Effect.gen(function* () {
          const client = yield* rpc;
          const sql = yield* SqlClient.SqlClient;
          const signIn = Effect.map(client["Demo.signIn"]({ persona: "tom" }), (in_) => in_.token);
          const phone = yield* signIn;
          const laptop = yield* signIn;
          // A shared persona's devices stay (D98), so Tom's account stands for a student's own.
          yield* sql`delete from demo_account where account_id = 'demo-tom'`;
          const phoneId = Option.getOrElse(yield* sessionOf(phone), () => "");
          yield* client["Devices.remove"]({ id: phoneId }, bearer(laptop));

          const tagOf = <A, E extends { readonly _tag: string }, R>(
            effect: Effect.Effect<A, E, R>,
          ) =>
            Effect.match(effect, { onFailure: (error) => error._tag, onSuccess: () => "answered" });

          /** `effect` against a second server on this database, under `secrets`. */
          const under = <A, E, R>(
            secrets: Readonly<Record<string, string>>,
            effect: Effect.Effect<A, E, R>,
          ) =>
            Effect.flatMap(envOf(secrets), (env) =>
              // Local, so it builds its own handlers rather than reuse the first server's.
              Effect.provide(effect, serving(env), { local: true }),
            );

          /** What Tom's devices hear from a server under `secrets`. */
          const heard = (secrets: Readonly<Record<string, string>>) =>
            under(
              secrets,
              Effect.gen(function* () {
                const rotated = yield* rpc;

                return {
                  phone: yield* rotated["AccountDeletion.endedBy"](undefined, bearer(phone)),
                  deleted: yield* rotated["AccountDeletion.deleted"](undefined, bearer(phone)),
                  // A backup holds the phone's raw token, without the signature only it has.
                  raw: yield* rotated["AccountDeletion.deleted"](undefined, bearer(rawOf(phone))),
                  laptop: yield* rotated["AccountDeletion.endedBy"](undefined, bearer(laptop)),
                  devices: yield* tagOf(rotated["Devices.list"](undefined, bearer(laptop))),
                };
              }),
            );

          const rotation = {
            AUTH_SECRET: "the secret after the rotation, long enough for Better Auth",
            AUTH_SECRET_PREVIOUS: authSecret,
          };

          expect({
            before: yield* heard({}),
            // A server that wasn't told the old secret.
            rotated: yield* heard({ AUTH_SECRET: rotation.AUTH_SECRET }),
            within: yield* heard({ ...rotation, AUTH_SECRET_PREVIOUS_UNTIL: "2999-01-01" }),
            over: yield* heard({ ...rotation, AUTH_SECRET_PREVIOUS_UNTIL: "2020-01-01" }),
          }).toEqual({
            before: {
              phone: "deviceRemoved",
              deleted: true,
              raw: false,
              laptop: null,
              devices: "answered",
            },
            rotated: {
              phone: null,
              deleted: false,
              raw: false,
              laptop: null,
              devices: "Devices.SignedOut",
            },
            within: {
              phone: "deviceRemoved",
              deleted: true,
              raw: false,
              laptop: null,
              devices: "Devices.SignedOut",
            },
            over: {
              phone: null,
              deleted: false,
              raw: false,
              laptop: null,
              devices: "Devices.SignedOut",
            },
          });

          // The old secret deletes nothing either: the laptop is signed out under the new one.
          const deleting = yield* under(
            { ...rotation, AUTH_SECRET_PREVIOUS_UNTIL: "2999-01-01" },
            tagOf(
              Effect.flatMap(rpc, (rotated) =>
                rotated["AccountDeletion.delete"](undefined, bearer(laptop)),
              ),
            ),
          );

          // Nor does a server start with an old secret anyone could sign with, or without its day.
          const starts = (secrets: Readonly<Record<string, string>>) =>
            Effect.map(Effect.exit(under(secrets, rpc)), Exit.isSuccess);

          expect({
            deleting,
            account: (yield* sql`select 1 from auth_user where id = 'demo-tom'`).length,
            short: yield* starts({
              ...rotation,
              AUTH_SECRET_PREVIOUS: "guessable",
              AUTH_SECRET_PREVIOUS_UNTIL: "2999-01-01",
            }),
            undated: yield* starts(rotation),
            unsigned: yield* starts({ AUTH_SECRET_PREVIOUS_UNTIL: "2999-01-01" }),
            german: yield* starts({ ...rotation, AUTH_SECRET_PREVIOUS_UNTIL: "12.03.2999" }),
          }).toEqual({
            deleting: "AccountDeletion.SignedOut",
            account: 1,
            short: false,
            undated: false,
            unsigned: false,
            german: false,
          });
        }),
    );
  });
});

// The Urbs legal thread, 12.12.: a hash of a session the console ended goes 90 days after it ended,
// one a deletion left 13 months after the deletion.
describe.skipIf(Postgres18.socket === null)("Session hashes on PostgreSQL 18", () => {
  layer(SchoolTesting.database.pipe(Layer.merge(Deletion.ended)))((it) => {
    const { signedIn } = KeyStoreTesting;

    /** When `table` stamped the hash of `token`'s session, up to the next millisecond. */
    const stamped = (table: "ended_session" | "deleted_session", token: string) =>
      Effect.flatMap(SqlClient.SqlClient, (sql) =>
        Effect.map(
          sql<{ readonly at: number }>`
            select ceil(extract(epoch from ${sql(table === "ended_session" ? "ended_at" : "deleted_at")}) * 1000)::float8 as at
            from ${sql(table)}
            where token_hash = encode(sha256(convert_to(${token}, 'UTF8')), 'hex')
          `,
          ([row]) => DateTime.makeUnsafe(row?.at ?? Number.NaN),
        ),
      );

    /** Whether the hash of `token`'s session is still in `ended_session`. */
    const stillEnded = (token: string) =>
      Effect.flatMap(SqlClient.SqlClient, (sql) =>
        Effect.map(
          sql`
            select 1 from ended_session
            where token_hash = encode(sha256(convert_to(${token}, 'UTF8')), 'hex')
          `,
          (rows) => rows.length === 1,
        ),
      );

    it.effect("a session the console ended keeps its hash 89 days, and loses it at 90", () =>
      Effect.gen(function* () {
        yield* SchoolTesting.account("hash-ended");
        const phone = yield* signedIn("hash-ended", 0);
        yield* Containment.endSessions("hash-ended");
        const at = yield* stamped("ended_session", phone);

        yield* Deletion.forgetSessions(DateTime.add(at, { days: 89 }));
        const at89 = yield* stillEnded(phone);
        yield* Deletion.forgetSessions(DateTime.add(at, { days: 90 }));

        expect({ at89, at90: yield* stillEnded(phone) }).toEqual({ at89: true, at90: false });
      }),
    );

    // 13 months after 31 March end on 30 April, which has no 31st.
    it.effect("a removed device learns why for 13 months, and after them no more", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* SchoolTesting.account("hash-removed");
        yield* signedIn("hash-removed", 0);
        const phone = yield* signedIn("hash-removed", 1);
        yield* Containment.removeDevices("hash-removed", [phone]);
        yield* sql`update deleted_session set deleted_at = '2027-03-31T10:00:00Z'`;

        yield* Deletion.forgetSessions(DateTime.makeUnsafe("2028-04-30T09:59:59.999Z"));
        const before = yield* Deletion.endedBy(phone);
        yield* Deletion.forgetSessions(DateTime.makeUnsafe("2028-04-30T10:00:00Z"));

        expect({ before, after: yield* Deletion.endedBy(phone) }).toEqual({
          before: Option.some("deviceRemoved"),
          after: Option.none(),
        });
      }),
    );

    it.effect(
      "a hash the deletion moves from ended_session starts its 13 months at the deletion",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* SchoolTesting.account("hash-moved");
          const phone = yield* signedIn("hash-moved", 0);
          yield* Containment.endSessions("hash-moved");
          yield* sql`update ended_session set ended_at = ended_at - interval '80 days'`;
          const ended = yield* stamped("ended_session", phone);
          yield* Deletion.run("hash-moved", { listed: true, schoolEnded: true });
          const until = DateTime.add(yield* stamped("deleted_session", phone), { months: 13 });

          // 13 months from the session's end would be over 10 days before this.
          yield* Deletion.forgetSessions(DateTime.add(ended, { months: 13, days: 70 }));

          const before = yield* Deletion.whyEnded(phone);
          yield* Deletion.forgetSessions(until);

          expect({ before, after: yield* Deletion.whyEnded(phone) }).toEqual({
            before: Option.some({ ending: "accountDeleted", schoolEnded: true }),
            after: Option.none(),
          });
        }),
    );
  });
});
