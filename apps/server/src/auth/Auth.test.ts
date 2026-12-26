import { HttpServerTesting } from "../infra/http/HttpServerTesting.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, layer } from "@effect/vitest";
import { Access } from "@stu/api/Access";
import { Accounts } from "@stu/api/Accounts";
import { School, Studienbuch } from "@stu/core";
import { CryptoSuite, Wrapper } from "@stu/e2ee";
import { Ports, SyncServer } from "@stu/sync/server";
import { Postgres18 } from "@stu/sync/testing";
import { desc, eq } from "drizzle-orm";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as NodeURL from "node:url";
import { AccountLock } from "../account/AccountLock.ts";
import { Containment } from "../account/Containment.ts";
import { Deletion } from "../account/Deletion.ts";
import { InactiveAccounts } from "../account/InactiveAccounts.ts";
import { Deployment } from "../infra/config/Deployment.ts";
import { Database } from "../infra/database/Database.ts";
import { DatabaseTesting } from "../infra/database/DatabaseTesting.ts";
import { Migrations } from "../infra/database/Migrations.ts";
import { Mail } from "../infra/mail/Mail.ts";
import { MailTables } from "../infra/mail/MailTables.ts";
import { Limits } from "../limits/Limits.ts";
import { AccessCodes } from "../school/AccessCodes.ts";
import { Auth } from "./Auth.ts";
import { AuthTesting } from "./AuthTesting.ts";
import { CardLogins } from "./CardLogins.ts";
import { Sessions } from "./Sessions.ts";
import { AuthTables } from "./AuthTables.ts";
import { Expiry } from "./Expiry.ts";
import { FreshSignIn } from "./FreshSignIn.ts";
import { Lockouts } from "./Lockouts.ts";
import { KeyStore } from "../keys/KeyStore.ts";
import { KeyStoreTesting } from "../keys/KeyStoreTesting.ts";

const publicUrl = "http://localhost:3000";

/** Every mail the server hands to `Mail`, also the ones it sends in the background. */
class Outbox extends Context.Service<Outbox, Queue.Queue<Mail.Message>>()(
  "@stu/server/auth/Auth.test/Outbox",
) {}

/** Mail to these domains fails to go out, though the server keeps it for `codeFor` as any other. */
const undeliverable: ReadonlyArray<readonly [domain: string, Mail.SendFailed]> = [
  [
    "@keine-post.example",
    Mail.SendFailed.make({
      code: "EENVELOPE",
      responseCode: 550,
      status: "5.1.1",
      command: "RCPT TO",
    }),
  ],
  ["@relay-aus.example", Mail.SendFailed.make({ code: "ECONNECTION" })],
];

/** Mail that keeps each message in `Outbox`, then runs `afterSend` before the server goes on. */
const watchedMail = (afterSend: Effect.Effect<void, never, SqlClient.SqlClient>) =>
  Layer.effect(Mail.Service)(
    Effect.gen(function* () {
      const mail = yield* Mail.Service;
      const outbox = yield* Outbox;
      const sql = yield* SqlClient.SqlClient;

      return Mail.Service.of({
        send: (message) =>
          mail.send(message).pipe(
            Effect.tap(() => Queue.offer(outbox, message)),
            Effect.tap(() => Effect.provideService(afterSend, SqlClient.SqlClient, sql)),
            Effect.andThen(
              Option.match(
                Option.fromUndefinedOr(
                  undeliverable.find(([domain]) => message.to.endsWith(domain)),
                ),
                { onNone: () => Effect.void, onSome: ([, failed]) => Effect.fail(failed) },
              ),
            ),
          ),
      });
    }),
  ).pipe(
    Layer.provide(Mail.layer),
    Layer.provideMerge(Layer.effect(Outbox)(Queue.unbounded<Mail.Message>())),
  );

/** From now on every read of access codes fails, as it would against a database that went away. */
const accessCodesGone = Effect.orDie(
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`alter table if exists access_code rename to access_code_gone`,
  ),
);

/**
 * Runs `effect` while the database refuses every admission to a school, after the account exists:
 * `Access.admit` has made the notebook and fails to record the access.
 */
const admissionsFail = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    Effect.acquireUseRelease(
      Effect.orDie(
        Effect.andThen(
          sql.unsafe(`
            create function admission_fails() returns trigger language plpgsql
            as $$ begin raise exception 'the database went away'; end $$
          `),
          sql`
            create trigger admission_fails before insert on school_access
            for each row execute function admission_fails()
          `,
        ),
      ),
      () => effect,
      () => Effect.orDie(sql`drop function admission_fails() cascade`),
    ),
  );

/** The address whose new account `slowAccounts` makes slowly. */
const slowAddress = "lena.langsam@example.org";

/** Runs `effect` while Better Auth takes a second to insert an account for `slowAddress`. */
const slowAccounts = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    Effect.acquireUseRelease(
      Effect.orDie(
        Effect.andThen(
          sql.unsafe(`
            create function account_slow() returns trigger language plpgsql
            as $$ begin
              if new.email = '${slowAddress}' then perform pg_sleep(1); end if;
              return new;
            end $$
          `),
          sql`
            create trigger account_slow before insert on auth_user
            for each row execute function account_slow()
          `,
        ),
      ),
      () => effect,
      () => Effect.orDie(sql`drop function account_slow() cascade`),
    ),
  );

const school = School.Id.make("auth-school");

const schoolCode = "A7H5-0000-0000-0001";

/** Another school, whose code an attacker might sign the victim's address up with. */
const otherSchool = School.Id.make("other-school");

const otherCode = "A7H5-0000-0000-0002";
const migrations = NodeURL.fileURLToPath(new URL("../../migrations/", import.meta.url));

/**
 * The auth route on a fresh database with every migration, in one environment. Beta sends mail
 * over SMTP, which its tests never reach. Passwords take the cheap test hasher unless `hashing`
 * names none, which leaves Better Auth's scrypt.
 */
const server = (
  environment: string,
  overrides: Record<string, string> = {},
  afterSend: Effect.Effect<void, never, SqlClient.SqlClient> = Effect.void,
  hashing: { readonly password?: Auth.Hasher } = { password: AuthTesting.password },
) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const [row] = yield* sql<{ readonly name: string }>`select current_database() as name`;

      yield* Migrations.apply(yield* Migrations.read(migrations));
      // A school whose code every test's sign-up redeems.
      yield* sql`insert into space (id, kind) values (${school}, 'school'), (${otherSchool}, 'school')`;

      yield* AccessCodes.ensure({ school, kind: "student", maxUses: 1000 }, schoolCode);

      yield* AccessCodes.ensure({ school: otherSchool, kind: "student", maxUses: 1000 }, otherCode);

      const socket = encodeURIComponent(Postgres18.socket ?? "");

      const env = {
        STUDIENBUCH_ENVIRONMENT: environment,
        DATABASE_URL: `postgresql://postgres@localhost/${row?.name}?host=${socket}`,
        PUBLIC_URL: publicUrl,
        AUTH_SECRET: "a test secret that is long enough for Better Auth",
        PASSKEY_RP_ID: "localhost",
        MAIL_URL: environment === "development" ? "capture:" : "smtp://localhost:1",
        MAIL_FROM: "Studienbuch <studienbuch@localhost>",
        ...overrides,
      };

      return HttpRouter.serve(Auth.route, { disableLogger: true, disableListenLog: true }).pipe(
        Layer.provideMerge(HttpServerTesting.layer),
        Layer.provideMerge(Auth.layer({ ...hashing, keys: KeyStore.authSteps })),
        Layer.provideMerge(watchedMail(afterSend)),
        Layer.provideMerge(Database.layer),
        Layer.provideMerge(Deployment.layer),
        Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))),
      );
    }),
  ).pipe(Layer.provide(Postgres18.database(Postgres18.socket ?? "")));

interface CallOptions {
  readonly body?: object;
  /** Sends `body` as a form, which Better Auth reads too, instead of JSON. */
  readonly form?: boolean;
  /** The access code reservation a sign-up carries. */
  readonly reservation?: string;
  readonly token?: string;
  readonly challenge?: string;
  /** A browser's own origin by default. Native apps send none (`null`). */
  readonly origin?: string | null;
  /** The client's address. A new one for each call by default. */
  readonly from?: string;
}

/**
 * One call to Better Auth, as a device makes it: JSON, a bearer token and no cookie jar. Rate
 * limits count per client address, Better Auth's across every instance in the process, so each
 * call comes from an address of its own unless it names one.
 */
const call = Effect.fnUntraced(function* (
  method: "GET" | "POST",
  path: string,
  options: CallOptions = {},
) {
  const client = yield* HttpClient.HttpClient;
  const address = options.from ?? `10.${crypto.getRandomValues(new Uint8Array(3)).join(".")}`;

  let request = HttpClientRequest.make(method)(`${Accounts.path}${path}`, {
    headers: { "x-forwarded-for": address },
  });

  if (options.token !== undefined) {
    request = HttpClientRequest.bearerToken(request, options.token);
  }

  if (options.reservation !== undefined) {
    request = HttpClientRequest.setHeader(request, Access.reservationHeader, options.reservation);
  }

  if (options.challenge !== undefined) {
    request = HttpClientRequest.setHeader(request, Accounts.challengeHeader, options.challenge);
  }

  // Node's fetch sends Fetch Metadata like a browser, so it needs the Origin a browser sends too.
  if (options.origin !== null) {
    request = HttpClientRequest.setHeader(request, "origin", options.origin ?? publicUrl);
  }

  if (options.body !== undefined) {
    request =
      options.form === true
        ? HttpClientRequest.bodyUrlParams(request, { ...options.body })
        : HttpClientRequest.bodyJsonUnsafe(request, options.body);
  }

  const response = yield* client.execute(request);
  const text = yield* response.text;

  return {
    status: response.status,
    /** The body as sent, byte for byte. */
    text,
    json: Option.getOrNull(decodeJson(text)),
    cookies: response.headers["set-cookie"] ?? null,
    challenge: Option.getOrUndefined(Headers.get(response.headers, Accounts.challengeHeader)),
    token: Option.getOrUndefined(Headers.get(response.headers, "set-auth-token")),
  };
});

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const decodeToken = Schema.decodeUnknownEffect(Schema.Struct({ token: Schema.String }));
const decodeCode = Schema.decodeUnknownEffect(Schema.Struct({ code: Schema.String }));
const decodeCodeOption = Schema.decodeUnknownOption(Schema.Struct({ code: Schema.String }));
const decodeChallenge = Schema.decodeUnknownEffect(Schema.Struct({ challenge: Schema.String }));

const decodeRegistrationOptions = Schema.decodeUnknownEffect(
  Schema.Struct({
    challenge: Schema.String,
    authenticatorSelection: Schema.Struct({
      authenticatorAttachment: Schema.optional(Schema.String),
      residentKey: Schema.String,
      userVerification: Schema.String,
    }),
  }),
);

const decodeAuthenticationOptions = Schema.decodeUnknownEffect(
  Schema.Struct({ challenge: Schema.String, userVerification: Schema.String }),
);

const bearer = (token: string) => Headers.fromInput({ authorization: `Bearer ${token}` });

const password = "lange-genug-123";

const mailCount = (email: string) =>
  Effect.flatMap(Database.Drizzle, (db) =>
    db.$count(MailTables.capturedMail, eq(MailTables.capturedMail.to, email)),
  );

const userOf = (email: string) =>
  Effect.map(
    Effect.flatMap(Database.Drizzle, (db) =>
      db.select().from(AuthTables.user).where(eq(AuthTables.user.email, email)),
    ),
    ([user]) => user,
  );

/** The six digits of the newest captured mail, which went to `email`. */
const codeFor = Effect.fnUntraced(function* (email: string) {
  const db = yield* Database.Drizzle;

  const [mail] = yield* db
    .select()
    .from(MailTables.capturedMail)
    .where(eq(MailTables.capturedMail.to, email))
    .orderBy(desc(MailTables.capturedMail.sentAt));

  return /\b(?<code>\d{6})\b/u.exec(mail?.text ?? "")?.groups?.code ?? "no code";
});

/** The next mail to `email` that `matches`, which the server may send in the background. */
const mailTo = (email: string, matches: (message: Mail.Message) => boolean) =>
  Effect.flatMap(Outbox, (outbox) =>
    Queue.take(outbox).pipe(
      Effect.repeat({ until: (message) => message.to === email && matches(message) }),
    ),
  );

/** The next reset mail to `email`, which the server sends in the background. */
const resetMailTo = (email: string) =>
  mailTo(email, (message) => message.subject.endsWith("Code für ein neues Passwort"));

/** The next notice to `email` that its account's password changed. */
const changedMailTo = (email: string) =>
  mailTo(email, (message) => message.subject === "Dein Passwort wurde geändert");

/** The six digits in a mail. */
const codeOf = <E, R>(mail: Effect.Effect<Mail.Message, E, R>) =>
  Effect.map(
    mail,
    (message) => /\b(?<code>\d{6})\b/u.exec(message.text)?.groups?.code ?? "no code",
  );

/** The six digits of the next reset mail to `email`. */
const resetCodeFor = (email: string) => codeOf(resetMailTo(email));

/** Whatever the code, a different one of six digits. */
const wrongCode = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, "0");

/** Each answer's status and raw body, which must not tell a known address from another. */
const outcomes = (answers: ReadonlyArray<{ readonly status: number; readonly text: string }>) =>
  Effect.succeed(answers.map((answer) => `${answer.status} ${answer.text}`));

const decodeSignedUp = Schema.decodeUnknownOption(
  Schema.Struct({
    token: Schema.Null,
    user: Schema.Struct({
      email: Schema.String,
      name: Schema.String,
      image: Schema.Null,
      emailVerified: Schema.Boolean,
    }),
  }),
);

/**
 * A sign-up's answer without the account's id and times, in which Better Auth's stand-in for a
 * known address differs from a new account.
 */
const sameForEveryAddress = (answer: { readonly status: number; readonly json: unknown }) => ({
  status: answer.status,
  body: decodeSignedUp(answer.json),
});

/** What `sameForEveryAddress` keeps of the answer to a sign-up of `email`. */
const signedUp = (email: string) => ({
  status: 200,
  body: Option.some({
    token: null,
    user: { email, name: "", image: null, emailVerified: false },
  }),
});

/** Registers a passkey for the account of a fresh session, as "Passkey anlegen" does. */
const addPasskey = Effect.fnUntraced(function* (token: string) {
  const authenticator = yield* VirtualAuthenticator.make;
  const offered = yield* call("GET", "/passkey/generate-register-options", { token });

  const registered = yield* call("POST", "/passkey/verify-registration", {
    token,
    challenge: offered.challenge,
    body: {
      response: authenticator.create(yield* decodeChallenge(offered.json), { verified: true }),
    },
  });

  assert.strictEqual(registered.status, 200);

  return authenticator;
});

/** A reservation of the test school's code, as `Access.redeem` gives one. */
const reservation = Effect.map(AccessCodes.reserve(schoolCode), ({ token }) => token);

/**
 * Redeems the school's code, signs up, enters the mailed code, and returns the signed token the
 * device keeps.
 */
const signUp = Effect.fnUntraced(function* (email: string) {
  const held = yield* reservation;

  const created = yield* call("POST", "/sign-up/email", {
    body: { email, password, name: "Lena Beispiel" },
    reservation: held,
  });

  assert.strictEqual(created.status, 200);

  // The confirmation carries the password, which counts from here on, and the device's reservation.
  const verified = yield* call("POST", "/email-otp/verify-email", {
    body: { email, otp: yield* codeFor(email), password },
    reservation: held,
  });

  assert.strictEqual(verified.status, 200);
  assert.strictEqual(verified.cookies, null);

  const resolver = yield* Ports.SessionResolver;
  const raw = (yield* decodeToken(verified.json)).token;

  // The raw token in the body, as in a dump of the session table, opens nothing.
  assert.isTrue(Option.isNone(yield* resolver.resolve(bearer(raw))));

  return verified.token ?? "no signed token";
});

/**
 * Signs `email` up and leaves it unconfirmed, aged like a sign-up nobody finished: its password set
 * hours ago and its reservation lapsed. Only the code it was just mailed still works.
 */
const staleSignUp = Effect.fnUntraced(function* (email: string) {
  const sql = yield* SqlClient.SqlClient;
  const held = yield* reservation;

  const created = yield* call("POST", "/sign-up/email", {
    body: { email, password, name: "" },
    reservation: held,
  });

  assert.strictEqual(created.status, 200);
  const account = (yield* userOf(email))?.id ?? "no account";

  yield* sql`
    update auth_account set "updatedAt" = now() - interval '3 hours' where "userId" = ${account}
  `;
  yield* sql`
    update access_reservation set expires_at = now() - interval '1 minute'
    where id in (select reservation_id from access_sign_up where account_id = ${account})
  `;

  return { account, held, code: yield* codeFor(email) };
});

/** The database's clock, which stamped the sign-ups. */
const databaseNow = Effect.flatMap(SqlClient.SqlClient, (sql) =>
  Effect.flatMap(sql<{ readonly now: Date }>`select now() as now`, ([row]) =>
    row === undefined
      ? Effect.die("now() answered no row")
      : Effect.succeed(DateTime.fromDateUnsafe(row.now)),
  ),
);

/** Returns once `count` connections to this database wait for a lock, of any kind. */
const lockWaiters = (count: number) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    sql<{ readonly waiting: number }>`
      select count(*)::int as waiting from pg_stat_activity
      where datname = current_database() and wait_event_type = 'Lock'
    `.pipe(Effect.repeat({ until: ([row]) => (row?.waiting ?? 0) >= count })),
  );

/** A card's login as the device sends it: 32 bytes, base64url. */
const loginOf = (fill: number) => Base64Url.encode(new Uint8Array(32).fill(fill));

/** The account a signed token signs in to. */
const accountOf = (token: string | undefined) =>
  Effect.map(
    Effect.flatMap(Ports.SessionResolver, (resolver) => resolver.resolve(bearer(token ?? ""))),
    Option.map(({ accountId }) => accountId),
  );

/**
 * Each sign-in's way, status, refusal code and whether its token signs in, in the order `found`
 * names them.
 */
const signIns = (
  found: Record<
    string,
    { readonly status: number; readonly json: unknown; readonly token?: string | undefined }
  >,
) =>
  Effect.forEach(
    Object.entries(found),
    ([way, answer]) =>
      Effect.map(accountOf(answer.token), (signedIn) => [
        way,
        answer.status,
        Option.getOrNull(Option.map(decodeCodeOption(answer.json), ({ code }) => code)),
        Option.isSome(signedIn),
      ]),
    { concurrency: 1 },
  );

/** A sign-in with the passkey `authenticator` holds, as "Mit Passkey anmelden" makes it. */
const passkeySignIn = Effect.fnUntraced(function* (
  authenticator: Effect.Success<typeof VirtualAuthenticator.make>,
) {
  const asked = yield* call("GET", "/passkey/generate-authenticate-options");

  return yield* call("POST", "/passkey/verify-authentication", {
    challenge: asked.challenge,
    body: {
      response: yield* authenticator.get(yield* decodeChallenge(asked.json), { verified: true }),
    },
  });
});

