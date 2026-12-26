import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import { HttpServerTesting } from "./infra/http/HttpServerTesting.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as PgClient from "@effect/sql-pg/PgClient";
import { describe, expect, layer } from "@effect/vitest";
import { Credential } from "@schnau/webuntis-api";
import { Accounts } from "@stu/api/Accounts";
import { Access as AccessApi } from "@stu/api/Access";
import { Enrollment, School, Studienbuch } from "@stu/core";
import { CryptoSuite } from "@stu/e2ee";
import { Command } from "@stu/sync";
import { Listener, Push, SyncServer } from "@stu/sync/server";
import { MemoryBucket, Postgres18 } from "@stu/sync/testing";
import { desc, eq } from "drizzle-orm";
import * as Cause from "effect/Cause";
import * as CliCommand from "effect/cli/Command";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Cron from "effect/Cron";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";
import { AccountLookupTesting } from "./account/AccountLookupTesting.ts";
import { Deletion } from "./account/Deletion.ts";
import { Auth } from "./auth/Auth.ts";
import { AuthTesting } from "./auth/AuthTesting.ts";
import { NamedSchoolTesting } from "./import/corpus/NamedSchoolTesting.ts";
import { TinySchool } from "./import/evaluation/TinySchool.ts";
import { ImportCommand } from "./import/ImportCommand.ts";
import { ImportJob } from "./import/ImportJob.ts";
import { ImportTesting } from "./import/ImportTesting.ts";
import { AccessCodes } from "./school/AccessCodes.ts";
import { AccessCommand } from "./school/AccessCommand.ts";
import { Sync } from "./sync/Sync.ts";
import { Deployment } from "./infra/config/Deployment.ts";
import { Database } from "./infra/database/Database.ts";
import { DatabaseTesting } from "./infra/database/DatabaseTesting.ts";
import { Mail } from "./infra/mail/Mail.ts";
import { MailTables } from "./infra/mail/MailTables.ts";
import { WebUntisTesting } from "./infra/webuntis/WebUntisTesting.ts";
import { TelemetryTesting } from "./infra/telemetry/TelemetryTesting.ts";
import { KeyStore } from "./keys/KeyStore.ts";

const school = School.Id.make("benannte-schule");

/** The WebUntis account's login, named after a person as school accounts often are. */
const username = "ottokar.pfauenstein";
const webUntisPassword = "Pfauenstein-1961";

/** A student's address and display name, built from the invented teachers' names. */
const email = "quendolin.amselreuter@example.test";

/** The address the student changes to later, and one that has an account already. */
const laterEmail = "waldtraut.hagebutte@example.test";
const takenEmail = "ottokar.schlehdorn@example.test";
const displayName = "Rodewald Brombeerhag";
const password = "Brombeerhag-geheim-42";

/** The operator who records the school's AVV, named as a person signs. */
const operator = "Wiebke Haselgrund";

/** A code that names no school, as a student might mistype one. */
const wrongCode = "QXZW-7777-8888-9999";

/** A name that a modified app sends in place of ids, and nothing else sends anywhere. */
const typedName = ["Hiltrud", "Schwalbenkamp"];

/** A name it spells as an id, which reaches the database, and as a mutator's name. */
const sluggedName = ["Quirin", "Wachtelberg"];

const env = (database: string) => ({
  STUDIENBUCH_ENVIRONMENT: "development",
  DATABASE_URL: `postgresql://postgres@localhost/${database}?host=${encodeURIComponent(Postgres18.socket ?? "")}`,
  PUBLIC_URL: "http://localhost:3000",
  AUTH_SECRET: "a test secret that is long enough for Better Auth",
  PASSKEY_RP_ID: "localhost",
  MAIL_URL: "capture:",
  MAIL_FROM: "Studienbuch <studienbuch@localhost>",
  WEBUNTIS_SCHOOL_LOGIN_NAME: "erfundene-schule",
  WEBUNTIS_SERVER_URL: "https://webuntis.invalid",
  WEBUNTIS_USERNAME: username,
  WEBUNTIS_PASSWORD: webUntisPassword,
});

/**
 * The server as `serve` runs it, with its request logger, on a prepared database: auth, the sync
 * engine and the import, all under the capturing logger and tracer.
 */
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
          MemoryBucket.layer,
          CryptoSuite.layer,
        ),
      ),
    );

    return Layer.merge(HttpRouter.serve(Auth.route, { disableListenLog: true }), engine).pipe(
      Layer.provideMerge(HttpServerTesting.layer),
      Layer.provideMerge(Auth.layer({ password: AuthTesting.password, keys: KeyStore.authSteps })),
      Layer.provideMerge(Mail.layer),
      // The test and the server read one clock, from the invented school's morning.
      Layer.provideMerge(ImportTesting.clock),
      Layer.provideMerge(Database.layer),
      Layer.provideMerge(Deployment.layer),
      Layer.provideMerge(
        ConfigProvider.layer(ConfigProvider.fromEnv({ env: env(row?.name ?? "") })),
      ),
    );
  }),
).pipe(
  Layer.provideMerge(DatabaseTesting.prepared),
  Layer.provideMerge(NodeServices.layer),
  Layer.provideMerge(TelemetryTesting.layer),
);