/** What the server keeps of an account without an address. */
const kept = (account: Option.Option<string>) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    Effect.map(
      sql<{ readonly email: string; readonly name: string; readonly schools: number }>`
        select u.email, u.name,
          (select count(*)::int from school_access a where a.account_id = u.id) as schools
        from auth_user u where u.id = ${Option.getOrElse(account, () => "")}
      `,
      ([user]) => ({
        placeholder: user?.email.endsWith("@konto.placeholder.invalid"),
        name: user?.name,
        schools: user?.schools,
      }),
    ),
  );

/** A code of the test school's with its own count of uses, and that count. */
const freshCode = Effect.map(
  AccessCodes.mint({ school, kind: "student", maxUses: 5 }),
  ({ id, code }) => ({
    reserve: Effect.map(AccessCodes.reserve(code), ({ token }) => token),
    uses: Effect.flatMap(SqlClient.SqlClient, (sql) =>
      Effect.map(
        sql<{ readonly uses: number }>`select uses from access_code where id = ${id}`,
        ([row]) => row?.uses,
      ),
    ),
  }),
);

/** Whether the reservation has all its sign-ups left, which a refused sign-up gives back. */
const untouched = (token: string) =>
  Effect.map(
    Effect.forEach([1, 2, 3], () => AccessCodes.claimSignUp(token), { concurrency: 1 }),
    (claims) => claims.every(Boolean),
  );

/** Signs up without an address with a passkey first, and returns the signed token. */
const passkeySignUp = Effect.fnUntraced(function* (reservation: string) {
  const authenticator = yield* VirtualAuthenticator.make;
  const offered = yield* call("GET", "/passkey/generate-register-options", { reservation });

  const registered = yield* call("POST", "/passkey/verify-registration", {
    reservation,
    challenge: offered.challenge,
    body: {
      response: authenticator.create(yield* decodeChallenge(offered.json), { verified: true }),
    },
  });

  return { registered, authenticator };
});

const decodeUserName = Schema.decodeUnknownEffect(
  Schema.Struct({ user: Schema.Struct({ name: Schema.String, displayName: Schema.String }) }),
);

/** Gives the account of `email` a key record, as its first device publishes one, and its id. */
const holdsKey = Effect.fnUntraced(function* (email: string) {
  const sql = yield* SqlClient.SqlClient;
  const account = (yield* userOf(email))?.id ?? "";

  yield* sql`insert into account_key (account_id, generation, record) values (${account}, 0, '{}')`;

  return account;
});

/** The SHA-256 of each of the account's session tokens, as a renewal keeps those that ended. */
const sessionHashes = Effect.fnUntraced(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql<{ readonly hash: string }>`
    select encode(sha256(convert_to(token, 'UTF8')), 'hex') as hash from auth_session
    where "userId" = ${account} order by hash
  `;

  return rows.map(({ hash }) => hash);
});

/** The ended sessions the account's renewal due ends again after a restore of the server. */
const endedByRenewal = Effect.fnUntraced(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql<{ readonly hash: string }>`
    select unnest(ended_sessions) as hash from key_renewal where account_id = ${account}
    order by hash
  `;

  return rows.map(({ hash }) => hash);
});

/** Signs up without an address with the card `fill` makes, as a device without passkeys does. */
const cardSignUp = Effect.fnUntraced(function* (fill: number) {
  const code = yield* freshCode;

  const created = yield* call("POST", Accounts.cardSignUpPath, {
    body: { login: loginOf(fill) },
    reservation: yield* code.reserve,
  });

  assert.strictEqual(created.status, 200);
  const token = created.token ?? "";

  return { token, account: Option.getOrElse(yield* accountOf(token), () => "") };
});

const requestAddress = (token: string, newEmail: string) =>
  call("POST", Accounts.requestAddressPath, { token, body: { newEmail } });

/** Confirms `newEmail` with the code it was mailed, and `sent` beside it. */
const confirmAddress = Effect.fnUntraced(function* (
  token: string,
  newEmail: string,
  sent: { readonly password?: string } = {},
) {
  return yield* call("POST", Accounts.confirmAddressPath, {
    token,
    body: { newEmail, otp: yield* codeFor(newEmail), ...sent },
  });
});

/** Adds `newEmail` with `password` to an account that has neither. */
const addAddress = Effect.fnUntraced(function* (token: string, newEmail: string) {
  const answers = [
    yield* requestAddress(token, newEmail),
    yield* confirmAddress(token, newEmail, { password }),
  ];

  assert.deepStrictEqual(
    answers.map(({ status }) => status),
    [200, 200],
  );
});

const removeAddress = (token: string, email: string) =>
  call("POST", Accounts.removeAddressPath, { token, body: { email } });

/** An answer's status, and the refusal's code. */
const refusal = (answer: { readonly status: number; readonly json: unknown }) =>
  [answer.status, ...Option.toArray(decodeCodeOption(answer.json)).map(({ code }) => code)].join(
    " ",
  );

/** What the server keeps of an account that an address may touch, or must not. */
const standing = (account: string) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    Effect.map(
      sql<{
        readonly email: string;
        readonly verified: boolean;
        readonly logins: Array<string>;
        readonly sessions: number;
        readonly passkeys: number;
        readonly keys: number;
        readonly renewalDue: boolean;
      }>`
        select u.email, u."emailVerified" as verified,
          array(
            select a."providerId" from auth_account a where a."userId" = u.id order by 1
          ) as logins,
          (select count(*)::int from auth_session s where s."userId" = u.id) as sessions,
          (select count(*)::int from auth_passkey p where p."userId" = u.id) as passkeys,
          (select count(*)::int from account_key k where k.account_id = u.id) as keys,
          exists (select 1 from key_renewal r where r.account_id = u.id) as "renewalDue"
        from auth_user u where u.id = ${account}
      `,
      ([row]) =>
        row === undefined
          ? Effect.die(`The account ${account} is gone`)
          : Effect.succeed({
              ...row,
              email: Accounts.isPlaceholder(row.email) ? "none" : row.email,
            }),
    ).pipe(Effect.flatten),
  );

/** Makes the session of `token` one that signed in `minutes` ago. */
const signedInAgo = (token: string, minutes: number) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`
      update auth_session set "createdAt" = now() - make_interval(mins => ${minutes})
      where token = ${token.split(".")[0] ?? ""}
    `,
  );

/** The subjects of every mail to `email`, the oldest first. */
const subjectsTo = (email: string) =>
  Effect.map(
    Effect.flatMap(
      SqlClient.SqlClient,
      (sql) => sql<{ readonly subject: string }>`
        select subject from captured_mail where "to" = ${email} order by sent_at
      `,
    ),
    (rows) => rows.map(({ subject }) => subject.replace(/^\d{6}/u, "<code>")),
  );

/** Revocations from now on, `count` of them. */
const revocations = (count: number) =>
  Effect.flatMap(Ports.SessionResolver, (resolver) =>
    Effect.forkChild(Stream.runCollect(Stream.take(resolver.revoked, count)), {
      startImmediately: true,
    }),
  );

describe.skipIf((Postgres18.socket ?? null) === null)("Auth", () => {
  layer(NodeServices.layer)((it) => {
    // One server for the file: each test signs up its own address.
    it.layer(server("development"))((it) => {
      it.effect(
        "a sign-up with a school's code is admitted there when its mailed code signs in",
        () =>
          Effect.gen(function* () {
            const resolver = yield* Ports.SessionResolver;

            const short = yield* call("POST", "/sign-up/email", {
              body: { email: "lena.signup@example.org", password: "123456789", name: "" },
              reservation: yield* reservation,
            });

            assert.strictEqual(short.status, 400);
            assert.deepStrictEqual(yield* decodeCode(short.json), { code: "PASSWORD_TOO_SHORT" });

            const token = yield* signUp("lena.signup@example.org");

            assert.isTrue(Option.isSome(yield* resolver.resolve(bearer(token))));
            assert.isTrue(Option.isNone(yield* resolver.resolve(Headers.empty)));

            // The name lives in the encrypted notebook, whatever sign-up sent.
            const user = yield* userOf("lena.signup@example.org");

            assert.deepStrictEqual([user?.name, user?.image], ["", null]);

            // Confirming the address admitted the account before its session existed.
            const sql = yield* SqlClient.SqlClient;

            const admitted = yield* sql<{ readonly school: string }>`
            select school_id as school from school_access where account_id = ${user?.id ?? ""}
          `;

            assert.deepStrictEqual(admitted, [{ school }]);

            // The console lists the code's mail for whoever tests the sign-up, as it would go out.
            const [mail] = yield* Mail.captured;

            assert.deepStrictEqual(
              [mail?.to, mail?.text.endsWith(`\n\n${Mail.footer}`)],
              ["lena.signup@example.org", true],
            );
          }),
      );

      it.effect(
        "a password or passkey link from before the address was confirmed never signs anyone in",
        () =>
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const email = "opfer@example.org";
            const theirs = "vom-mitschueler-gewaehlt";
            const mine = "mein-eigenes-passwort";

            // A classmate with the class code signs up the victim's address first.
            yield* call("POST", "/sign-up/email", {
              body: { email, password: theirs, name: "" },
              reservation: yield* reservation,
            });

            // Whatever the account held keeps no passkey link once its passkeys go.
            const account = yield* holdsKey(email);
            yield* sql`
            insert into key_wrapper (account_id, id, kind, credential_id, statement)
            values (${account}, 'link', ${Wrapper.kindByte.prf}, 'cred', '{}'),
              (${account}, 'device', ${Wrapper.kindByte.device}, '', '{}')
          `;

            // Later the victim signs up, asks for the code again and enters it.
            const signedUp = yield* call("POST", "/sign-up/email", {
              body: { email, password: mine, name: "" },
              reservation: yield* reservation,
            });

            // A later mail, so `codeFor` reads its code.
            yield* TestClock.adjust("1 minute");
            yield* call("POST", "/send-verification-email", { body: { email } });

            const confirmed = yield* call("POST", "/email-otp/verify-email", {
              body: { email, otp: yield* codeFor(email), password: mine },
            });

            const asClassmate = yield* call("POST", "/sign-in/email", {
              body: { email, password: theirs },
            });

            const asVictim = yield* call("POST", "/sign-in/email", {
              body: { email, password: mine },
            });

            const wrappers = yield* sql<{ readonly id: string }>`
            select id from key_wrapper where account_id = ${account}
          `;

            assert.deepStrictEqual(
              {
                signedUp: signedUp.status,
                confirmed: confirmed.status,
                asClassmate: asClassmate.status,
                asVictim: asVictim.status,
                wrappers: wrappers.map(({ id }) => id),
                due: yield* KeyStore.renewalDue(account),
              },
              {
                signedUp: 200,
                confirmed: 200,
                asClassmate: 401,
                asVictim: 200,
                wrappers: ["device"],
                due: true,
              },
            );
          }),
      );

      it.effect("the device that confirms decides the school, not whoever signed up last", () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const email = "opfer.schule@example.org";
          const mine = yield* reservation;
          const theirs = yield* Effect.map(AccessCodes.reserve(otherCode), ({ token }) => token);

          yield* call("POST", "/sign-up/email", {
            body: { email, password, name: "" },
            reservation: mine,
          });

          // An attacker signs the same address up later, with another school's code.
          yield* call("POST", "/sign-up/email", {
            body: { email, password: "vom-angreifer-gewaehlt", name: "" },
            reservation: theirs,
          });

          yield* TestClock.adjust("1 minute");
          yield* call("POST", "/send-verification-email", { body: { email } });

          const confirmed = yield* call("POST", "/email-otp/verify-email", {
            body: { email, otp: yield* codeFor(email), password },
            reservation: mine,
          });

          const user = yield* userOf(email);

          const admitted = yield* sql<{ readonly school: string }>`
            select school_id as school from school_access where account_id = ${user?.id ?? ""}
          `;

          assert.deepStrictEqual([confirmed.status, admitted], [200, [{ school }]]);
        }),
      );

      it.effect("a confirmation carries the password, and without one confirms nothing", () =>
        Effect.gen(function* () {
          const email = "lena.nopassword@example.org";

          yield* call("POST", "/sign-up/email", {
            body: { email, password, name: "" },
            reservation: yield* reservation,
          });

          const otp = yield* codeFor(email);
          const bare = yield* call("POST", "/email-otp/verify-email", { body: { email, otp } });
          const unconfirmed = (yield* userOf(email))?.emailVerified;

          // The sign-up's password counts for nothing until a confirmation carries it: it is wrong,
          // not merely unconfirmed.
          const early = yield* call("POST", "/sign-in/email", { body: { email, password } });

          assert.deepStrictEqual(
            [bare.status, yield* decodeCode(bare.json), unconfirmed, early.status],
            [400, { code: "PASSWORD_REQUIRED" }, false, 401],
          );
        }),
      );

      // D88: after a reload the device asks for the password again, and a typo there must not
      // become the account's password.
      it.effect("confirms only with the sign-up's password, and a typo leaves the code", () =>
        Effect.gen(function* () {
          const email = "lena.typo@example.org";
          const held = yield* reservation;

          yield* call("POST", "/sign-up/email", {
            body: { email, password, name: "" },
            reservation: held,
          });

          const otp = yield* codeFor(email);

          const typo = yield* call("POST", "/email-otp/verify-email", {
            body: { email, otp, password: `${password}x` },
            reservation: held,
          });

          const unconfirmed = (yield* userOf(email))?.emailVerified;

          const confirmed = yield* call("POST", "/email-otp/verify-email", {
            body: { email, otp, password },
            reservation: held,
          });

          const [withTypo, withPassword] = [
            yield* call("POST", "/sign-in/email", { body: { email, password: `${password}x` } }),
            yield* call("POST", "/sign-in/email", { body: { email, password } }),
          ];

          assert.deepStrictEqual(
            {
              typo: `${typo.status} ${typo.json === null ? "" : (yield* decodeCode(typo.json)).code}`,
              unconfirmed,
              confirmed: confirmed.status,
              withTypo: withTypo.status,
              withPassword: withPassword.status,
            },
            {
              typo: "401 INVALID_EMAIL_OR_PASSWORD",
              unconfirmed: false,
              confirmed: 200,
              withTypo: 401,
              withPassword: 200,
            },
          );
        }),
      );

      it.effect("mails a fresh code when an unconfirmed address signs up again", () =>
        Effect.gen(function* () {
          const email = "lena.again@example.org";
          const held = yield* reservation;

          yield* call("POST", "/sign-up/email", {
            body: { email, password, name: "" },
            reservation: held,
          });

          const first = yield* codeOf(mailTo(email, () => true));

          // Past the minute the first code holds the address for.
          yield* TestClock.adjust("1 minute");
          yield* call("POST", "/sign-up/email", {
            body: { email, password: "ein-anderes-passwort", name: "" },
            reservation: held,
          });

          const second = yield* codeOf(mailTo(email, () => true));

          const stale = yield* call("POST", "/email-otp/verify-email", {
            body: { email, otp: first, password: "ein-anderes-passwort" },
            reservation: held,
          });

          // The device signed up again with the same reservation, and holds the newer password.
          const older = yield* call("POST", "/email-otp/verify-email", {
            body: { email, otp: second, password },
            reservation: held,
          });

          const confirmed = yield* call("POST", "/email-otp/verify-email", {
            body: { email, otp: second, password: "ein-anderes-passwort" },
            reservation: held,
          });

          assert.deepStrictEqual(
            {
              mails: yield* mailCount(email),
              stale: stale.status,
              older: older.status,
              confirmed: confirmed.status,
            },
            { mails: 2, stale: 400, older: 401, confirmed: 200 },
          );
        }),
      );

      // Anyone with a school's code may sign up any address, so other sign-ups of it must not
      // decide which password the student's own device confirms with.
      it.effect(
        "leaves the student's password confirming after strangers sign the address up",
        () =>
          Effect.gen(function* () {
            const email = "lena.pushed@example.org";
            const held = yield* reservation;
            const theirs = [yield* reservation, yield* reservation];

            yield* call("POST", "/sign-up/email", {
              body: { email, password, name: "" },
              reservation: held,
            });

            // Five, which a reservation's three sign-ups allow with two reservations.
            yield* Effect.forEach(
              [0, 0, 0, 1, 1],
              (each, index) =>
                call("POST", "/sign-up/email", {
                  body: { email, password: `fremdes-passwort-${index}`, name: "" },
                  reservation: theirs[each],
                }),
              { concurrency: 1 },
            );

            yield* TestClock.adjust("1 minute");
            yield* call("POST", "/send-verification-email", { body: { email } });

            const confirmed = yield* call("POST", "/email-otp/verify-email", {
              body: { email, otp: yield* codeFor(email), password },
              reservation: held,
            });

            const signedIn = yield* call("POST", "/sign-in/email", { body: { email, password } });

            assert.deepStrictEqual([confirmed.status, signedIn.status], [200, 200]);
          }),
      );

      it.effect(
        "leaves the student's password confirming after a reset and a stranger's sign-up",
        () =>
          Effect.gen(function* () {
            const email = "lena.reset.stranger@example.org";
            const held = yield* reservation;

            yield* call("POST", "/sign-up/email", {
              body: { email, password, name: "" },
              reservation: held,
            });
            yield* mailTo(email, () => true);

            // Anyone may ask for a reset, which drops the sign-up's password; its mail goes after the
            // answer, so the clock waits for it.
            yield* call("POST", "/email-otp/request-password-reset", { body: { email } });
            yield* mailTo(email, () => true);

            yield* call("POST", "/sign-up/email", {
              body: { email, password: "fremdes-passwort", name: "" },
              reservation: yield* reservation,
            });

            yield* TestClock.adjust("1 minute");
            yield* call("POST", "/send-verification-email", { body: { email } });

            const confirmed = yield* call("POST", "/email-otp/verify-email", {
              body: { email, otp: yield* codeFor(email), password },
              reservation: held,
            });

            assert.strictEqual(confirmed.status, 200);
          }),
      );

      // A second press must not replace the code that is still on its way (D90).
      it.effect("mails one code a minute to an address, and the code already sent works", () =>
        Effect.gen(function* () {
          const email = "lena.cooldown@example.org";
          const resend = call("POST", "/send-verification-email", { body: { email } });
          const reset = call("POST", "/email-otp/request-password-reset", { body: { email } });

          yield* call("POST", "/sign-up/email", {
            body: { email, password, name: "" },
            reservation: yield* reservation,
          });
          yield* mailTo(email, () => true);

          // The sign-up's own code holds the address for a minute too.
          const early = yield* resend;

          yield* TestClock.adjust("1 minute");

          const resent = [yield* resend, yield* resend];
          const sent = yield* codeOf(mailTo(email, () => true));

          const confirmed = yield* call("POST", "/email-otp/verify-email", {
            body: { email, otp: sent, password },
          });

          // Passwort vergessen waits a minute too.
          const resets = [yield* reset, yield* reset];

          yield* resetMailTo(email);
          yield* TestClock.adjust("1 minute");
          resets.push(yield* reset);
          yield* resetMailTo(email);

          assert.deepStrictEqual(
            {
              early: early.status,
              resent: resent.map((answer) => answer.status),
              confirmed: confirmed.status,
              resets: resets.map((answer) => answer.status),
              mails: yield* mailCount(email),
            },
            { early: 200, resent: [200, 200], confirmed: 200, resets: [200, 200, 200], mails: 4 },
          );
        }),
      );

      it.effect("mails no code to a confirmed address, and its code can't be guessed in", () =>
        Effect.gen(function* () {
          yield* signUp("lena.resend@example.org");

          const resent = yield* call("POST", "/send-verification-email", {
            body: { email: "lena.resend@example.org" },
          });

          const otp = yield* call("POST", "/email-otp/send-verification-otp", {
            body: { email: "lena.resend@example.org", type: "email-verification" },
          });

          const guessed = yield* call("POST", "/email-otp/verify-email", {
            body: { email: "lena.resend@example.org", otp: "000000", password },
          });

          // Signing the address up again answers as for any address, and mails nothing either.
          const again = yield* call("POST", "/sign-up/email", {
            body: { email: "lena.resend@example.org", password, name: "" },
            reservation: yield* reservation,
          });

          assert.strictEqual(again.status, 200);
          assert.strictEqual(resent.status, 200);
          assert.strictEqual(otp.status, 404);
          assert.strictEqual(guessed.status, 400);
          assert.strictEqual(guessed.token, undefined);
          assert.strictEqual(yield* mailCount("lena.resend@example.org"), 1);
        }),
      );

      it.effect("closes the routes Studienbuch doesn't offer", () =>
        Effect.gen(function* () {
          const token = yield* signUp("lena.routes@example.org");

          const statuses = yield* Effect.forEach(
            [
              ["GET", "/list-sessions"],
              ["POST", "/update-user"],
              ["GET", "/verify-email?token=x"],
              ["POST", "/email-otp/check-verification-otp"],
              ["POST", "/sign-in/email-otp"],
              ["POST", "/forget-password/email-otp"],
              ["POST", "/verify-password"],
              ["POST", "/delete-user"],
              ["GET", "/error?error=state_mismatch"],
              ["GET", "/callback/google?state=x&code=y"],
              ["POST", "/callback/google"],
              ["GET", "/reset-password/x?callbackURL="],
              ["POST", "/sign-in/social"],
              ["POST", "/link-social"],
            ] as const,
            ([method, path]) =>
              Effect.map(
                call(method, path, { token, body: method === "POST" ? {} : undefined }),
                (answer) => answer.status,
              ),
            { concurrency: 1 },
          );

          assert.deepStrictEqual(
            statuses,
            Array.from({ length: 14 }, () => 404),
          );
        }),
      );

      it.effect("answers with a policy that allows nothing", () =>
        Effect.gen(function* () {
          const client = yield* HttpClient.HttpClient;
          const answer = yield* client.get(`${Accounts.path}/ok`);

          assert.strictEqual(
            answer.headers["content-security-policy"],
            "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
          );
        }),
      );

      it.effect("a session check that doesn't answer dies at its deadline", () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const resolver = yield* Ports.SessionResolver;
          const token = yield* signUp("lena.deadline@example.org");
          const held = yield* Deferred.make<void>();
          const release = yield* Deferred.make<void>();

          // Better Auth's read of the session waits behind this lock.
          const holder = yield* Effect.forkChild(
            sql.withTransaction(
              Effect.gen(function* () {
                yield* sql`lock table auth_session in access exclusive mode`;
                yield* Deferred.succeed(held, undefined);
                yield* Deferred.await(release);
              }),
            ),
          );

          yield* Deferred.await(held);
          const checking = yield* Effect.forkChild(resolver.resolve(bearer(token)));
          yield* DatabaseTesting.someoneWaits;
          // Before the auth pool's own lock timeout ends the wait in real time.
          yield* TestClock.adjust("10 seconds");
          const exit = yield* Fiber.await(checking);
          yield* Deferred.succeed(release, undefined);
          yield* Fiber.join(holder);

          assert.instanceOf(
            Result.getOrUndefined(Exit.findDefect(exit)),
            Auth.SessionCheckTimedOut,
          );
        }),
      );

      it.effect("a session deleted while Better Auth renews it is signed out, not a failure", () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const resolver = yield* Ports.SessionResolver;
          const token = yield* signUp("lena.renewed@example.org");
          const raw = token.slice(0, token.indexOf("."));

          // Old enough to renew, and the update finds no row.
          yield* sql`
            update auth_session set "expiresAt" = "expiresAt" - interval '2 days' where token = ${raw}
          `;
          yield* sql.unsafe(`
            create function session_gone() returns trigger language plpgsql
            as $$ begin return null; end $$
          `);
          yield* sql.unsafe(`
            create trigger session_gone before update on auth_session for each row
            when (old.token = '${raw}') execute function session_gone()
          `);

          const found = yield* resolver.resolve(bearer(token));
          yield* sql`drop function session_gone() cascade`;

          assert.isTrue(Option.isNone(found));
          assert.isTrue(Option.isSome(yield* resolver.resolve(bearer(token))));
        }),
      );

      it.effect("tells the resolver when a session ends at sign-out", () =>
        Effect.gen(function* () {
          const resolver = yield* Ports.SessionResolver;
          const token = yield* signUp("lena.signout@example.org");
          const session = yield* resolver.resolve(bearer(token));
          const revoked = yield* revocations(1);

          const signedOut = yield* call("POST", "/sign-out", { body: {}, token });

          assert.strictEqual(signedOut.status, 200);
          assert.deepStrictEqual(
            [...(yield* Fiber.join(revoked))],
            Option.toArray(Option.map(session, (found) => found.sessionId)),
          );
          assert.isTrue(Option.isNone(yield* resolver.resolve(bearer(token))));
        }),
      );

      // The console runs in a process of its own, which only Postgres connects to this one.
      it.effect("tells the resolver at once when an operator ends a session from the console", () =>
        Effect.gen(function* () {
          const resolver = yield* Ports.SessionResolver;
          const token = yield* signUp("lena.contained@example.org");
          const session = yield* resolver.resolve(bearer(token));
          const user = yield* userOf("lena.contained@example.org");
          const revoked = yield* revocations(1);

          yield* Sessions.end(Sessions.Scope.Account({ account: user?.id ?? "" }));

          assert.deepStrictEqual(
            [...(yield* Fiber.join(revoked))],
            Option.toArray(Option.map(session, (found) => found.sessionId)),
          );
          assert.isTrue(Option.isNone(yield* resolver.resolve(bearer(token))));
        }),
      );

      // Every way in makes its session through Better Auth's one path, whose hook refuses it.
      it.effect(
        "refuses every way into a locked account with its reason, and none after unlock",
        () =>
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const email = "lena.locked@example.org";
            const token = yield* signUp(email);
            const account = (yield* userOf(email))?.id ?? "";
            const authenticator = yield* VirtualAuthenticator.make;
            const offered = yield* call("GET", "/passkey/generate-register-options", { token });

            yield* call("POST", "/passkey/verify-registration", {
              token,
              challenge: offered.challenge,
              body: {
                response: authenticator.create(yield* decodeChallenge(offered.json), {
                  verified: true,
                }),
              },
            });

            const login = loginOf(7);

            yield* sql`
            insert into auth_account (id, "accountId", "providerId", "userId")
            values ('lena-locked-card', ${yield* CardLogins.digest(login)}, ${CardLogins.provider}, ${account})
          `;

            // Another account, signed up and waiting for its code, which would sign it in.
            const waiting = "tom.locked@example.org";
            const held = yield* reservation;

            yield* call("POST", "/sign-up/email", {
              body: { email: waiting, password, name: "" },
              reservation: held,
            });

            const ended = yield* Containment.lock(account, "incident-1");
            yield* Containment.lock((yield* userOf(waiting))?.id ?? "", "incident-1");

            const waysIn = Effect.all(
              {
                password: call("POST", "/sign-in/email", { body: { email, password } }),
                passkey: passkeySignIn(authenticator),
                card: call("POST", Accounts.cardSignInPath, { body: { login } }),
              },
              { concurrency: 1 },
            );

            const locked = yield* signIns({
              ...(yield* waysIn),
              code: yield* call("POST", "/email-otp/verify-email", {
                body: { email: waiting, otp: yield* codeFor(waiting), password },
                reservation: held,
              }),
            });

            const sessions = yield* sql<{ readonly count: number }>`
            select count(*)::int as count from auth_session where "userId" = ${account}
          `;

            const unlocked = yield* Lockouts.unlock(account);

            assert.deepStrictEqual(
              {
                ended: ended.sessions,
                locked,
                sessions,
                old: yield* accountOf(token),
                unlocked,
                again: yield* signIns(yield* waysIn),
              },
              {
                ended: 1,
                locked: [
                  ["password", 403, Accounts.locked, false],
                  ["passkey", 403, Accounts.locked, false],
                  ["card", 403, Accounts.locked, false],
                  ["code", 403, Accounts.locked, false],
                ],
                sessions: [{ count: 0 }],
                old: Option.none(),
                unlocked: true,
                again: [
                  ["password", 200, null, true],
                  ["passkey", 200, null, true],
                  ["card", 200, null, true],
                ],
              },
            );
          }),
      );

      // After a stolen phone, the unlock admits a way only the student holds, so the student's
      // device signs in and renews the key before the thief's password, passkey or card can.
      it.effect(
        "admits only the way an unlock names, and a new password from its session, until a plain unlock",
        () =>
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const email = "lena.only@example.org";
            const token = yield* signUp(email);
            const account = (yield* userOf(email))?.id ?? "";

            const register = Effect.gen(function* () {
              const authenticator = yield* VirtualAuthenticator.make;
              const offered = yield* call("GET", "/passkey/generate-register-options", { token });

              const response = authenticator.create(yield* decodeChallenge(offered.json), {
                verified: true,
              });

              yield* call("POST", "/passkey/verify-registration", {
                token,
                challenge: offered.challenge,
                body: { response },
              });

              const [passkey] = yield* sql<{ readonly id: string }>`
                select id from auth_passkey where "credentialID" = ${response.id}
              `;

              return { authenticator, id: passkey?.id ?? "no passkey" };
            });

            const own = yield* register;
            const stolen = yield* register;
            const login = loginOf(8);

            yield* sql`
              insert into auth_account (id, "accountId", "providerId", "userId")
              values ('lena-only-card', ${yield* CardLogins.digest(login)}, ${CardLogins.provider}, ${account})
            `;

            // Another account, signed up and waiting for its code, which would sign it in.
            const waiting = "tom.only@example.org";
            const held = yield* reservation;

            yield* call("POST", "/sign-up/email", {
              body: { email: waiting, password, name: "" },
              reservation: held,
            });

            const tom = (yield* userOf(waiting))?.id ?? "";
            yield* Containment.lock(account, "incident-2");
            yield* Containment.lock(tom, "incident-2");
            yield* Lockouts.admitOnly(tom, "password");

            const waysIn = Effect.all(
              {
                password: call("POST", "/sign-in/email", { body: { email, password } }),
                own: passkeySignIn(own.authenticator),
                stolen: passkeySignIn(stolen.authenticator),
                card: call("POST", Accounts.cardSignInPath, { body: { login } }),
              },
              { concurrency: 1 },
            );

            const admitting = (only: typeof Lockouts.Only.Type) =>
              Effect.andThen(Lockouts.admitOnly(account, only), Effect.flatMap(waysIn, signIns));

            const card = yield* admitting("card");
            const viaCard = yield* call("POST", Accounts.cardSignInPath, { body: { login } });

            const changed = yield* call("POST", "/change-password", {
              token: viaCard.token ?? "",
              body: { currentPassword: password, newPassword: password },
            });

            const onlyPassword = yield* admitting("password");
            const onlyOwn = yield* admitting(`passkey:${own.id}`);

            const code = yield* signIns({
              code: yield* call("POST", "/email-otp/verify-email", {
                body: { email: waiting, otp: yield* codeFor(waiting), password },
                reservation: held,
              }),
            });

            yield* Lockouts.unlock(account);

            const refused = (way: string) => [way, 403, Accounts.locked, false];
            const admitted = (way: string) => [way, 200, null, true];

            assert.deepStrictEqual(
              {
                card,
                changed: [changed.status, yield* accountOf(changed.token)],
                onlyPassword,
                onlyOwn,
                code,
                unlocked: yield* signIns(yield* waysIn),
              },
              {
                card: [refused("password"), refused("own"), refused("stolen"), admitted("card")],
                changed: [200, Option.some(account)],
                onlyPassword: [
                  admitted("password"),
                  refused("own"),
                  refused("stolen"),
                  refused("card"),
                ],
                onlyOwn: [refused("password"), admitted("own"), refused("stolen"), refused("card")],
                code: [refused("code")],
                unlocked: ["password", "own", "stolen", "card"].map(admitted),
              },
            );
          }),
      );

      it.effect("reports every session a new password ends, past a hundred", () =>
        Effect.gen(function* () {
          const db = yield* Database.Drizzle;
          const resolver = yield* Ports.SessionResolver;
          const token = yield* signUp("lena.everywhere@example.org");
          const user = yield* userOf("lena.everywhere@example.org");
          const userId = user?.id ?? "";

          const expiresAt = DateTime.toDateUtc(DateTime.makeUnsafe("2100-01-01T00:00:00Z"));

          yield* db.insert(AuthTables.session).values(
            Array.from({ length: 100 }, (_, index) => ({
              id: `session-${index}`,
              token: `token-${index}`,
              userId,
              expiresAt,
            })),
          );

          const revoked = yield* revocations(101);

          const answer = yield* call("POST", "/change-password", {
            token,
            body: { currentPassword: password, newPassword: "noch-laenger-456" },
          });

          assert.strictEqual(answer.status, 200);
          assert.strictEqual(new Set(yield* Fiber.join(revoked)).size, 101);
          assert.isTrue(Option.isNone(yield* resolver.resolve(bearer(token))));
        }),
      );

      it.effect("ends every other device's session when the password changes", () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const resolver = yield* Ports.SessionResolver;
          const first = yield* signUp("lena.password@example.org");

          const second = yield* call("POST", "/sign-in/email", {
            body: { email: "lena.password@example.org", password },
          });

          const other = yield* resolver.resolve(bearer(second.token ?? ""));
          const account = yield* holdsKey("lena.password@example.org");
          const before = yield* sessionHashes(account);
          const newEmail = "lena.password.new@example.org";
          assert.strictEqual((yield* requestAddress(first, newEmail)).status, 200);
          const revoked = yield* revocations(2);

          const changed = yield* call("POST", "/change-password", {
            token: first,
            body: { currentPassword: password, newPassword: "noch-laenger-456" },
          });

          assert.strictEqual(changed.status, 200);
          // Whoever held the old password may hold the notebook's key on a device it ended.
          assert.isTrue(yield* KeyStore.renewalDue(account));
          assert.deepStrictEqual(yield* endedByRenewal(account), before);

          // The session the change began may add its device, though it is older than the renewal due.
          const [due] = yield* sql<{ readonly by: string | null }>`
            select due_by as by from key_renewal where account_id = ${account}
          `;

          const now = yield* resolver.resolve(bearer(changed.token ?? ""));
          assert.deepStrictEqual(
            Option.fromNullishOr(due?.by),
            Option.map(now, (found) => found.sessionId),
          );
          // A change of address asked for before it ended with it.
          assert.strictEqual((yield* confirmAddress(changed.token ?? "", newEmail)).status, 400);
          assert.includeMembers(
            [...(yield* Fiber.join(revoked))],
            Option.toArray(Option.map(other, (found) => found.sessionId)),
          );
          assert.isTrue(Option.isNone(yield* resolver.resolve(bearer(second.token ?? ""))));
        }),
      );

      // A thief who knows the old password is signed out everywhere once the owner resets it.
      it.effect(
        "resets a forgotten password by mailed code and ends every session of the account",
        () =>
          Effect.gen(function* () {
            const resolver = yield* Ports.SessionResolver;
            const email = "lena.forgot@example.org";
            const first = yield* signUp(email);

            const second = yield* call("POST", "/sign-in/email", { body: { email, password } });

            const sessions = [
              yield* resolver.resolve(bearer(first)),
              yield* resolver.resolve(bearer(second.token ?? "")),
            ];

            const account = yield* holdsKey(email);
            const before = yield* sessionHashes(account);
            const newEmail = "lena.forgot.new@example.org";
            assert.strictEqual((yield* requestAddress(first, newEmail)).status, 200);
            const revoked = yield* revocations(2);

            const requested = yield* call("POST", "/email-otp/request-password-reset", {
              body: { email },
            });

            assert.strictEqual(requested.status, 200);

            const reset = yield* call("POST", "/email-otp/reset-password", {
              body: { email, otp: yield* resetCodeFor(email), password: "ganz-neu-4567" },
            });

            assert.strictEqual(reset.status, 200);
            assert.deepStrictEqual(
              [...(yield* Fiber.join(revoked))].toSorted(),
              sessions
                .flatMap(Option.toArray)
                .map((found) => found.sessionId)
                .toSorted(),
            );
            // Neither comes back later either, as a lost phone that was offline just then.
            assert.isTrue(Option.isNone(yield* resolver.resolve(bearer(first))));
            assert.isTrue(Option.isNone(yield* resolver.resolve(bearer(second.token ?? ""))));
            assert.isTrue(yield* KeyStore.renewalDue(account));

            const [old, renewed] = [
              yield* call("POST", "/sign-in/email", { body: { email, password } }),
              yield* call("POST", "/sign-in/email", { body: { email, password: "ganz-neu-4567" } }),
            ];

            assert.deepStrictEqual([old.status, renewed.status], [401, 200]);
            assert.deepStrictEqual(yield* endedByRenewal(account), before);
            // A change of address asked for before the reset ended with it.
            assert.strictEqual((yield* confirmAddress(renewed.token ?? "", newEmail)).status, 400);
          }),
      );

      // Whoever holds an unlocked phone usually has its mail app too, and could reset the password to
      // pass "Kurz bestätigen", add a way in of their own or delete the account.
      it.effect(
        "a password reset less than a day ago is no fresh sign-in, and a passkey is one at once",
        () =>
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const resolver = yield* Ports.SessionResolver;
            const email = "lena.mailapp@example.org";
            const token = yield* signUp(email);
            const own = yield* addPasskey(token);
            const account = yield* holdsKey(email);

            const addressSince = sql`select "updatedAt" from auth_user where id = ${account}`;
            const before = yield* addressSince;
            yield* call("POST", "/email-otp/request-password-reset", { body: { email } });

            const reset = yield* call("POST", "/email-otp/reset-password", {
              body: { email, otp: yield* resetCodeFor(email), password: "ganz-neu-4567" },
            });

            /** What a session that has just signed in may do. */
            const may = Effect.fnUntraced(function* (
              signedIn: Effect.Success<ReturnType<typeof call>>,
            ) {
              const session = Option.match(yield* resolver.resolve(bearer(signedIn.token ?? "")), {
                onNone: () => "",
                onSome: (found) => found.sessionId,
              });

              const passkey = yield* call("GET", "/passkey/generate-register-options", {
                token: signedIn.token ?? "",
              });

              return {
                fresh: yield* FreshSignIn.isFresh(account, session),
                passkey: passkey.status,
              };
            });

            const withPassword = Effect.flatMap(
              call("POST", "/sign-in/email", { body: { email, password: "ganz-neu-4567" } }),
              may,
            );

            const resetWas = (hours: number) => sql`
              update auth_user set "passwordResetAt" = now() - make_interval(hours => ${hours})
              where id = ${account}
            `;

            const atOnce = yield* withPassword;
            const until = yield* FreshSignIn.newPasswordUntil(account);
            const passkey = yield* may(yield* passkeySignIn(own));
            yield* resetWas(23);
            const after23 = yield* withPassword;

            // The new password changed once more is no older for it.
            const signedIn = yield* call("POST", "/sign-in/email", {
              body: { email, password: "ganz-neu-4567" },
            });

            const changed = yield* call("POST", "/change-password", {
              token: signedIn.token ?? "",
              body: { currentPassword: "ganz-neu-4567", newPassword: "noch-neuer-8901" },
            });

            const afterChange = yield* may(changed);
            yield* call("POST", "/change-password", {
              token: changed.token ?? "",
              body: { currentPassword: "noch-neuer-8901", newPassword: "ganz-neu-4567" },
            });
            yield* resetWas(25);

            const refused = { fresh: false, passkey: 403 };
            const allowed = { fresh: true, passkey: 200 };

            assert.deepStrictEqual(
              {
                reset: reset.status,
                addressSince: yield* addressSince,
                atOnce,
                until: Option.isSome(until),
                passkey,
                after23,
                afterChange,
                after25: yield* withPassword,
                untilAfter25: Option.isSome(yield* FreshSignIn.newPasswordUntil(account)),
              },
              {
                reset: 200,
                // Or a deletion repeated later would take the address for one added since.
                addressSince: before,
                atOnce: refused,
                until: true,
                passkey: allowed,
                after23: refused,
                afterChange: refused,
                after25: allowed,
                untilAfter25: false,
              },
            );
          }),
      );

      // Without its address the student can't reset the password from another computer any more. The
      // address takes its password's row with it, and a new address brings a new password.
      it.effect("a reset's password changes no address for a day, which outlasts the address", () =>
        Effect.gen(function* () {
          const email = "lena.weicht@example.org";
          const next = "lena.neu@example.org";
          const own = yield* addPasskey(yield* signUp(email));
          const account = (yield* userOf(email))?.id ?? "";
          yield* call("POST", "/email-otp/request-password-reset", { body: { email } });

          yield* call("POST", "/email-otp/reset-password", {
            body: { email, otp: yield* resetCodeFor(email), password: "ganz-neu-4567" },
          });

          const signedIn = yield* call("POST", "/sign-in/email", {
            body: { email, password: "ganz-neu-4567" },
          });

          const thief = signedIn.token ?? "";

          const byPassword = [
            refusal(yield* requestAddress(thief, next)),
            refusal(yield* removeAddress(thief, email)),
          ];

          const student = (yield* passkeySignIn(own)).token ?? "";
          const byPasskey = refusal(yield* removeAddress(student, email));
          yield* addAddress(student, next);

          const again = yield* call("POST", "/sign-in/email", { body: { email: next, password } });
          const resolver = yield* Ports.SessionResolver;
          const session = yield* resolver.resolve(bearer(again.token ?? ""));

          assert.deepStrictEqual(
            {
              byPassword,
              byPasskey,
              again: Option.isSome(session)
                ? yield* FreshSignIn.isFresh(account, session.value.sessionId)
                : "signed out",
            },
            {
              byPassword: ["403 SESSION_NOT_FRESH", "403 SESSION_NOT_FRESH"],
              byPasskey: "200",
              again: false,
            },
          );
        }),
      );

      // Nobody may have the code of a card the student hasn't confirmed.
      it.effect("an address stays while only a card nobody confirmed would sign in", () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const email = "nur.karte@example.org";
          const { token, account } = yield* cardSignUp(120);
          yield* addAddress(token, email);

          const [session] = yield* sql<{ readonly id: string }>`
            select id from auth_session where "userId" = ${account}
          `;

          const id = session?.id ?? "";
          const first = yield* KeyStoreTesting.firstDevice(account, 121);

          yield* sql.withTransaction(
            KeyStore.publishFirst(
              account,
              first.record,
              Option.some({ wrapper: first.device, session: id }),
            ),
          );

          const card = yield* KeyStoreTesting.cardFrom("karte", 120, first.keys);
          yield* KeyStore.newCard(account, id, card, loginOf(120), { confirms: true });
          const waiting = yield* removeAddress(token, email);
          yield* KeyStore.confirmCard(account, id, loginOf(120));

          assert.deepStrictEqual(
            [refusal(waiting), refusal(yield* removeAddress(token, email))],
            ["400 NEW_CARD_FIRST", "200"],
          );
        }).pipe(Effect.provide(CryptoSuite.layer)),
      );

      // The student hears of a password they didn't change, also one a thief changed on their phone.
      it.effect("tells the address of every new password, by a reset or while signed in", () =>
        Effect.gen(function* () {
          const email = "lena.post@example.org";
          const token = yield* signUp(email);

          const changed = yield* call("POST", "/change-password", {
            token,
            body: { currentPassword: password, newPassword: "ganz-neu-4567" },
          });

          const whileSignedIn = yield* changedMailTo(email);
          yield* call("POST", "/email-otp/request-password-reset", { body: { email } });

          const reset = yield* call("POST", "/email-otp/reset-password", {
            body: { email, otp: yield* resetCodeFor(email), password: "noch-neuer-8901" },
          });

          const afterReset = yield* changedMailTo(email);

          assert.deepStrictEqual(
            {
              statuses: [changed.status, reset.status],
              says: [whileSignedIn, afterReset].map(({ text }) =>
                text.startsWith("Das Passwort deines"),
              ),
              link: /https?:|www\./u.test(whileSignedIn.text),
            },
            {
              statuses: [200, 200],
              says: [true, true],
              link: false,
            },
          );
        }),
      );

      it.effect("a new password counts also while no mail goes out", () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const token = yield* signUp("lena.stumm@example.org");
          const email = "lena.stumm@relay-aus.example";
          yield* sql`update auth_user set email = ${email} where email = 'lena.stumm@example.org'`;

          const changed = yield* call("POST", "/change-password", {
            token,
            body: { currentPassword: password, newPassword: "ganz-neu-4567" },
          });

          const signedIn = yield* call("POST", "/sign-in/email", {
            body: { email, password: "ganz-neu-4567" },
          });

          assert.deepStrictEqual([changed.status, signedIn.status], [200, 200]);
        }),
      );

      it.effect("a changed password adds a way in at once, as before", () =>
        Effect.gen(function* () {
          const resolver = yield* Ports.SessionResolver;
          const email = "lena.changed@example.org";
          const token = yield* signUp(email);
          const account = yield* holdsKey(email);

          const changed = yield* call("POST", "/change-password", {
            token,
            body: { currentPassword: password, newPassword: "ganz-neu-4567" },
          });

          const session = yield* resolver.resolve(bearer(changed.token ?? ""));

          assert.isTrue(
            yield* FreshSignIn.isFresh(
              account,
              Option.match(session, { onNone: () => "", onSome: (found) => found.sessionId }),
            ),
          );
        }),
      );

      // Every tester and App Review share a persona, so none of them may lock out the others (D98).
      it.effect("keeps a demo account's password", () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const resolver = yield* Ports.SessionResolver;
          const email = "lena.demo@example.org";
          const first = yield* signUp(email);
          const second = yield* call("POST", "/sign-in/email", { body: { email, password } });
          const user = yield* userOf(email);
          // A code mailed before the account became one counts as little as any other.
          yield* call("POST", "/email-otp/request-password-reset", { body: { email } });
          const code = yield* resetCodeFor(email);

          yield* sql`insert into demo_account (account_id, persona) values (${user?.id ?? ""}, 'auth-test')`;

          const refused = yield* Effect.forEach(
            [
              call("POST", "/change-password", {
                token: first,
                body: { currentPassword: password, newPassword: "noch-laenger-456" },
              }),
            ],
            (answer) => Effect.map(answer, ({ status, json }) => ({ status, json })),
            { concurrency: 1 },
          );

          const reset = yield* call("POST", "/email-otp/reset-password", {
            body: { email, otp: code, password: "ganz-neu-4567" },
          });

          // A password too short gets the same answer for every address, the demo's too.
          const tooShort = yield* Effect.forEach(
            [email, "nobody.here@example.org"],
            (address) =>
              call("POST", "/email-otp/reset-password", {
                body: { email: address, otp: code, password: "kurz" },
              }),
            { concurrency: 1 },
          );

          const signedOut = yield* call("POST", "/sign-out", { body: {}, token: first });

          const again = yield* call("POST", "/sign-in/email", { body: { email, password } });

          assert.deepStrictEqual(
            refused,
            refused.map(() => ({
              status: 403,
              json: {
                code: "DEMO_ACCOUNT",
                message:
                  "Every tester shares this demo account, so it keeps its password and sessions",
              },
            })),
          );
          assert.strictEqual(
            `${reset.status} ${reset.text}`,
            `400 {"message":"Invalid OTP","code":"INVALID_OTP"}`,
          );
          assert.deepStrictEqual(
            tooShort.map((answer) => `${answer.status} ${answer.text}`),
            tooShort.map(() => `400 {"message":"Password too short","code":"PASSWORD_TOO_SHORT"}`),
          );
          assert.isTrue(Option.isSome(yield* resolver.resolve(bearer(second.token ?? ""))));
          assert.strictEqual(signedOut.status, 200);
          assert.isTrue(Option.isNone(yield* resolver.resolve(bearer(first))));
          assert.strictEqual(again.status, 200);
        }),
      );

      // The answer, and how long it takes, must not tell whether an address has an account.
      it.effect("answers an unknown address as it answers a known one, and mails nobody", () =>
        Effect.gen(function* () {
          yield* signUp("lena.known@example.org");

          const [known, unknown] = [
            yield* call("POST", "/email-otp/request-password-reset", {
              body: { email: "lena.known@example.org" },
            }),
            yield* call("POST", "/email-otp/request-password-reset", {
              body: { email: "nobody.here@example.org" },
            }),
          ];

          assert.deepStrictEqual([known.status, known.json], [unknown.status, unknown.json]);
          assert.match(yield* resetCodeFor("lena.known@example.org"), /^\d{6}$/u);
          assert.strictEqual(yield* mailCount("nobody.here@example.org"), 0);

          const guessed = yield* call("POST", "/email-otp/reset-password", {
            body: { email: "nobody.here@example.org", otp: "000000", password: "ganz-neu-4567" },
          });

          assert.strictEqual(guessed.status, 400);
          assert.deepStrictEqual(yield* decodeCode(guessed.json), { code: "INVALID_OTP" });
        }),
      );

      // A mailed code never signs a device in by itself (#35): the reset code sets a password,
      // and the device signs in with it.
      it.effect("mails an unconfirmed address a confirmation code, never a reset code", () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const email = "lena.unconfirmed@example.org";
          const held = yield* reservation;

          yield* call("POST", "/sign-up/email", {
            body: { email, password, name: "" },
            reservation: held,
          });

          // The sign-up's own confirmation mail goes first.
          yield* mailTo(email, (message) => !message.subject.includes("Passwort"));
          yield* call("POST", "/email-otp/request-password-reset", { body: { email } });

          // What the reset request mailed: a confirmation code, which no reset accepts.
          const mailed = yield* mailTo(email, () => true);
          const code = yield* codeOf(Effect.succeed(mailed));

          const reset = yield* call("POST", "/email-otp/reset-password", {
            body: { email, otp: code, password: "ganz-neu-4567" },
          });

          // The mail says to choose a password while confirming, as the sign-up's is forgotten.
          const confirmed = yield* call("POST", "/email-otp/verify-email", {
            body: { email, otp: code, password: "ganz-neu-4567" },
            reservation: held,
          });

          const admitted = yield* sql<{ readonly school: string }>`
            select a.school_id as school from school_access a
            join auth_user u on u.id = a.account_id where u.email = ${email}
          `;

          assert.deepStrictEqual(
            {
              mail: mailed.subject.includes("Passwort") ? "reset" : "confirmation",
              reset: `${reset.status} ${reset.text}`,
              confirmed: confirmed.status,
              admitted,
            },
            {
              mail: "confirmation",
              reset: `400 {"message":"Invalid OTP","code":"INVALID_OTP"}`,
              confirmed: 200,
              admitted: [{ school }],
            },
          );
        }),
      );

      it.effect(
        "a confirmation that comes after its sign-up's deletion finds the account gone",
        () =>
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const email = "lena.swept@example.org";
            const { account, held, code } = yield* staleSignUp(email);
            const now = yield* databaseNow;
            const locked = yield* Deferred.make<void>();
            const go = yield* Deferred.make<void>();

            // The sweep's deletion holds the account's lock, and checks once the code was used.
            const deletion = yield* Effect.forkChild(
              Deletion.run(account, {
                listed: false,
                guard: Deferred.succeed(locked, undefined).pipe(
                  Effect.andThen(Deferred.await(go)),
                  Effect.andThen(Expiry.unfinished(account, now)),
                ),
              }),
              { startImmediately: true },
            );

            yield* Deferred.await(locked);

            const confirming = yield* Effect.forkChild(
              call("POST", "/email-otp/verify-email", {
                body: { email, otp: code, password },
                reservation: held,
              }),
              { startImmediately: true },
            );

            // Better Auth used the code up, and the password step waits for the account's lock.
            yield* lockWaiters(1);
            yield* Deferred.succeed(go, undefined);
            yield* Fiber.join(deletion);
            const answer = yield* Fiber.join(confirming);

            assert.strictEqual(
              `${answer.status} ${answer.text}`,
              `400 {"message":"Invalid OTP","code":"INVALID_OTP"}`,
            );

            const [left] = yield* sql<{ readonly rows: number }>`
            select (select count(*) from auth_user where id = ${account})::int
              + (select count(*) from auth_account where "userId" = ${account})::int
              + (select count(*) from access_sign_up where account_id = ${account})::int
              + (select count(*) from auth_session where "userId" = ${account})::int
              + (select count(*) from auth_verification where identifier like ${`%-otp-${email}`})::int
              as rows
          `;

            assert.strictEqual(left?.rows, 0);
          }),
      );

      it.effect("a confirmation past its password step keeps its sign-up from the sweep", () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const email = "lena.kept@example.org";
          const { account, held, code } = yield* staleSignUp(email);
          const now = yield* databaseNow;

          /** A transaction that holds `lock` until its `release`. */
          const holding = Effect.fnUntraced(function* <E, R>(lock: Effect.Effect<unknown, E, R>) {
            const taken = yield* Deferred.make<void>();
            const release = yield* Deferred.make<void>();

            const fiber = yield* Effect.forkChild(
              sql.withTransaction(
                lock.pipe(
                  Effect.andThen(Deferred.succeed(taken, undefined)),
                  Effect.andThen(Deferred.await(release)),
                ),
              ),
              { startImmediately: true },
            );

            yield* Deferred.await(taken);

            return {
              release: Deferred.succeed(release, undefined).pipe(Effect.andThen(Fiber.join(fiber))),
            };
          });

          // Another path holds the account, so the confirmation and then the sweep queue behind it.
          const accountHeld = yield* holding(AccountLock.hold(account, "update"));

          const confirming = yield* Effect.forkChild(
            call("POST", "/email-otp/verify-email", {
              body: { email, otp: code, password },
              reservation: held,
            }),
            { startImmediately: true },
          );

          yield* lockWaiters(1);
          // Better Auth's update of the address waits, and the sweep's row locks don't.
          const usersHeld = yield* holding(sql`lock table auth_user in share mode`);
          // The code is used up, so the sweep counts the sign-up as one nobody can finish.
          const sweep = yield* Effect.forkChild(Expiry.sweep(now), { startImmediately: true });

          yield* lockWaiters(2);
          yield* accountHeld.release;
          // The sweep reads the account between the password step and the confirmed address. A
          // deletion would wait for the table, beside the confirmation.
          yield* Effect.raceFirst(Fiber.join(sweep), lockWaiters(2));
          yield* usersHeld.release;
          const answer = yield* Fiber.join(confirming);
          yield* Fiber.join(sweep);

          assert.strictEqual(answer.status, 200);
          assert.isTrue((yield* userOf(email))?.emailVerified);
          assert.deepStrictEqual(yield* accountOf(answer.token), Option.some(account));
        }),
      );

      // Better Auth counts wrong tries and expiry only where a code exists, so their error codes
      // would tell an address with an account from one without.
      it.effect("answers a wrong, spent or expired code the same, account or not", () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          const expire = (email: string) => sql`
            update auth_verification set "expiresAt" = now() - interval '1 minute'
            where identifier like ${`%-otp-${email}`}
          `;

          const tries = (
            path: string,
            email: string,
            code: string,
            extra: { readonly password?: string },
          ) =>
            Effect.forEach(
              [1, 2, 3, 4, 5, 6],
              () => call("POST", path, { body: { email, otp: code, ...extra } }),
              { concurrency: 1 },
            );

          const reset = Effect.fnUntraced(function* (email: string) {
            const request = call("POST", "/email-otp/request-password-reset", { body: { email } });
            const extra = { password: "ganz-neu-4567" };

            yield* request;
            const first = email.startsWith("lena") ? yield* resetCodeFor(email) : "123456";
            const wrong = yield* tries("/email-otp/reset-password", email, wrongCode(first), extra);

            // Past the cooldown, so the second request mails a second code.
            yield* TestClock.adjust("1 minute");
            yield* request;
            const second = email.startsWith("lena") ? yield* resetCodeFor(email) : "123456";
            yield* expire(email);

            const expired = yield* call("POST", "/email-otp/reset-password", {
              body: { email, otp: second, ...extra },
            });

            return yield* outcomes([...wrong, expired]);
          });

          const confirm = Effect.fnUntraced(function* (email: string) {
            const request = call("POST", "/send-verification-email", { body: { email } });
            const extra = { password };

            yield* request;
            const first = email.startsWith("lena") ? yield* codeFor(email) : "123456";
            const wrong = yield* tries("/email-otp/verify-email", email, wrongCode(first), extra);

            yield* TestClock.adjust("1 minute");
            yield* request;
            const second = email.startsWith("lena") ? yield* codeFor(email) : "123456";
            yield* expire(email);

            const expired = yield* call("POST", "/email-otp/verify-email", {
              body: { email, otp: second, ...extra },
            });

            return yield* outcomes([...wrong, expired]);
          });

          yield* signUp("lena.tries@example.org");
          yield* call("POST", "/sign-up/email", {
            body: { email: "lena.unconfirmed.tries@example.org", password, name: "" },
            reservation: yield* reservation,
          });

          const everyAnswer = Array.from(
            { length: 7 },
            () => `400 {"message":"Invalid OTP","code":"INVALID_OTP"}`,
          );

          assert.deepStrictEqual(
            {
              reset: yield* reset("lena.tries@example.org"),
              resetUnknown: yield* reset("nobody.tries@example.org"),
              confirm: yield* confirm("lena.unconfirmed.tries@example.org"),
              confirmUnknown: yield* confirm("nobody.confirm@example.org"),
            },
            {
              reset: everyAnswer,
              resetUnknown: everyAnswer,
              confirm: everyAnswer,
              confirmUnknown: everyAnswer,
            },
          );
        }),
      );

      // Anything else would leave a code row for any string, as long as it is.
      it.effect("answers a reset request for no address alike, and starts nothing for it", () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const notAddresses = ["x".repeat(100_000), `${"a".repeat(250)}@example.org`, "lena"];

          const answers = yield* Effect.forEach(
            notAddresses,
            (email) => call("POST", "/email-otp/request-password-reset", { body: { email } }),
            { concurrency: 1 },
          );

          // The jobs run in order; once this one mailed, the ones before it are done.
          yield* signUp("lena.after@example.org");
          yield* call("POST", "/email-otp/request-password-reset", {
            body: { email: "lena.after@example.org" },
          });
          yield* resetMailTo("lena.after@example.org");

          const [rows] = yield* sql<{ readonly count: number }>`
            select count(*)::int as count from auth_verification
            where identifier = any(${notAddresses.map((email) => `forget-password-otp-${email}`)})
          `;

          assert.deepStrictEqual(
            answers.map((answer) => `${answer.status} ${answer.text}`),
            notAddresses.map(() => `200 {"success":true}`),
          );
          assert.strictEqual(rows?.count, 0);
        }),
      );

      // Many clients could otherwise take turns guessing, and flood a student's inbox.
      it.effect("mails at most five reset codes an hour to one address", () =>
        Effect.gen(function* () {
          const email = "lena.flooded@example.org";

          yield* signUp(email);

          // A minute apart, as the cooldown allows. The clock moves on only once the reset that runs
          // after the answer mailed, since a database connection times out by this clock too.
          const answers = yield* Effect.forEach(
            [1, 2, 3, 4, 5, 6],
            (each) =>
              Effect.gen(function* () {
                yield* TestClock.adjust("1 minute");

                const answer = yield* call("POST", "/email-otp/request-password-reset", {
                  body: { email },
                });

                if (each <= 5) yield* resetCodeFor(email);

                return answer;
              }),
            { concurrency: 1 },
          );

          assert.deepStrictEqual(
            answers.map((answer) => answer.status),
            [200, 200, 200, 200, 200, 200],
          );
          // The sign-up code and five reset codes.
          assert.strictEqual(yield* mailCount(email), 6);
        }),
      );

      // Six digits hash back in milliseconds, so a plain hash would hand a reader of the table
      // every pending code.
      it.effect("keeps mailed codes only as a hash keyed with the server's secret", () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const email = "lena.stored@example.org";

          yield* signUp(email);
          yield* call("POST", "/email-otp/request-password-reset", { body: { email } });

          const code = yield* resetCodeFor(email);

          const [row] = yield* sql<{ readonly value: string }>`
            select value from auth_verification where identifier = ${`forget-password-otp-${email}`}
          `;

          const stored = row?.value.split(":")[0] ?? "";

          const unkeyed = Base64Url.encode(
            new Uint8Array(
              yield* Effect.promise(() =>
                crypto.subtle.digest("SHA-256", new TextEncoder().encode(code)),
              ),
            ),
          );

          assert.isNotEmpty(stored);
          assert.notInclude(stored, code);
          assert.notStrictEqual(stored, unkeyed);
        }),
      );

      // A thief may have added a passkey, which a new password doesn't remove. The student
      // learns how many the account has, and since when.
      it.effect("lists the account's passkeys in the reset mail", () =>
        Effect.gen(function* () {
          const email = "lena.passkeys@example.org";

          yield* addPasskey(yield* signUp(email));
          yield* call("POST", "/email-otp/request-password-reset", { body: { email } });

          const mail = yield* resetMailTo(email);

          assert.include(mail.text, "Auf deinem Konto ist 1 Passkey eingerichtet");
        }),
      );

      // A school's network reaches the server from one address, so a client's limit is a ceiling.
      it.effect("gives a client a ceiling per route, high enough for a school", () =>
        Effect.gen(function* () {
          const from = "192.0.2.10";

          const byAddress = (index: number) => ({ email: `lena.ceiling${index}@example.org` });

          const statuses = (path: string, body: (index: number) => Record<string, string>) =>
            Effect.map(
              Effect.forEach(
                Array.from({ length: Limits.perClient + 1 }, (_, index) => index),
                (index) => call("POST", path, { from, body: body(index) }),
                { concurrency: "unbounded" },
              ),
              (answers) => [
                answers.filter((answer) => answer.status !== 429).length,
                answers.filter((answer) => answer.status === 429).length,
              ],
            );

          const resends = yield* statuses("/send-verification-email", byAddress);
          const resets = yield* statuses("/email-otp/request-password-reset", byAddress);

          const cards = yield* statuses(Accounts.cardSignInPath, (index) => ({
            login: loginOf(index),
          }));

          const elsewhere = yield* call("POST", "/send-verification-email", {
            from: "192.0.2.11",
            body: { email: "lena.ceiling.elsewhere@example.org" },
          });

          yield* TestClock.adjust(Limits.clientWindow);

          const later = yield* call("POST", "/send-verification-email", {
            from,
            body: { email: "lena.ceiling.later@example.org" },
          });

          assert.deepStrictEqual(
            { resends, resets, cards, elsewhere: elsewhere.status, later: later.status },
            {
              resends: [Limits.perClient, 1],
              resets: [Limits.perClient, 1],
              cards: [Limits.perClient, 1],
              elsewhere: 200,
              later: 200,
            },
          );
        }),
      );

      // A class signs up in one lesson, all from its school's one address.
      it.effect("lets a class behind one address sign up, confirm and sign in together", () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const from = "198.51.100.30";

          const students = Array.from(
            { length: 30 },
            (_, index) => `klasse7b.${index}@example.org`,
          );

          const answers = yield* Effect.forEach(
            students,
            (email) =>
              Effect.gen(function* () {
                const held = yield* reservation;

                const signedUp = yield* call("POST", "/sign-up/email", {
                  from,
                  body: { email, password, name: "" },
                  reservation: held,
                });

                const confirmed = yield* call("POST", "/email-otp/verify-email", {
                  from,
                  body: { email, otp: yield* codeFor(email), password },
                  reservation: held,
                });

                const signedIn = yield* call("POST", "/sign-in/email", {
                  from,
                  body: { email, password },
                });

                return `${signedUp.status} ${confirmed.status} ${signedIn.status}`;
              }),
            { concurrency: 10 },
          );

          const [admitted] = yield* sql<{ readonly count: number }>`
            select count(*)::int as count from school_access a
            join auth_user u on u.id = a.account_id
            where u.email like 'klasse7b.%' and a.school_id = ${school}
          `;

          assert.deepStrictEqual(
            { answers: new Set(answers), admitted: admitted?.count },
            { answers: new Set(["200 200 200"]), admitted: 30 },
          );
        }),
      );

      // Better Auth gives a code five tries, and an address gets five resent codes an hour, so its
      // codes take at most thirty guesses an hour, from one client or from many.
      it.effect("stops one client guessing the codes of one address", () =>
        Effect.gen(function* () {
          const from = "198.51.100.31";
          const email = "lena.guessed@example.org";
          const held = yield* reservation;

          yield* call("POST", "/sign-up/email", {
            from,
            body: { email, password, name: "" },
            reservation: held,
          });

          const confirm = (otp: string) =>
            call("POST", "/email-otp/verify-email", {
              from,
              body: { email, otp, password },
              reservation: held,
            });

          // Each mail a minute apart, so the newest captured one is the last code sent.
          const resend = Effect.andThen(
            TestClock.adjust("1 minute"),
            call("POST", "/send-verification-email", { from, body: { email } }),
          );

          // Six resends in an hour mail five codes, and five wrong tries use up the last of them.
          yield* Effect.forEach([1, 2, 3, 4, 5, 6], () => resend, { concurrency: 1 });
          const mailed = yield* mailCount(email);
          const sent = yield* codeFor(email);

          const guesses = yield* Effect.forEach([1, 2, 3, 4, 5], () => confirm(wrongCode(sent)), {
            concurrency: 1,
          });

          const right = yield* confirm(sent);

          yield* TestClock.adjust("1 hour");
          yield* resend;
          const later = yield* confirm(yield* codeFor(email));

          const answer = (response: { readonly status: number; readonly text: string }) =>
            `${response.status} ${response.text}`;

          assert.deepStrictEqual(
            {
              guesses: new Set(guesses.map(answer)),
              mailed,
              right: answer(right),
              later: later.status,
            },
            {
              guesses: new Set([`400 {"message":"Invalid OTP","code":"INVALID_OTP"}`]),
              // The sign-up's code and five resent ones; the sixth resend mails nothing.
              mailed: 6,
              right: `400 {"message":"Invalid OTP","code":"INVALID_OTP"}`,
              later: 200,
            },
          );
        }),
      );

      it.effect("stops guessing the password of one address, from one client or from many", () =>
        Effect.gen(function* () {
          const email = "lena.guessed.password@example.org";
          const neighbour = "lena.neighbour@example.org";
          const from = "198.51.100.32";

          yield* signUp(email);
          yield* signUp(neighbour);

          const signIn = (address: string, secret: string, client = from) =>
            Effect.map(
              call("POST", "/sign-in/email", {
                from: client,
                body: { email: address, password: secret },
              }),
              (answer) => answer.status,
            );

          // At once, so a guess counts before its password is checked.
          const wrong = yield* Effect.forEach(
            Array.from({ length: 30 }, (_, index) => `falsch-geraten-${index}`),
            (guess) => signIn(email, guess),
            { concurrency: "unbounded" },
          );

          const right = yield* signIn(email, password);
          const elsewhere = yield* signIn(email, password, "198.51.100.33");
          const sameClient = yield* signIn(neighbour, password);

          yield* TestClock.adjust(Limits.clientWindow);
          const later = yield* signIn(email, password);

          assert.deepStrictEqual(
            {
              wrong: [401, 429].map((status) => wrong.filter((each) => each === status).length),
              right,
              elsewhere,
              sameClient,
              later,
            },
            { wrong: [10, 20], right: 429, elsewhere: 429, sameClient: 200, later: 200 },
          );
        }),
      );

      it.effect("counts a wrong current password like a wrong one at sign-in", () =>
        Effect.gen(function* () {
          const email = "lena.changing@example.org";
          const token = yield* signUp(email);

          const change = (currentPassword: string) =>
            Effect.map(
              call("POST", "/change-password", {
                token,
                body: { currentPassword, newPassword: "ganz-neu-4567" },
              }),
              (answer) => answer.status,
            );

          const wrong = yield* Effect.forEach(
            Array.from({ length: 10 }, (_, index) => `falsch-geraten-${index}`),
            change,
            { concurrency: 1 },
          );

          const right = yield* change(password);
          const signIn = yield* call("POST", "/sign-in/email", { body: { email, password } });

          assert.deepStrictEqual(
            { wrong: new Set(wrong), right, signIn: signIn.status },
            { wrong: new Set([400]), right: 429, signIn: 429 },
          );
        }),
      );

      // Work done for a code with a use limit gives its count back, so a year group behind its
      // school's one address spends the ceiling on failures only. Each student here finds one count
      // left and leaves it so, as any number of students would.
      it.effect(
        "lets a year group behind one address sign up and confirm past a nearly full ceiling",
        () =>
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const from = "198.51.100.40";

            const { code } = yield* AccessCodes.mint({
              school,
              kind: "student",
              maxUses: 180,
            });

            // A sign-up without a code and a confirmation without a password fail before any hash.
            const failing = {
              "/sign-up/email": (email: string) => ({ email, password, name: "" }),
              "/email-otp/verify-email": (email: string) => ({ email, otp: "123456" }),
            };

            const fill = (path: keyof typeof failing) =>
              Effect.forEach(
                Array.from({ length: Limits.perClient - 1 }, (_, index) => index),
                (index) =>
                  call("POST", path, { from, body: failing[path](`ohne.${index}@example.org`) }),
                { concurrency: "unbounded" },
              );

            yield* fill("/sign-up/email");
            yield* fill("/email-otp/verify-email");

            // One after another, so each takes the last count and gives it back before the next.
            const answers = yield* Effect.forEach(
              Array.from({ length: 3 }, (_, index) => `jahrgang8.${index}@example.org`),
              (email) =>
                Effect.gen(function* () {
                  const { token: held } = yield* AccessCodes.reserve(code);

                  const signedUp = yield* call("POST", "/sign-up/email", {
                    from,
                    body: { email, password, name: "" },
                    reservation: held,
                  });

                  const confirmed = yield* call("POST", "/email-otp/verify-email", {
                    from,
                    body: { email, otp: yield* codeFor(email), password },
                    reservation: held,
                  });

                  return `${signedUp.status} ${confirmed.status}`;
                }),
              { concurrency: 1 },
            );

            // The last count is still free: one more failure takes it, and the next waits.
            const lastCount = yield* Effect.forEach(
              ["/sign-up/email", "/email-otp/verify-email"] as const,
              (path) =>
                Effect.gen(function* () {
                  const body = failing[path]("ohne.mehr@example.org");
                  const taken = yield* call("POST", path, { from, body });
                  const waiting = yield* call("POST", path, { from, body });

                  return `${taken.status} ${waiting.status}`;
                }),
              { concurrency: 1 },
            );

            const [admitted] = yield* sql<{ readonly count: number }>`
            select count(*)::int as count from school_access a
            join auth_user u on u.id = a.account_id
            where u.email like 'jahrgang8.%' and a.school_id = ${school}
          `;

            assert.deepStrictEqual(
              { answers: new Set(answers), lastCount, admitted: admitted?.count },
              { answers: new Set(["200 200"]), lastCount: ["400 429", "400 429"], admitted: 3 },
            );
          }),
      );

      // A classmate's junk counts against the classmate's own client, so it can't block the class.
      it.effect("lets a class confirm after someone sends junk with its code", () =>
        Effect.gen(function* () {
          const { code } = yield* AccessCodes.mint({
            school,
            kind: "student",
            maxUses: 4,
          });

          const { token: junk } = yield* AccessCodes.reserve(code);

          yield* Effect.forEach(
            Array.from({ length: 12 }, (_, index) => index),
            (index) =>
              call("POST", "/email-otp/verify-email", {
                from: "198.51.100.50",
                body: { email: `nobody.${index}@example.org`, otp: "123456", password },
                reservation: junk,
              }),
            { concurrency: 1 },
          );

          const email = "lena.klassenkamerad@example.org";
          const { token: held } = yield* AccessCodes.reserve(code);

          const signedUp = yield* call("POST", "/sign-up/email", {
            from: "198.51.100.51",
            body: { email, password, name: "" },
            reservation: held,
          });

          const confirmed = yield* call("POST", "/email-otp/verify-email", {
            from: "198.51.100.51",
            body: { email, otp: yield* codeFor(email), password },
            reservation: held,
          });

          assert.deepStrictEqual([signedUp.status, confirmed.status], [200, 200]);
        }),
      );

      // Redeeming is free and a sign-up of a known address mails nothing, so a code gives each
      // client back three sign-ups per use: one client can't mail past the ceiling with it, nor
      // spend another client's give-backs.
      it.effect("gives each client back at most three sign-ups per use of a code", () =>
        Effect.gen(function* () {
          const known = "lena.bekannt@example.org";

          const { code } = yield* AccessCodes.mint({
            school,
            kind: "student",
            maxUses: 1,
          });

          yield* signUp(known);

          const signUps = (client: string, emails: ReadonlyArray<string>) =>
            Effect.forEach(
              emails,
              (email) =>
                Effect.gen(function* () {
                  const { token } = yield* AccessCodes.reserve(code);

                  const answer = yield* call("POST", "/sign-up/email", {
                    from: client,
                    body: { email, password, name: "" },
                    reservation: token,
                  });

                  return answer.status;
                }),
              { concurrency: 1 },
            );

          const counted = (statuses: ReadonlyArray<number>) =>
            [200, 429].map((status) => statuses.filter((each) => each === status).length);

          const from = "198.51.100.52";

          // Another client spends its own three give-backs on the known address.
          const griefer = yield* signUps(
            "198.51.100.53",
            Array.from({ length: 3 }, () => known),
          );

          // Failures fill all but one of this client's ceiling: sign-ups without a code.
          yield* Effect.forEach(
            Array.from({ length: Limits.perClient - 1 }, (_, index) => index),
            (index) =>
              call("POST", "/sign-up/email", {
                from,
                body: { email: `ohne.code.${index}@example.org`, password, name: "" },
              }),
            { concurrency: 1 },
          );

          const ownCode = yield* signUps(
            from,
            Array.from({ length: 5 }, (_, index) => `fremd.${index}@example.org`),
          );

          // Three give the last count back, the fourth keeps it, and the fifth waits.
          assert.deepStrictEqual(
            { griefer: counted(griefer), ownCode: counted(ownCode) },
            { griefer: [3, 0], ownCode: [4, 1] },
          );
        }),
      );

      it.effect(
        "asks for user verification in every passkey ceremony, and refuses one without",
        () =>
          Effect.gen(function* () {
            const resolver = yield* Ports.SessionResolver;
            const token = yield* signUp("lena.passkey@example.org");
            const authenticator = yield* VirtualAuthenticator.make;

            const offered = yield* call("GET", "/passkey/generate-register-options", { token });
            const registration = yield* decodeRegistrationOptions(offered.json);

            assert.deepStrictEqual(registration.authenticatorSelection, {
              residentKey: "required",
              userVerification: "required",
            });
            assert.strictEqual(offered.cookies, null);

            const unverified = yield* call("POST", "/passkey/verify-registration", {
              token,
              challenge: offered.challenge,
              body: { response: authenticator.create(registration, { verified: false }) },
            });

            assert.deepStrictEqual(yield* decodeCode(unverified.json), {
              code: "FAILED_TO_VERIFY_REGISTRATION",
            });

            const again = yield* call("GET", "/passkey/generate-register-options", { token });

            const registered = yield* call("POST", "/passkey/verify-registration", {
              token,
              challenge: again.challenge,
              body: {
                response: authenticator.create(yield* decodeChallenge(again.json), {
                  verified: true,
                }),
              },
            });

            assert.strictEqual(registered.status, 200);

            const asked = yield* call("GET", "/passkey/generate-authenticate-options");
            const authentication = yield* decodeAuthenticationOptions(asked.json);

            assert.strictEqual(authentication.userVerification, "required");

            const refused = yield* call("POST", "/passkey/verify-authentication", {
              challenge: asked.challenge,
              body: { response: yield* authenticator.get(authentication, { verified: false }) },
            });

            assert.deepStrictEqual(yield* decodeCode(refused.json), {
              code: "AUTHENTICATION_FAILED",
            });

            // A page on another site can't finish a ceremony, even with the challenge.
            const foreign = yield* call("GET", "/passkey/generate-authenticate-options");

            const forged = yield* call("POST", "/passkey/verify-authentication", {
              challenge: foreign.challenge,
              origin: "https://elsewhere.example",
              body: {
                response: yield* authenticator.get(yield* decodeChallenge(foreign.json), {
                  verified: true,
                }),
              },
            });

            assert.strictEqual(forged.status, 403);

            // Native apps send no Origin at all.
            const next = yield* call("GET", "/passkey/generate-authenticate-options");

            const signedIn = yield* call("POST", "/passkey/verify-authentication", {
              challenge: next.challenge,
              origin: null,
              body: {
                response: yield* authenticator.get(yield* decodeChallenge(next.json), {
                  verified: true,
                }),
              },
            });

            assert.strictEqual(signedIn.status, 200);
            assert.strictEqual(signedIn.cookies, null);

            const accountOf = (found: Option.Option<Ports.ResolvedSession>) =>
              Option.map(found, ({ accountId }) => accountId);

            assert.deepStrictEqual(
              accountOf(yield* resolver.resolve(bearer(signedIn.token ?? ""))),
              accountOf(yield* resolver.resolve(bearer(token))),
            );
          }),
      );
      // The app on a public computer asks for this, so the passkey can't stay on that computer.
      it.effect("offers a passkey on another device, a phone or a security key, when asked", () =>
        Effect.gen(function* () {
          const token = yield* signUp("lena.elsewhere@example.org");

          const offered = yield* call(
            "GET",
            "/passkey/generate-register-options?authenticatorAttachment=cross-platform",
            { token },
          );

          assert.deepStrictEqual(
            (yield* decodeRegistrationOptions(offered.json)).authenticatorSelection,
            {
              authenticatorAttachment: "cross-platform",
              residentKey: "required",
              userVerification: "required",
            },
          );
        }),
      );
      it.effect(
        "adds a passkey only within ten minutes of a sign-in, and a new passkey signs nobody in",
        () =>
          Effect.gen(function* () {
            const resolver = yield* Ports.SessionResolver;
            const sql = yield* SqlClient.SqlClient;
            const token = yield* signUp("lena.recent@example.org");
            const authenticator = yield* VirtualAuthenticator.make;
            const session = yield* resolver.resolve(bearer(token));

            const sessionId = Option.match(session, {
              onNone: () => "",
              onSome: (s) => s.sessionId,
            });

            const signedInAgo = (minutes: number) => sql`
              update auth_session set "createdAt" = now() - make_interval(mins => ${minutes})
              where id = ${sessionId}
            `;

            yield* signedInAgo(11);
            const stale = yield* call("GET", "/passkey/generate-register-options", { token });
            yield* signedInAgo(9);
            const offered = yield* call("GET", "/passkey/generate-register-options", { token });

            const registered = yield* call("POST", "/passkey/verify-registration", {
              token,
              challenge: offered.challenge,
              body: {
                createSession: true,
                response: authenticator.create(yield* decodeChallenge(offered.json), {
                  verified: true,
                }),
              },
            });

            const [sessions] = yield* sql<{ readonly count: number }>`
              select count(*)::int as count from auth_session s
              join auth_user u on u.id = s."userId"
              where u.email = 'lena.recent@example.org'
            `;

            assert.deepStrictEqual(
              {
                stale: stale.status,
                registered: registered.status,
                token: registered.token,
                sessions: sessions?.count,
              },
              { stale: 403, registered: 200, token: undefined, sessions: 1 },
            );
          }),
      );
      it.effect(
        "signs up without an address with the card and a code, makes one account for a retry, and signs in with the card",
        () =>
          Effect.gen(function* () {
            const code = yield* freshCode;
            const login = loginOf(1);
            const none = yield* call("POST", Accounts.cardSignUpPath, { body: { login } });

            const forged = yield* call("POST", Accounts.cardSignUpPath, {
              body: { login },
              reservation: "a reservation this server never gave out",
            });

            const reservation = yield* code.reserve;

            const created = yield* call("POST", Accounts.cardSignUpPath, {
              body: { login },
              reservation,
            });

            // A retry after a lost answer finds its account, though the reservation is spent.
            const again = yield* call("POST", Accounts.cardSignUpPath, {
              body: { login },
              reservation,
            });

            // The app one release back sends a card it found staged on a shared device with the
            // next student's reservation, fresh or taken by a sign-up that never finished. That
            // student's use stays theirs.
            const theirs = yield* code.reserve;
            const unfinished = yield* code.reserve;
            yield* AccessCodes.takeUse(unfinished);

            const elsewhere = yield* call("POST", Accounts.cardSignUpPath, {
              body: { login },
              reservation: theirs,
            });

            const taken = yield* call("POST", Accounts.cardSignUpPath, {
              body: { login },
              reservation: unfinished,
            });

            const bare = yield* call("POST", Accounts.cardSignUpPath, { body: { login } });

            const signedIn = yield* call("POST", Accounts.cardSignInPath, { body: { login } });

            const wrong = yield* call("POST", Accounts.cardSignInPath, {
              body: { login: loginOf(2) },
            });

            const other = yield* call("POST", Accounts.cardSignInPath, {
              body: { login: loginOf(3) },
            });

            const account = yield* accountOf(created.token);

            assert.deepStrictEqual(
              {
                refused: [none.status, yield* decodeCode(none.json), forged.status],
                created: [created.status, created.cookies, Option.isSome(account)],
                again: yield* accountOf(again.token),
                elsewhere: [
                  elsewhere.status,
                  yield* decodeCode(elsewhere.json),
                  taken.status,
                  bare.status,
                  yield* AccessCodes.usable(theirs),
                ],
                signedIn: yield* accountOf(signedIn.token),
                wrong: [wrong.status, yield* decodeCode(wrong.json), wrong.text === other.text],
                kept: yield* kept(account),
                uses: yield* code.uses,
              },
              {
                refused: [400, { code: Access.reservationRefused }, 400],
                created: [200, null, true],
                again: account,
                elsewhere: [400, { code: Access.reservationRefused }, 400, 400, true],
                signedIn: account,
                wrong: [401, { code: Accounts.unknownCard }, true],
                kept: { placeholder: true, name: "", schools: 1 },
                uses: 2,
              },
            );
          }),
      );
      // `CardLogins.replace` reads it. The sign-ins share the card's row, so a note written while they
      // hold it would leave each waiting for the others.
      it.effect("notes that a card signed in, also when several do at once", () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const { account } = yield* cardSignUp(127);

          const used = sql<{ readonly used: boolean | null }>`
            select used from auth_account where "userId" = ${account}
          `;

          const signedUp = yield* used;

          const answers = yield* Effect.forEach(
            [1, 2, 3],
            () => call("POST", Accounts.cardSignInPath, { body: { login: loginOf(127) } }),
            { concurrency: 3 },
          );

          assert.deepStrictEqual(
            { signedUp, answers: answers.map(({ status }) => status), signedIn: yield* used },
            { signedUp: [{ used: null }], answers: [200, 200, 200], signedIn: [{ used: true }] },
          );
        }),
      );
      it.effect(
        "makes no account and spends no use when a card sign-up's admission fails, and its retry signs up once",
        () =>
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const code = yield* freshCode;
            const login = loginOf(10);
            const reservation = yield* code.reserve;
            const users = sql<{ readonly count: number }>`select count(*)::int from auth_user`;
            const [before] = yield* users;

            const failed = yield* admissionsFail(
              call("POST", Accounts.cardSignUpPath, { body: { login }, reservation }),
            );

            const [after] = yield* users;

            const left = {
              owner: yield* CardLogins.owner(login),
              users: (after?.count ?? 0) - (before?.count ?? 0),
              uses: yield* code.uses,
            };

            const retried = yield* call("POST", Accounts.cardSignUpPath, {
              body: { login },
              reservation,
            });

            const account = yield* accountOf(retried.token);

            assert.deepStrictEqual(
              {
                failed: failed.status,
                left,
                retried: retried.status,
                owner: yield* CardLogins.owner(login),
                kept: yield* kept(account),
                uses: yield* code.uses,
              },
              {
                failed: 500,
                left: { owner: Option.none(), users: 0, uses: 0 },
                retried: 200,
                owner: account,
                kept: { placeholder: true, name: "", schools: 1 },
                uses: 1,
              },
            );
          }),
      );
      it.effect("answers sign-ups of one address at once alike, with one account", () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const email = "lena.zweimal@example.org";

          // A student's tabs and retries, each with its own reservation.
          const tabs = yield* Effect.forEach(Array.from({ length: 6 }), () => reservation, {
            concurrency: 1,
          });

          const answers = yield* Effect.forEach(
            tabs,
            (held) =>
              call("POST", "/sign-up/email", {
                body: { email, password, name: "" },
                reservation: held,
              }),
            { concurrency: "unbounded" },
          );

          // The address got one code, and the last tab confirms with it.
          const confirmed = yield* call("POST", "/email-otp/verify-email", {
            body: { email, otp: yield* codeFor(email), password },
            reservation: tabs.at(-1),
          });

          const [users] = yield* sql<{ readonly count: number }>`
            select count(*)::int as count from auth_user where email = ${email}
          `;

          assert.deepStrictEqual(
            {
              answers: answers.map(sameForEveryAddress),
              accounts: users?.count,
              mails: yield* mailCount(email),
              confirmed: confirmed.status,
            },
            { answers: tabs.map(() => signedUp(email)), accounts: 1, mails: 1, confirmed: 200 },
          );
        }),
      );
      it.effect("answers a retry alike while the sign-up its client gave up on goes on", () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const email = slowAddress;
          const gaveUp = yield* reservation;
          const retried = yield* reservation;

          const answer = yield* slowAccounts(
            Effect.gen(function* () {
              const first = yield* Effect.forkChild(
                call("POST", "/sign-up/email", {
                  body: { email, password, name: "" },
                  reservation: gaveUp,
                }),
              );

              // The app gives up while Better Auth makes the account, and the student taps again.
              yield* sql<{ readonly sleeping: number }>`
                select count(*)::int as sleeping from pg_stat_activity where wait_event = 'PgSleep'
              `.pipe(Effect.repeat({ until: ([row]) => row !== undefined && row.sleeping > 0 }));
              yield* Fiber.interrupt(first);

              return yield* call("POST", "/sign-up/email", {
                body: { email, password, name: "" },
                reservation: retried,
              });
            }),
          );

          const [users] = yield* sql<{ readonly count: number }>`
            select count(*)::int as count from auth_user where email = ${email}
          `;

          assert.deepStrictEqual(
            { answer: sameForEveryAddress(answer), accounts: users?.count },
            { answer: signedUp(email), accounts: 1 },
          );
        }),
      );
      it.effect("refuses a sign-up sent as a form, which would take no turn", () =>
        Effect.gen(function* () {
          const email = "lena.formular@example.org";

          const answer = yield* call("POST", "/sign-up/email", {
            body: { email, password, name: "" },
            form: true,
            reservation: yield* reservation,
          });

          assert.deepStrictEqual(
            { status: answer.status, account: yield* userOf(email) },
            { status: 415, account: undefined },
          );
        }),
      );
      it.effect("answers a card sign-up's retry that overlaps it with the account it makes", () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const code = yield* freshCode;
          const login = loginOf(11);
          const reservation = yield* code.reserve;
          const signUp = call("POST", Accounts.cardSignUpPath, { body: { login }, reservation });

          // Holds the first sign-up after it took the use, before its account commits.
          const { release } = yield* DatabaseTesting.holding(
            sql`lock table auth_session in share mode`,
          );

          const first = yield* Effect.forkChild(signUp);
          yield* DatabaseTesting.someoneWaits;

          // The app sends the sign-up again after its first request timed out.
          const retry = yield* Effect.forkChild(signUp);
          yield* DatabaseTesting.waiting(2);
          yield* release;

          const answers = [yield* Fiber.join(first), yield* Fiber.join(retry)];

          const accounts = yield* Effect.forEach(answers, ({ token }) => accountOf(token), {
            concurrency: 1,
          });

          assert.deepStrictEqual(
            {
              statuses: answers.map(({ status }) => status),
              accounts: accounts[1],
              owner: yield* CardLogins.owner(login),
              uses: yield* code.uses,
            },
            {
              statuses: [200, 200],
              accounts: accounts[0],
              owner: accounts[0],
              uses: 1,
            },
          );
        }),
      );
      it.effect(
        "confirms nothing when a confirmation's admission fails, and the same code then admits the account",
        () =>
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const email = "lena.admission@example.org";
            const code = yield* freshCode;
            const held = yield* code.reserve;

            yield* call("POST", "/sign-up/email", {
              body: { email, password, name: "" },
              reservation: held,
            });

            const confirm = Effect.flatMap(codeFor(email), (otp) =>
              call("POST", "/email-otp/verify-email", {
                body: { email, otp, password },
                reservation: held,
              }),
            );

            const state = Effect.flatMap(
              sql<{ readonly confirmed: boolean; readonly schools: number }>`
                select u."emailVerified" as confirmed,
                  (select count(*)::int from school_access a where a.account_id = u.id) as schools
                from auth_user u where u.email = ${email}
              `,
              ([user]) => Effect.map(code.uses, (uses) => ({ ...user, uses })),
            );

            const failed = yield* admissionsFail(confirm);
            const left = yield* state;

            // The app asks after an error: only a confirmed address takes the sign-up's password.
            const signedIn = yield* call("POST", "/sign-in/email", { body: { email, password } });
            const retried = yield* confirm;

            assert.deepStrictEqual(
              {
                failed: failed.status,
                left,
                signedIn: signedIn.status,
                retried: retried.status,
                admitted: yield* state,
              },
              {
                failed: 500,
                left: { confirmed: false, schools: 0, uses: 0 },
                signedIn: 401,
                retried: 200,
                admitted: { confirmed: true, schools: 1, uses: 1 },
              },
            );
          }),
      );
      it.effect(
        "admits a passkey sign-up whose admission failed on the admissions job's next run",
        () =>
          Effect.gen(function* () {
            const code = yield* freshCode;
            const reservation = yield* code.reserve;
            const { registered } = yield* admissionsFail(passkeySignUp(reservation));
            const account = yield* accountOf(registered.token);
            const left = { schools: (yield* kept(account)).schools, uses: yield* code.uses };

            yield* Effect.provide(AccessCodes.admitPending, SyncServer.writers(Studienbuch.schema));

            assert.deepStrictEqual(
              {
                registered: registered.status,
                signedIn: Option.isSome(account),
                left,
                kept: yield* kept(account),
                uses: yield* code.uses,
              },
              {
                registered: 200,
                signedIn: true,
                left: { schools: 0, uses: 1 },
                kept: { placeholder: true, name: "", schools: 1 },
                uses: 1,
              },
            );
          }),
      );
      it.effect("makes one account of a code's last use, however many sign-ups race for it", () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const minted = yield* AccessCodes.mint({ school, kind: "student", maxUses: 1 });
          const logins = Array.from({ length: 6 }, (_, index) => loginOf(20 + index));

          const reservations = yield* Effect.forEach(
            logins,
            () => Effect.map(AccessCodes.reserve(minted.code), ({ token }) => token),
            { concurrency: 1 },
          );

          const answers = yield* Effect.forEach(
            logins,
            (login, index) =>
              call("POST", Accounts.cardSignUpPath, {
                body: { login },
                reservation: reservations[index] ?? "",
              }),
            { concurrency: "unbounded" },
          );

          const owners = yield* Effect.forEach(logins, CardLogins.owner, { concurrency: 1 });

          const [code] = yield* sql<{ readonly uses: number }>`
            select uses from access_code where id = ${minted.id}
          `;

          assert.deepStrictEqual(
            {
              answers: answers.map((answer) => answer.status).toSorted((a, b) => a - b),
              refused: answers.every(
                (answer) =>
                  answer.status === 200 || answer.text.includes(Access.reservationRefused),
              ),
              accounts: owners.filter(Option.isSome).length,
              uses: code?.uses,
            },
            { answers: [200, 400, 400, 400, 400, 400], refused: true, accounts: 1, uses: 1 },
          );
        }),
      );
      it.effect(
        "mails nothing to an account without an address, and no email route takes its placeholder",
        () =>
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const code = yield* freshCode;

            const created = yield* call("POST", Accounts.cardSignUpPath, {
              body: { login: loginOf(4) },
              reservation: yield* code.reserve,
            });

            const id = Option.getOrElse(yield* accountOf(created.token), () => "");

            const [user] = yield* sql<{
              readonly email: string;
            }>`select email from auth_user where id = ${id}`;

            const email = user?.email ?? "";
            const held = yield* code.reserve;

            const refused = yield* Effect.forEach(
              [
                ["/sign-up/email", { email, password, name: "" }],
                ["/sign-in/email", { email, password }],
                ["/send-verification-email", { email }],
                ["/email-otp/verify-email", { email, otp: "123456", password }],
                ["/email-otp/reset-password", { email, otp: "123456", password }],
              ] as const,
              ([path, body]) =>
                Effect.flatMap(call("POST", path, { body, reservation: held }), (answer) =>
                  Effect.map(decodeCode(answer.json), ({ code }) => `${answer.status} ${code}`),
                ),
              { concurrency: 1 },
            );

            const reset = yield* call("POST", "/email-otp/request-password-reset", {
              body: { email },
            });

            // The jobs run in order; once this one mailed, the one before it is done.
            yield* signUp("lena.after.placeholder@example.org");
            yield* call("POST", "/email-otp/request-password-reset", {
              body: { email: "lena.after.placeholder@example.org" },
            });
            yield* resetMailTo("lena.after.placeholder@example.org");

            assert.deepStrictEqual(
              {
                placeholder: Accounts.isPlaceholder(email),
                refused,
                reset: `${reset.status} ${reset.text}`,
                mails: yield* mailCount(email),
                // The refused email sign-up gave its reservation's sign-up back.
                untouched: yield* untouched(held),
              },
              {
                placeholder: true,
                refused: Array.from({ length: 5 }, () => "400 INVALID_EMAIL"),
                reset: `200 {"success":true}`,
                mails: 0,
                untouched: true,
              },
            );
          }),
      );
      it.effect(
        "signs up without an address with a passkey first, only with a code, and the passkey signs in",
        () =>
          Effect.gen(function* () {
            const code = yield* freshCode;
            const authenticator = yield* VirtualAuthenticator.make;
            const signedOut = yield* call("GET", "/passkey/generate-register-options");

            const lapsed = yield* call("GET", "/passkey/generate-register-options", {
              reservation: "a reservation this server never gave out",
            });

            const reservation = yield* code.reserve;

            const offered = yield* call("GET", "/passkey/generate-register-options", {
              reservation,
            });

            const ceremony = yield* decodeChallenge(offered.json);

            // The same ceremony without the reservation makes no account.
            const stolen = yield* call("POST", "/passkey/verify-registration", {
              challenge: offered.challenge,
              body: { response: authenticator.create(ceremony, { verified: true }) },
            });

            // A failed ceremony gives its reservation's sign-up back.
            const failing = yield* code.reserve;

            const unverifiedOffer = yield* call("GET", "/passkey/generate-register-options", {
              reservation: failing,
            });

            const unverified = yield* call("POST", "/passkey/verify-registration", {
              reservation: failing,
              challenge: unverifiedOffer.challenge,
              body: {
                response: authenticator.create(yield* decodeChallenge(unverifiedOffer.json), {
                  verified: false,
                }),
              },
            });

            const { registered, authenticator: phone } = yield* passkeySignUp(reservation);
            const account = yield* accountOf(registered.token);
            const asked = yield* call("GET", "/passkey/generate-authenticate-options");

            const signedIn = yield* call("POST", "/passkey/verify-authentication", {
              challenge: asked.challenge,
              body: {
                response: yield* phone.get(yield* decodeChallenge(asked.json), { verified: true }),
              },
            });

            assert.deepStrictEqual(
              {
                signedOut: signedOut.status,
                lapsed: [lapsed.status, yield* decodeCode(lapsed.json)],
                name: (yield* decodeUserName(offered.json)).user.name,
                stolen: stolen.status,
                unverified: yield* decodeCode(unverified.json),
                untouched: yield* untouched(failing),
                registered: [registered.status, registered.cookies, Option.isSome(account)],
                signedIn: yield* accountOf(signedIn.token),
                kept: yield* kept(account),
                uses: yield* code.uses,
              },
              {
                signedOut: 401,
                lapsed: [400, { code: Access.reservationRefused }],
                name: "Studienbuch",
                stolen: 401,
                unverified: { code: "FAILED_TO_VERIFY_REGISTRATION" },
                untouched: true,
                registered: [200, null, true],
                signedIn: account,
                kept: { placeholder: true, name: "", schools: 1 },
                uses: 1,
              },
            );
          }),
      );
      it.effect(
        "adds a passkey to an account without an address within ten minutes of a sign-in, named for the keychain",
        () =>
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const code = yield* freshCode;

            const created = yield* call("POST", Accounts.cardSignUpPath, {
              body: { login: loginOf(5) },
              reservation: yield* code.reserve,
            });

            const token = created.token ?? "";
            const offered = yield* call("GET", "/passkey/generate-register-options", { token });
            const authenticator = yield* VirtualAuthenticator.make;

            yield* sql`
              update auth_session set "createdAt" = now() - interval '11 minutes'
              where token = ${token.split(".")[0] ?? ""}
            `;

            // Signed in, a reservation changes nothing: the request adds to its own account.
            const stale = yield* call("POST", "/passkey/verify-registration", {
              token,
              reservation: yield* code.reserve,
              challenge: offered.challenge,
              body: {
                response: authenticator.create(yield* decodeChallenge(offered.json), {
                  verified: true,
                }),
              },
            });

            const [passkeys] = yield* sql<{ readonly count: number }>`
              select count(*)::int as count from auth_passkey p join auth_session s on s."userId" = p."userId"
              where s.token = ${token.split(".")[0] ?? ""}
            `;

            assert.deepStrictEqual(
              {
                user: (yield* decodeUserName(offered.json)).user,
                stale: [stale.status, yield* decodeCode(stale.json)],
                passkeys: passkeys?.count,
                uses: yield* code.uses,
              },
              {
                user: { name: "Studienbuch", displayName: "Studienbuch" },
                stale: [403, { code: "SESSION_NOT_FRESH" }],
                passkeys: 0,
                uses: 1,
              },
            );
          }),
      );
      it.effect(
        "adds an address with its password to a card account, whose card, passkeys, sessions and keys stay",
        () =>
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const email = "nachgetragen@example.org";
            const { token, account } = yield* cardSignUp(60);
            yield* addPasskey(token);
            yield* call("POST", Accounts.cardSignInPath, { body: { login: loginOf(60) } });
            yield* sql`insert into account_key (account_id, generation, record) values (${account}, 0, '{}')`;
            const before = yield* standing(account);

            // Better Auth's own write after the account's lock could undo another device's change.
            yield* sql`create table address_write (email text)`;
            yield* sql.unsafe(`
              create function note_address() returns trigger language plpgsql
              as $$ begin insert into address_write values (new.email); return new; end $$
            `);
            yield* sql`
              create trigger note_address after update on auth_user
              for each row execute function note_address()
            `;

            const requested = yield* requestAddress(token, "Nachgetragen@Example.org");
            const waiting = yield* standing(account);

            const confirmed = yield* call("POST", Accounts.confirmAddressPath, {
              token,
              body: { newEmail: "Nachgetragen@Example.org", otp: yield* codeFor(email), password },
            });

            const writes = yield* sql<{ readonly email: string }>`select email from address_write`;
            yield* sql`drop function note_address() cascade`;
            const after = yield* standing(account);
            const warned = yield* InactiveAccounts.standingOf(account);

            const ways = yield* signIns({
              card: yield* call("POST", Accounts.cardSignInPath, { body: { login: loginOf(60) } }),
              password: yield* call("POST", "/sign-in/email", { body: { email, password } }),
            });

            // The address recovers the login: a reset sets its one password and signs out everywhere.
            yield* call("POST", "/email-otp/request-password-reset", { body: { email } });

            const reset = yield* call("POST", "/email-otp/reset-password", {
              body: { email, otp: yield* resetCodeFor(email), password: "nach-dem-reset-1" },
            });

            // It goes out in the background.
            yield* changedMailTo(email);

            assert.deepStrictEqual(
              {
                requested: requested.text,
                waiting,
                confirmed: confirmed.text,
                writes: writes.map((write) => write.email),
                after,
                warned: Option.flatMap(warned, (each) => each.email),
                ways,
                mails: yield* subjectsTo(email),
                reset: reset.status,
                afterReset: yield* standing(account),
              },
              {
                requested: '{"success":true}',
                waiting: before,
                confirmed: '{"success":true}',
                writes: [email],
                after: {
                  email,
                  verified: true,
                  logins: ["credential", "recovery-code"],
                  sessions: 2,
                  passkeys: 1,
                  keys: 1,
                  renewalDue: false,
                },
                warned: Option.some(email),
                ways: [
                  ["card", 200, null, true],
                  ["password", 200, null, true],
                ],
                mails: [
                  "<code> ist dein Code für Studienbuch",
                  "<code> ist dein Code für ein neues Passwort",
                  "Dein Passwort wurde geändert",
                ],
                reset: 200,
                afterReset: {
                  email,
                  verified: true,
                  logins: ["credential", "recovery-code"],
                  sessions: 0,
                  passkeys: 1,
                  keys: 1,
                  renewalDue: true,
                },
              },
            );
          }),
      );

      it.effect(
        "mails no code for a stale sign-in, a demo account or no address, and the retry after a fresh one gets its code",
        () =>
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const email = "abgelaufen@example.org";
            const { token } = yield* cardSignUp(61);
            const demo = yield* cardSignUp(62);
            yield* sql`insert into demo_account (account_id, persona) values (${demo.account}, 'address-test')`;

            yield* signedInAgo(token, 11);
            const stale = yield* requestAddress(token, email);
            const staleRemoval = yield* removeAddress(token, email);
            yield* signedInAgo(token, 0);

            const refused = {
              signedOut: yield* requestAddress("no-token", email),
              stale,
              demo: yield* requestAddress(demo.token, email),
              demoRemoval: yield* removeAddress(demo.token, email),
              malformed: yield* requestAddress(token, "keine-adresse"),
              // Better Auth takes no umlaut, and its refusal doesn't start the cooldown either.
              umlaut: yield* requestAddress(token, "jürgen@example.org"),
              umlautAgain: yield* requestAddress(token, "jürgen@example.org"),
              placeholder: yield* requestAddress(token, "x@konto.placeholder.invalid"),
            };

            const mailed = yield* mailCount(email);
            const retried = yield* requestAddress(token, email);

            assert.deepStrictEqual(
              {
                refused: Object.entries(refused).map(([why, answer]) => [why, refusal(answer)]),
                // It has no address to take off, so nothing asks for a fresh sign-in.
                staleRemoval: staleRemoval.status,
                mailed,
                retried: [retried.status, yield* mailCount(email)],
              },
              {
                refused: [
                  ["signedOut", "401 UNAUTHORIZED"],
                  ["stale", "403 SESSION_NOT_FRESH"],
                  ["demo", "403 DEMO_ACCOUNT"],
                  ["demoRemoval", "403 DEMO_ACCOUNT"],
                  ["malformed", "400 INVALID_EMAIL"],
                  ["umlaut", "400 INVALID_EMAIL"],
                  ["umlautAgain", "400 INVALID_EMAIL"],
                  ["placeholder", "400 INVALID_EMAIL"],
                ],
                staleRemoval: 200,
                mailed: 0,
                retried: [200, 1],
              },
            );
          }),
      );

      it.effect(
        "answers a wrong code for an address as a sign-up's, and a password that won't do leaves the code",
        () =>
          Effect.gen(function* () {
            const email = "vertippt@example.org";
            const { token, account } = yield* cardSignUp(63);
            yield* requestAddress(token, email);
            const code = yield* codeFor(email);

            const confirm = (otp: string, sent: { readonly password?: string }) =>
              call("POST", Accounts.confirmAddressPath, {
                token,
                body: { newEmail: email, otp, ...sent },
              });

            const signUps = yield* call("POST", "/email-otp/verify-email", {
              body: { email: "niemand@example.org", otp: code, password },
            });

            const wrong = yield* confirm(wrongCode(code), { password });
            const without = yield* confirm(code, {});
            const short = yield* confirm(code, { password: "kurz" });
            const unchanged = yield* standing(account);
            const right = yield* confirm(code, { password });
            const again = yield* confirm(code, { password });

            assert.deepStrictEqual(
              {
                wrong: yield* outcomes([wrong]),
                without: refusal(without),
                short: refusal(short),
                unchanged: [unchanged.email, unchanged.logins],
                right: right.status,
                // The answer was lost, and the device sends the code again.
                again: again.status,
              },
              {
                wrong: yield* outcomes([signUps]),
                without: "400 PASSWORD_REQUIRED",
                short: "400 PASSWORD_TOO_SHORT",
                unchanged: ["none", ["recovery-code"]],
                right: 200,
                again: 200,
              },
            );
          }),
      );

      // Better Auth keeps a change's code under `<current>-<new>`, which both pairs here spell alike.
      it.effect("takes a code only for the account and the address it was mailed to", () =>
        Effect.gen(function* () {
          const one = yield* signUp("mia@bar.example");
          const other = yield* signUp("mia@bar.example-evil.example");
          const mailed = "evil.example-noah@post.example";
          yield* requestAddress(one, mailed);

          const stolen = yield* call("POST", Accounts.confirmAddressPath, {
            token: other,
            body: { newEmail: "noah@post.example", otp: yield* codeFor(mailed) },
          });

          assert.deepStrictEqual(
            [refusal(stolen), (yield* userOf("noah@post.example"))?.id],
            ["400 INVALID_OTP", undefined],
          );
        }),
      );

      it.effect(
        "answers for an address with an account as for any other, and mails its owner a notice without a code",
        () =>
          Effect.gen(function* () {
            const taken = "schon.da@example.org";
            const free = "noch.frei@example.org";
            yield* signUp(taken);
            const { token, account } = yield* cardSignUp(64);

            const answers = [
              yield* requestAddress(token, taken),
              yield* requestAddress(token, free),
              // Within the cooldown both answer alike too, and mail nothing more.
              yield* requestAddress(token, taken),
              yield* requestAddress(token, free),
            ];

            const guessed = yield* call("POST", Accounts.confirmAddressPath, {
              token,
              body: { newEmail: taken, otp: "000000", password },
            });

            assert.deepStrictEqual(
              {
                answers: yield* outcomes(answers),
                guessed: refusal(guessed),
                taken: yield* subjectsTo(taken),
                free: yield* subjectsTo(free),
                address: (yield* standing(account)).email,
              },
              {
                answers: Array(4).fill('200 {"success":true}'),
                guessed: "400 INVALID_OTP",
                taken: [
                  "<code> ist dein Code für Studienbuch",
                  "Deine E-Mail-Adresse bei Studienbuch",
                ],
                free: ["<code> ist dein Code für Studienbuch"],
                address: "none",
              },
            );
          }),
      );

      it.effect("mails at most five codes an hour for one account, whatever the addresses", () =>
        Effect.gen(function* () {
          const { token } = yield* cardSignUp(65);
          const addresses = [1, 2, 3, 4, 5, 6].map((each) => `viele.${each}@example.org`);

          const answers = yield* Effect.forEach(
            addresses,
            (address) => Effect.map(requestAddress(token, address), refusal),
            { concurrency: 1 },
          );

          assert.deepStrictEqual(
            [answers, yield* Effect.forEach(addresses, mailCount, { concurrency: 1 })],
            [
              ["200", "200", "200", "200", "200", "429 TOO_MANY_CODES"],
              [1, 1, 1, 1, 1, 0],
            ],
          );
        }),
      );

      it.effect(
        "forgets an address nobody confirmed once its code expired, and keeps the account",
        () =>
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const email = "nie.bestaetigt@example.org";
            const { token, account } = yield* cardSignUp(66);
            const before = yield* standing(account);
            yield* requestAddress(token, email);

            const codes = sql<{ readonly expiresAt: Date }>`
              select "expiresAt" from auth_verification where strpos(identifier, ${email}) > 0
            `;

            const kept = Effect.map(codes, (rows) => rows.length);
            const [code] = yield* codes;
            assert.isDefined(code);
            const expiry = DateTime.fromDateUnsafe(code.expiresAt);
            yield* Expiry.sweep(DateTime.subtract(expiry, { minutes: 1 }));
            const waiting = yield* kept;
            yield* Expiry.sweep(DateTime.add(expiry, { minutes: 1 }));

            assert.deepStrictEqual(
              [waiting, yield* kept, yield* standing(account)],
              [1, 0, before],
            );
          }),
      );

      it.effect(
        "changes an address with its code alone, keeps the password and tells the old one",
        () =>
          Effect.gen(function* () {
            const old = "vorher@example.org";
            const next = "nachher@example.org";
            const token = yield* signUp(old);
            const account = (yield* userOf(old))?.id ?? "";
            const before = yield* standing(account);
            yield* requestAddress(token, next);
            // A detour to another address, and back within the cooldown, which mails nothing: the first
            // code is still the one that works.
            yield* requestAddress(token, "umweg@example.org");
            yield* requestAddress(token, next);
            const mailed = yield* mailCount(next);
            const same = yield* requestAddress(token, old);
            const confirmed = yield* confirmAddress(token, next);
            const after = yield* standing(account);

            const ways = yield* signIns({
              old: yield* call("POST", "/sign-in/email", { body: { email: old, password } }),
              next: yield* call("POST", "/sign-in/email", { body: { email: next, password } }),
            });

            assert.deepStrictEqual(
              {
                same: refusal(same),
                mailed,
                confirmed: confirmed.status,
                after,
                ways,
                old: yield* subjectsTo(old),
              },
              {
                same: "400 EMAIL_IS_THE_SAME",
                mailed: 1,
                confirmed: 200,
                after: { ...before, email: next },
                ways: [
                  ["old", 401, "INVALID_EMAIL_OR_PASSWORD", false],
                  ["next", 200, null, true],
                ],
                old: [
                  "<code> ist dein Code für Studienbuch",
                  "Deine E-Mail-Adresse bei Studienbuch wurde geändert",
                ],
              },
            );
          }),
      );

      // The app says so under "Neuen Code schicken".
      it.effect("ends an address's code with the next one mailed to it", () =>
        Effect.gen(function* () {
          const email = "zweiter.code@example.org";
          const { token } = yield* cardSignUp(91);

          const confirmWith = (otp: string) =>
            call("POST", Accounts.confirmAddressPath, {
              token,
              body: { newEmail: email, otp, password },
            });

          yield* requestAddress(token, email);
          const first = yield* codeFor(email);

          yield* TestClock.adjust("1 minute");
          yield* requestAddress(token, email);
          const second = yield* codeFor(email);
          const older = yield* confirmWith(first);
          const newer = yield* confirmWith(second);

          assert.deepStrictEqual(
            [yield* mailCount(email), refusal(older), newer.status],
            [2, "400 INVALID_OTP", 200],
          );
        }),
      );

      it.effect(
        "takes an address off with its password and its codes, but never the last way in",
        () =>
          Effect.gen(function* () {
            const email = "geht.wieder@example.org";
            const token = yield* signUp(email);
            const account = (yield* userOf(email))?.id ?? "";
            const last = yield* removeAddress(token, email);
            yield* addPasskey(token);
            const before = yield* standing(account);
            yield* call("POST", "/email-otp/request-password-reset", { body: { email } });
            const code = yield* resetCodeFor(email);
            yield* requestAddress(token, "doch.nicht@example.org");

            yield* signedInAgo(token, 11);
            const stale = yield* removeAddress(token, email);
            yield* signedInAgo(token, 0);
            const removed = yield* removeAddress(token, email);
            // The answer was lost, and the device sends it again.
            const again = yield* removeAddress(token, email);

            const reset = yield* call("POST", "/email-otp/reset-password", {
              body: { email, otp: code, password: "nach-dem-ende-1" },
            });

            const sql = yield* SqlClient.SqlClient;

            const codes = yield* sql`
              select 1 from auth_verification where strpos(identifier, ${email}) > 0
                and identifier <> ${`forget-password-otp-${email}`}
            `;

            assert.deepStrictEqual(
              {
                last: refusal(last),
                stale: refusal(stale),
                removed: yield* outcomes([removed, again]),
                reset: refusal(reset),
                codes: codes.length,
                after: yield* standing(account),
                mails: (yield* subjectsTo(email)).slice(1),
              },
              {
                last: "400 LAST_WAY_IN",
                stale: "403 SESSION_NOT_FRESH",
                removed: ['200 {"success":true}', '200 {"success":true}'],
                reset: "400 INVALID_OTP",
                codes: 0,
                after: { ...before, email: "none", verified: false, logins: [] },
                mails: [
                  "<code> ist dein Code für ein neues Passwort",
                  "Deine E-Mail-Adresse bei Studienbuch wurde entfernt",
                ],
              },
            );
          }),
      );

      // The card of an email account opens the notebook and signs in nowhere (D60), and a passkey
      // without PRF output signs in and opens nothing. Without the address, such a student ends up
      // outside the account or the notebook.
      it.effect.each([
        { left: "a card that only opens", passkey: "none", card: "opens", goes: false, fill: 100 },
        {
          left: "that card and a passkey",
          passkey: "opens",
          card: "opens",
          goes: false,
          fill: 104,
        },
        {
          left: "a passkey that only signs in",
          passkey: "signs in",
          card: "none",
          goes: false,
          fill: 108,
        },
        { left: "nothing but the devices", passkey: "none", card: "none", goes: false, fill: 112 },
        { left: "a passkey that opens too", passkey: "opens", card: "none", goes: true, fill: 116 },
        // Nobody may have the code of a card the student hasn't confirmed.
        { left: "a card nobody confirmed", passkey: "none", card: "waits", goes: false, fill: 130 },
        {
          left: "a card that signs in, beside a newer one nobody confirmed",
          passkey: "none",
          card: "signs in, and one waits",
          goes: true,
          fill: 134,
        },
      ])(
        "an address goes only if account and notebook stay in reach: $left",
        ({ passkey, card, goes, fill }) =>
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const email = `rest.${fill}@example.org`;
            const token = yield* signUp(email);
            const account = (yield* userOf(email))?.id ?? "";

            const [session] = yield* sql<{ readonly id: string }>`
            select id from auth_session where "userId" = ${account}
          `;

            const id = session?.id ?? "";
            const first = yield* KeyStoreTesting.firstDevice(account, fill);

            yield* sql.withTransaction(
              KeyStore.publishFirst(
                account,
                first.record,
                Option.some({ wrapper: first.device, session: id }),
              ),
            );

            if (passkey !== "none") yield* addPasskey(token);

            if (passkey === "opens") {
              const [row] = yield* sql<{ readonly credential: string }>`
              select "credentialID" as credential from auth_passkey where "userId" = ${account}
            `;

              const link = yield* KeyStoreTesting.passkey(
                "link",
                row?.credential ?? "",
                fill + 2,
                first.keys,
              );

              yield* KeyStore.addWrapper(account, id, link, Option.none());
            }

            const signsIn = card === "signs in, and one waits";

            if (card !== "none") {
              const wrapper = yield* KeyStoreTesting.cardFrom("card", fill + 3, first.keys);

              yield* KeyStore.newCard(account, id, wrapper, loginOf(fill + 3), {
                confirms: card !== "opens",
                signsIn,
              });
            }

            if (signsIn) {
              yield* KeyStore.confirmCard(account, id, loginOf(fill + 3));
              yield* sql`delete from key_renewal where account_id = ${account}`;
              const newer = yield* KeyStoreTesting.cardFrom("newer", fill + 2, first.keys);
              yield* KeyStore.newCard(account, id, newer, loginOf(fill + 2), { confirms: true });
            }

            const before = yield* standing(account);
            const answer = yield* removeAddress(token, email);
            const after = yield* standing(account);

            assert.deepStrictEqual(
              [refusal(answer), after.email, after.logins, (yield* subjectsTo(email)).length],
              goes
                ? ["200", "none", signsIn ? ["recovery-code"] : [], 2]
                : ["400 NEW_CARD_FIRST", before.email, before.logins, 1],
            );
          }).pipe(Effect.provide(CryptoSuite.layer)),
      );

      it.effect(
        "a late retry of a removal leaves an address added since, and its code, alone",
        () =>
          Effect.gen(function* () {
            const old = "schon.weg@example.org";
            const next = "gerade.neu@example.org";
            const { token, account } = yield* cardSignUp(72);
            yield* addAddress(token, old);
            yield* removeAddress(token, old);
            yield* requestAddress(token, next);
            const waiting = yield* removeAddress(token, old);
            const confirmed = yield* confirmAddress(token, next, { password });
            const late = yield* removeAddress(token, old);
            const after = yield* standing(account);

            assert.deepStrictEqual(
              [[waiting, confirmed, late].map(refusal), after.email, after.logins],
              [["200", "200", "200"], next, ["credential", "recovery-code"]],
            );
          }),
      );

      it.effect(
        "keeps an address whose notice can't go out, and takes one off that takes no mail",
        () =>
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;

            const answers = yield* Effect.forEach(
              ["spaeter@relay-aus.example", "tot@keine-post.example"],
              (email, index) =>
                Effect.gen(function* () {
                  const { token, account } = yield* cardSignUp(67 + index);
                  yield* addAddress(token, email);
                  const changed = `neu.${index}@example.org`;
                  yield* requestAddress(token, changed);
                  const change = yield* confirmAddress(token, changed);
                  const afterChange = (yield* standing(account)).email;
                  // The code is still good for a second try.
                  const retried = yield* confirmAddress(token, changed);
                  const afterRetry = (yield* standing(account)).email;
                  const removal = yield* removeAddress(token, afterRetry);

                  return [
                    refusal(change),
                    afterChange,
                    refusal(retried),
                    refusal(removal),
                    (yield* standing(account)).logins,
                    // What a restore repeats: each address that left, and none that stayed.
                    (yield* sql`
                      select 1 from listed_deletion
                      where entry = jsonb_build_object('_tag', 'Address', 'account', ${account}::text)
                    `).length,
                  ];
                }),
              { concurrency: 1 },
            );

            assert.deepStrictEqual(answers, [
              [
                "503 NOTICE_NOT_SENT",
                "spaeter@relay-aus.example",
                "503 NOTICE_NOT_SENT",
                "503 NOTICE_NOT_SENT",
                ["credential", "recovery-code"],
                0,
              ],
              ["200", "neu.1@example.org", "200", "200", ["recovery-code"], 2],
            ]);
          }),
      );

      // Better Auth's reset takes its code's row and then the login's. A removal that took them the
      // other way round would deadlock with it.
      it.effect("a removal waits for a reset that has its code, and then needs a new sign-in", () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const email = "gleichzeitig@example.org";
          const { token, account } = yield* cardSignUp(69);
          yield* addAddress(token, email);
          yield* call("POST", "/email-otp/request-password-reset", { body: { email } });
          const otp = yield* resetCodeFor(email);

          const [reset, removal] = yield* DatabaseTesting.behind(
            sql`
              select 1 from auth_verification
              where identifier = ${`forget-password-otp-${email}`} for update
            `,
            Effect.map(
              call("POST", "/email-otp/reset-password", {
                body: { email, otp, password: "vom-reset-gesetzt" },
              }),
              refusal,
            ),
            Effect.map(removeAddress(token, email), refusal),
          );

          const after = yield* standing(account);

          assert.deepStrictEqual(
            [reset, removal, after.email, after.logins],
            [
              Exit.succeed("200"),
              Exit.succeed("403 SESSION_NOT_FRESH"),
              email,
              ["credential", "recovery-code"],
            ],
          );
        }),
      );

      it.effect("a code loses to another device that changed the address first", () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const email = "zu.spaet@example.org";
          const { token, account } = yield* cardSignUp(70);
          yield* requestAddress(token, email);

          const { release } = yield* DatabaseTesting.holding(
            Effect.andThen(
              AccountLock.hold(account, "update"),
              sql`
                update auth_user set email = 'zuerst@example.org', "emailVerified" = true
                where id = ${account}
              `,
            ),
          );

          const confirming = yield* Effect.forkChild(confirmAddress(token, email, { password }));
          yield* lockWaiters(1);
          yield* release;
          const late = yield* Fiber.join(confirming);
          const after = yield* standing(account);

          assert.deepStrictEqual(
            [refusal(late), after.email, after.logins],
            ["400 INVALID_OTP", "zuerst@example.org", ["recovery-code"]],
          );
        }),
      );

      it.effect(
        "an address another account took meanwhile is refused, and its code has a try less",
        () =>
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const email = "umkaempft@example.org";
            const { token, account } = yield* cardSignUp(71);
            yield* requestAddress(token, email);

            const { release } = yield* DatabaseTesting.holding(sql`
            insert into auth_user (id, name, email, "emailVerified")
            values ('address-rival', '', ${email}, true)
          `);

            const confirming = yield* Effect.forkChild(confirmAddress(token, email, { password }));
            yield* lockWaiters(1);
            yield* release;
            const raced = yield* Fiber.join(confirming);

            const codes = yield* sql<{ readonly tries: string }>`
            select split_part(value, ':', 2) as tries from auth_verification
            where strpos(identifier, ${email}) > 0
          `;

            // The rival is there before Better Auth looks this time, which it answers itself.
            const late = yield* confirmAddress(token, email, { password });
            const after = yield* standing(account);

            assert.deepStrictEqual(
              [refusal(raced), codes, refusal(late), after.email, after.logins],
              [
                "400 EMAIL_ALREADY_IN_USE",
                [{ tries: "1" }],
                "400 EMAIL_ALREADY_IN_USE",
                "none",
                ["recovery-code"],
              ],
            );
          }),
      );

      // Logins, passkeys and other devices' sessions go only through `WaysIn.remove` and
      // `AccountAddress`, which count the last way in under the account's lock (ADR 0043).
      it.effect("deletes no login or passkey and ends no other session through Better Auth", () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const resolver = yield* Ports.SessionResolver;
          const code = yield* freshCode;
          const { registered } = yield* passkeySignUp(yield* code.reserve);
          const token = registered.token ?? "";
          const account = Option.getOrElse(yield* accountOf(token), () => "");
          // A card that signs in, so deleting the passkey wouldn't leave the account without one.
          yield* sql.withTransaction(CardLogins.replace(account, loginOf(9), ""));
          yield* addAddress(token, "zwei.logins@example.org");

          const logins = yield* sql<{ readonly id: string }>`
            select id from auth_account where "userId" = ${account}
          `;

          const [passkey] = yield* sql<{ readonly id: string }>`
            select id from auth_passkey where "userId" = ${account}
          `;

          const answers = yield* Effect.forEach(
            [
              call("POST", "/passkey/delete-passkey", { token, body: { id: passkey?.id } }),
              call("POST", "/revoke-session", { token, body: { token: "other" } }),
              call("POST", "/revoke-sessions", { token, body: {} }),
              call("POST", "/revoke-other-sessions", { token, body: {} }),
              ...logins.map(({ id }) =>
                call("POST", "/unlink-account", { token, body: { accountId: id } }),
              ),
            ],
            (answer) => Effect.map(answer, ({ status }) => status),
            { concurrency: 1 },
          );

          const [left] = yield* sql<{ readonly count: number }>`
            select count(*)::int as count from auth_passkey where "userId" = ${account}
          `;

          assert.deepStrictEqual(
            {
              answers,
              passkeys: left?.count,
              logins: (yield* standing(account)).logins,
              signedIn: Option.isSome(yield* resolver.resolve(bearer(token))),
            },
            {
              answers: [404, 404, 404, 404, 404, 404],
              passkeys: 1,
              logins: ["credential", "recovery-code"],
              signedIn: true,
            },
          );
        }),
      );
    });

    // Beta hashes passwords as production does.
    it.layer(server("beta", {}, Effect.void, {}))((it) => {
      it.effect("signs in with a password stored before, and refuses a wrong one", () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const email = "lena.stored@example.org";

          // `password` as Better Auth 1.7's scrypt stored it, so a change of parameters fails here.
          const stored =
            "946867e1e5360a75d69d36dbfcebaecf:8095cf7a98b09e67894cce101ba02b8de07dc1a321387071b9c542b627817316c2d5c18a18d9fecf335b22ad2c25374779fae152ee7bd6c3d20e8e8fdd80c299";

          yield* sql`
            insert into auth_user (id, name, email, "emailVerified")
            values ('lena-stored', '', ${email}, true)
          `;
          yield* sql`
            insert into auth_account (id, "accountId", "providerId", "userId", password)
            values ('lena-stored-credential', 'lena-stored', 'credential', 'lena-stored', ${stored})
          `;

          const right = yield* call("POST", "/sign-in/email", { body: { email, password } });

          const wrong = yield* call("POST", "/sign-in/email", {
            body: { email, password: `${password}x` },
          });

          assert.deepStrictEqual([right.status, wrong.status], [200, 401]);
        }),
      );

      it.effect("refuses a sign-up without a school's access code, as everywhere", () =>
        Effect.gen(function* () {
          const created = yield* call("POST", "/sign-up/email", {
            body: { email: "lena@example.org", password, name: "" },
          });

          const forged = yield* call("POST", "/sign-up/email", {
            body: { email: "lena@example.org", password, name: "" },
            reservation: "a reservation this server never gave out",
          });

          assert.deepStrictEqual(
            [created.status, yield* decodeCode(created.json), forged.status],
            [400, { code: Access.reservationRefused }, 400],
          );

          const listed = yield* Effect.flip(Mail.captured);

          assert.strictEqual(listed._tag, "Mail.NotCaptured");
        }),
      );
    });

    // Giving a client's count back reads the access code after Better Auth answered, and failing
    // to give it back mustn't turn that answer into an error the student tries again after. A
    // confirmation reads the code to admit the account, so without it nothing is confirmed.
    it.layer(server("development", {}, accessCodesGone))((it) => {
      it.effect(
        "answers a sign-up that went through though the database fails after the mail, and confirms no address it can't admit",
        () =>
          Effect.gen(function* () {
            const email = "lena.ausfall@example.org";
            const held = yield* reservation;

            const signedUp = yield* call("POST", "/sign-up/email", {
              body: { email, password, name: "" },
              reservation: held,
            });

            const confirmed = yield* call("POST", "/email-otp/verify-email", {
              body: { email, otp: yield* codeFor(email), password },
              reservation: held,
            });

            assert.deepStrictEqual(
              {
                signedUp: signedUp.status,
                confirmed: confirmed.status,
                signedIn: confirmed.token !== undefined,
              },
              { signedUp: 200, confirmed: 500, signedIn: false },
            );
          }),
      );
    });

    it.effect(
      "doesn't start with a short secret, a foreign passkey host or captured mail in beta",
      () =>
        Effect.gen(function* () {
          const failure = (environment: string, overrides: Record<string, string>) =>
            server(environment, overrides).pipe(
              Layer.build,
              Effect.scoped,
              Effect.flip,
              Effect.map((error) => ("_tag" in error ? error._tag : "untagged")),
            );

          assert.deepStrictEqual(
            [
              // An empty variable is no value to Config; an empty secret file reads as "", a weak secret.
              yield* failure("development", { AUTH_SECRET: "" }),
              yield* failure("development", { AUTH_SECRET: "x".repeat(31) }),
              yield* failure("development", { PASSKEY_RP_ID: "studienbuch.app" }),
              yield* failure("beta", { MAIL_URL: "capture:" }),
            ],
            ["ConfigError", "Auth.WeakSecret", "Auth.ForeignRpId", "Mail.CaptureNotAllowed"],
          );
        }),
    );
  });
});