/** The client addresses `call` sent as `x-forwarded-for`, which telemetry must not keep. */
const clientAddresses: Array<string> = [];

/** One call to Better Auth as a device makes it, from an address of its own. */
const call = Effect.fnUntraced(function* (
  path: string,
  body: Readonly<Record<string, string>>,
  sent: { readonly reservation?: string; readonly token?: string } = {},
) {
  const client = yield* HttpClient.HttpClient;
  const address = `10.${crypto.getRandomValues(new Uint8Array(3)).join(".")}`;
  clientAddresses.push(address);

  let request = HttpClientRequest.post(`${Accounts.path}${path}`, {
    headers: { "x-forwarded-for": address, origin: "http://localhost:3000" },
  });

  if (sent.reservation !== undefined) {
    request = HttpClientRequest.setHeader(request, AccessApi.reservationHeader, sent.reservation);
  }

  if (sent.token !== undefined) request = HttpClientRequest.bearerToken(request, sent.token);

  const response = yield* client.execute(HttpClientRequest.bodyJsonUnsafe(request, body));

  return { status: response.status, token: response.headers["set-auth-token"] };
});

/**
 * A browser opening `path` at `host`, as someone might who typed their address into the URL. It
 * goes through node:http, because fetch sends the URL's own host whatever the headers say.
 */
const visit = Effect.fnUntraced(function* (path: string, host = "localhost") {
  const origin = yield* HttpServer.addressFormattedWith(Effect.succeed);
  const headers = { "user-agent": `Browser (${email})`, host };

  // The browser's own spans aren't the server's, so only the server's are captured.
  const response = yield* HttpClient.HttpClient.use((client) =>
    client.execute(HttpClientRequest.get(`${origin}${path}`, { headers })),
  ).pipe(Effect.provide(NodeHttpClient.layerNodeHttp), Effect.withTracerEnabled(false));

  return response.status;
});

const codeFor = Effect.fnUntraced(function* (to: string) {
  const db = yield* Database.Drizzle;

  const [mail] = yield* db
    .select()
    .from(MailTables.capturedMail)
    .where(eq(MailTables.capturedMail.to, to))
    .orderBy(desc(MailTables.capturedMail.sentAt));

  return /\b(?<code>\d{6})\b/u.exec(mail?.text ?? "")?.groups?.code ?? "no code";
});

/** The WebUntis names of the first teacher, as an error page or a refusal might quote them. */
const [quoted = ""] = NamedSchoolTesting.names;

/**
 * Three runs over the named school: one that publishes it, one with a refused and a failing read,
 * and one whose login WebUntis refuses.
 */
const imports = Effect.gen(function* () {
  const connection = {
    school: { loginName: "erfundene-schule", serverUrl: "https://webuntis.invalid" },
    credential: Credential.Password({ username, password: Redacted.make(webUntisPassword) }),
  };

  const runOnce = (answer: WebUntisTesting.Options["answer"]) =>
    Effect.flatMap(
      WebUntisTesting.make(NamedSchoolTesting.corpus.reads, {
        asOf: ImportTesting.morning,
        answer,
      }),
      (fake) =>
        ImportJob.runOnce({
          profile: { ...TinySchool.profile, id: school, publish: true },
          run: { cron: Cron.parseUnsafe("30 5 * * *"), nightly: true, maximum: 26 },
          connection,
          transport: fake.layer,
        }),
    ).pipe(ImportTesting.at(ImportTesting.morning));

  const body = (status: number) =>
    Option.some({
      status,
      body: JSON.stringify({ errorMessage: `Kein Zugriff auf ${quoted} für ${username}` }),
      headers: { "content-type": "application/json" },
    });

  const published = yield* runOnce(() => Effect.succeedNone);

  const ran = yield* runOnce((request) =>
    Effect.succeed(
      request.name === "timetable/filter TEACHER"
        ? body(403)
        : request.name === "timetable/entries CLASS 112"
          ? body(500)
          : Option.none(),
    ),
  );

  // WebUntis answers a refused password's token request with its start page.
  const refused = yield* runOnce((request) =>
    Effect.succeed(
      request.name === "api/token/new"
        ? Option.some({ status: 302, body: `<html>${username}</html>` })
        : Option.none(),
    ),
  );

  return [published, ran, refused].map((run) => Option.map(run, ({ outcome }) => outcome));
});