interface Ceremony {
  readonly challenge: string;
}

/**
 * A platform authenticator with one P-256 key. It answers WebAuthn ceremonies for `localhost` the
 * way a phone does, with or without user verification.
 */
const VirtualAuthenticator = {
  make: Effect.gen(function* () {
    const keys = yield* Effect.promise(() =>
      crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]),
    );

    const jwk = yield* Effect.promise(() => crypto.subtle.exportKey("jwk", keys.publicKey));
    const credentialId = crypto.getRandomValues(new Uint8Array(16));
    const id = Base64Url.encode(credentialId);
    const rpIdHash = yield* sha256(new TextEncoder().encode("localhost"));

    // The COSE form of the public key: kty EC2, alg ES256, crv P-256, then x and y.
    const coseKey = concat(
      Uint8Array.of(0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20),
      decode(jwk.x),
      Uint8Array.of(0x22, 0x58, 0x20),
      decode(jwk.y),
    );

    const clientData = (type: string, { challenge }: Ceremony) =>
      new TextEncoder().encode(
        JSON.stringify({ type, challenge, origin: publicUrl, crossOrigin: false }),
      );

    // The signature counter, which a real authenticator raises with every sign-in.
    let signIns = 0;

    // User present, verified when asked, and attested credential data on registration.
    const flags = (verified: boolean, attested: boolean) =>
      0x01 | (verified ? 0x04 : 0) | (attested ? 0x40 : 0);

    return {
      create: (ceremony: Ceremony, { verified }: { readonly verified: boolean }) => {
        const authData = concat(
          rpIdHash,
          Uint8Array.of(flags(verified, true), 0, 0, 0, 0),
          new Uint8Array(16),
          Uint8Array.of(0, credentialId.length),
          credentialId,
          coseKey,
        );

        const attestationObject = concat(
          Uint8Array.of(0xa3),
          cborText("fmt"),
          cborText("none"),
          cborText("attStmt"),
          Uint8Array.of(0xa0),
          cborText("authData"),
          Uint8Array.of(0x58, authData.length),
          authData,
        );

        return {
          id,
          rawId: id,
          type: "public-key",
          authenticatorAttachment: "platform",
          clientExtensionResults: {},
          response: {
            clientDataJSON: Base64Url.encode(clientData("webauthn.create", ceremony)),
            attestationObject: Base64Url.encode(attestationObject),
            transports: ["internal"],
          },
        };
      },
      get: Effect.fnUntraced(function* (
        ceremony: Ceremony,
        { verified }: { readonly verified: boolean },
      ) {
        const authenticatorData = concat(
          rpIdHash,
          Uint8Array.of(flags(verified, false), 0, 0, 0, ++signIns),
        );

        const clientDataJSON = clientData("webauthn.get", ceremony);
        const signed = concat(authenticatorData, yield* sha256(clientDataJSON));

        const signature = yield* Effect.promise(() =>
          crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, keys.privateKey, signed),
        );

        return {
          id,
          rawId: id,
          type: "public-key",
          clientExtensionResults: {},
          response: {
            clientDataJSON: Base64Url.encode(clientDataJSON),
            authenticatorData: Base64Url.encode(authenticatorData),
            signature: Base64Url.encode(derSignature(new Uint8Array(signature))),
          },
        };
      }),
    };
  }),
};