/** `console <args>`, with `stdin` as its standard input. */
const cli = (args: ReadonlyArray<string>, stdin = "") =>
  CliCommand.runWith(
    CliCommand.make("console").pipe(
      CliCommand.withSubcommands([AccessCommand.command, ImportCommand.command]),
    ),
    { version: "test" },
  )(args).pipe(Effect.provide(AccountLookupTesting.onStdin(stdin)));

describe.skipIf(Postgres18.socket === null)("Telemetry", () => {
  layer(server, { excludeTestServices: true })((it) => {
    it.effect("no log line, span or command log row carries a name, an address or a code", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const outcomes = yield* imports;

        const { code } = yield* AccessCodes.mint({ school, kind: "student", maxUses: 5 });
        const reservation = yield* Effect.map(AccessCodes.reserve(code), ({ token }) => token);
        const mistyped = yield* Effect.exit(AccessCodes.reserve(wrongCode));

        const signedUp = yield* call(
          "/sign-up/email",
          { email, password, name: displayName },
          { reservation },
        );

        const confirmed = yield* call(
          "/email-otp/verify-email",
          { email, otp: yield* codeFor(email), password },
          { reservation },
        );

        const signedIn = yield* call("/sign-in/email", { email, password });
        const wrongPassword = yield* call("/sign-in/email", { email, password: `${password}x` });
        const unknown = yield* call("/sign-in/email", { email: `x${email}`, password });

        // The account changes its address, tries a taken one, and takes its address off again.
        const session = { token: signedIn.token ?? "" };

        yield* sql`
          insert into auth_user (id, name, email, "emailVerified")
          values ('address-owner', '', ${takenEmail}, true)
        `;

        const change = (newEmail: string) =>
          call(Accounts.requestAddressPath, { newEmail }, session);

        const confirmChange = (newEmail: string, otp: string) =>
          call(Accounts.confirmAddressPath, { newEmail, otp }, session);

        const address = [
          yield* change(takenEmail),
          yield* change(laterEmail),
          yield* confirmChange(laterEmail, "keiner"),
          yield* confirmChange(laterEmail, yield* codeFor(laterEmail)),
          yield* call(Accounts.removeAddressPath, { email: laterEmail }, session),
        ];

        yield* sql`
          insert into auth_account (id, "accountId", "providerId", "userId")
          select 'address-card', 'digest', 'recovery-code', id from auth_user
          where email = ${laterEmail}
        `;
        address.push(yield* call(Accounts.removeAddressPath, { email: laterEmail }, session));
        // The console's commands below name the account by its first address.
        yield* sql`
          update auth_user set email = ${email}, "emailVerified" = true
          where id = (select "userId" from auth_account where id = 'address-card')
        `;

        const typed = [
          yield* visit(`${Accounts.path}/${email}`),
          yield* visit(`/nirgends/${email}?code=${code}`, `${code.toLowerCase()}.example.test`),
        ];

        const admit = ["access", "admit", "--email", "-", "--school", school];
        yield* Effect.exit(cli(admit, email));
        yield* cli([
          "access",
          "avv",
          "record",
          "--school",
          school,
          "--signed-on",
          "2026-10-01",
          "--by",
          operator,
        ]);
        yield* cli(["access", "avv", "show", "--school", school]);
        yield* cli(admit, email);
        yield* Effect.exit(cli(admit, `x${email}`));
        yield* cli(["access", "code", "list", "--school", school]);
        yield* cli(["import", "status"]);

        // An operator pastes the code where its id belongs, which Postgres's error would quote.
        const revoke = (id: string) => Effect.exit(cli(["access", "code", "revoke", "--id", id]));
        const other = yield* AccessCodes.mint({ school, kind: "student", maxUses: 5 });
        const revoked = [(yield* revoke(code))._tag, (yield* revoke(other.id))._tag];

        const [account] = yield* sql<{ readonly id: string; readonly notebook: string }>`
          select u.id, s.id as notebook from auth_user u
          join space_member m on m.account_id = u.id
          join space s on s.id = m.space_id and s.kind = 'notebook'
          where u.email = ${email}
        `;

        const [term] = yield* sql<{ readonly id: string }>`
          select id from sync_row where space_id = ${school} and tbl = 'Term' order by id limit 1
        `;

        const [course] = yield* sql<{ readonly id: string }>`
          select id from sync_row where space_id = ${school} and tbl = 'Course' order by id limit 1
        `;

        const choice = {
          notebook: account?.notebook ?? "",
          termId: term?.id ?? "",
          gradeLevel: 11,
          courseIds: [course?.id ?? ""],
        };

        // The app's own choice, then a modified app's text in place of each id.
        const choices = [
          choice,
          { ...choice, courseIds: [...choice.courseIds, "Kurs von Hiltrud Schwalbenkamp"] },
          { ...choice, termId: "halbjahr von hiltrud", classId: "Klasse 11.2 (Hiltrud)" },
          { ...choice, notebook: "hiltrud.schwalbenkamp@example.test" },
          { ...choice, termId: "quirin-wachtelberg" },
        ];

        const pushed = yield* Push.Service.use((push) =>
          push.push(account?.id ?? "", {
            clientId: "phone",
            syncEpoch: null,
            contract: Studienbuch.schema.contract,
            commands: [
              ...choices.map((args, index) =>
                Command.Mutate.make({
                  mutationId: index + 1,
                  name: Enrollment.set.name,
                  version: Enrollment.set.version,
                  args,
                  at: DateTime.makeUnsafe(0),
                }),
              ),
              Command.Mutate.make({
                mutationId: choices.length + 1,
                name: "Quirin Wachtelberg",
                version: 1,
                args: {},
                at: DateTime.makeUnsafe(0),
              }),
            ],
          }),
        );

        // Failures logged inside values, as a caller can log them: in a failure's cause, an
        // object, an `Option`, an array and an annotation, inside a span.
        yield* Effect.logError("A nested failure", {
          failure: Option.some(new Error(displayName)),
          failures: [Cause.fail(new Error(operator))],
        }).pipe(
          Effect.andThen(
            Effect.logError(
              "A failure with a cause",
              Cause.fail(new Error("outer", { cause: { reason: new Error(username) } })),
            ),
          ),
          Effect.annotateLogs({ failure: new Error(email), reasons: [new Error(code)] }),
          Effect.withSpan("Telemetry.nested"),
        );

        const commandLog = yield* sql<{ readonly line: string }>`
          select row_to_json(c)::text as line from command_log c
        `;

        const { lines, served } = yield* TelemetryTesting.Captured;

        yield* served;
        const all = [...lines, ...commandLog.map(({ line }) => `command_log ${line}`)];

        // The test server logs every statement with its parameters, and srv-2 each error's message.
        const postgres =
          Postgres18.log === null
            ? []
            : (yield* FileSystem.FileSystem.use((files) =>
                files.readFileString(Postgres18.log ?? ""),
              )).split("\n");

        const errors = postgres.filter((line) => /\b(?:ERROR|FATAL|PANIC):/u.test(line));

        const seeded = [
          ...NamedSchoolTesting.names,
          username,
          webUntisPassword,
          email,
          laterEmail,
          takenEmail,
          displayName,
          password,
          operator,
          code,
          code.replaceAll("-", ""),
          wrongCode,
          ...clientAddresses,
          ...typedName,
          ...sluggedName,
        ];

        expect({
          outcomes,
          mistyped: mistyped._tag,
          auth: [signedUp, confirmed, signedIn, wrongPassword, unknown].map(({ status }) => status),
          address: address.map(({ status }) => status),
          typed,
          pushed: pushed.outcomes.map((outcome) =>
            outcome._tag === "Rejected" ? outcome.reason._tag : outcome._tag,
          ),
          revoked,
          leaks: TelemetryTesting.holding(all, seeded),
          journal: TelemetryTesting.holding(errors, seeded),
          // The ids are refused before the database, so not even a statement carries them.
          statements: TelemetryTesting.holding(postgres, typedName),
        }).toEqual({
          outcomes: [
            Option.some("Published"),
            Option.some("Incomplete"),
            Option.some("CredentialsRefused"),
          ],
          mistyped: "Failure",
          auth: [200, 200, 200, 401, 401],
          address: [200, 200, 400, 200, 400, 200],
          typed: [404, 404],
          pushed: [
            "Enrollment.ClassRequired",
            "Enrollment.InvalidId",
            "Enrollment.InvalidId",
            "Enrollment.InvalidId",
            "Enrollment.UnknownTerm",
            "Sync.UnknownMutator",
          ],
          revoked: ["Failure", "Success"],
          leaks: [],
          journal: [],
          statements: [],
        });

        // Every path wrote something, so the search above searched it.
        expect(
          [
            "span ImportJob.runOnce",
            "span TimetableClient.getFilter",
            "span AccessCodes.reserve",
            `attribute http.route="/api/auth/*"`,
            "span AccessCommand.admit",
            "span AccessCommand.recordAgreement",
            "span Push.process",
            "span Telemetry.nested",
          ].filter((part) => !lines.some((line) => line.includes(part))),
        ).toEqual([]);

        expect(postgres.some((line) => line.includes("insert into command_log"))).toBe(true);
      }),
    );
  });
});