const sha256 = (bytes: Uint8Array<ArrayBuffer>) =>
  Effect.map(
    Effect.promise(() => crypto.subtle.digest("SHA-256", bytes)),
    (digest) => new Uint8Array(digest),
  );

const concat = (...parts: ReadonlyArray<Uint8Array>) => {
  const out = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;

  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }

  return out;
};

const decode = (base64url: string | undefined) =>
  Result.getOrElse(Base64Url.decode(base64url ?? ""), () => new Uint8Array());

// A CBOR text string shorter than 24 bytes.
const cborText = (text: string) =>
  concat(Uint8Array.of(0x60 + text.length), new TextEncoder().encode(text));

// WebCrypto signs ECDSA as r and s side by side; WebAuthn carries them DER-encoded.
const derSignature = (raw: Uint8Array) => {
  const integer = (bytes: Uint8Array) => {
    const start = bytes.findIndex((byte) => byte !== 0);
    const trimmed = bytes.slice(start === -1 ? bytes.length - 1 : start);
    const padded = (trimmed[0] ?? 0) >= 0x80 ? concat(Uint8Array.of(0), trimmed) : trimmed;

    return concat(Uint8Array.of(0x02, padded.length), padded);
  };

  const body = concat(integer(raw.slice(0, 32)), integer(raw.slice(32)));

  return concat(Uint8Array.of(0x30, body.length), body);
};
