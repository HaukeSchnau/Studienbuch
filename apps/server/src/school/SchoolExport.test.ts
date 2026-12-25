import { WebUntisClient } from "@schnau/webuntis-api";
import { describe, expect, layer } from "@effect/vitest";
import { CivilTime, Course, ExportFormat, Notebook, School } from "@stu/core";
import { Postgres18 } from "@stu/sync/testing";
import * as Command from "effect/cli/Command";
import * as Crypto from "effect/Crypto";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Hex from "effect/encoding/Hex";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Sink from "effect/Sink";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stdio from "effect/Stdio";
import { unzipSync } from "fflate";
import { DemoSchool } from "../demo/DemoSchool.ts";
import { TinySchool } from "../import/evaluation/TinySchool.ts";
import { ImportRun } from "../import/ImportRun.ts";
import { ImportTesting } from "../import/ImportTesting.ts";
import { DatabaseTesting } from "../infra/database/DatabaseTesting.ts";
import { RecordedWebUntis } from "../infra/webuntis/RecordedWebUntis.ts";
import { Access } from "./Access.ts";
import { AccessCodes } from "./AccessCodes.ts";
import { ProcessingAgreement } from "./ProcessingAgreement.ts";
import { SchoolCommand } from "./SchoolCommand.ts";
import { SchoolExit } from "./SchoolExit.ts";
import { SchoolExitTesting } from "./SchoolExitTesting.ts";
import { SchoolExport } from "./SchoolExport.ts";
import { SchoolTesting } from "./SchoolTesting.ts";
import { Schools } from "./Schools.ts";

const { morning } = ImportTesting;

/** A marker in the planted sealed row's envelope and ciphertext. */
const sealedMarker = "sealed-marker-7f3a";

/**
 * The console with `args` and standard output as `terminal` says: the bytes it wrote there, and the
 * tag it failed with, if it did.
 */
const ran = (args: ReadonlyArray<string>, terminal = false) =>
  Effect.gen(function* () {
    const chunks: Array<Uint8Array> = [];

    const stdout = Sink.forEach((chunk: string | Uint8Array) =>
      Effect.sync(() => {
        chunks.push(Predicate.isUint8Array(chunk) ? chunk : new TextEncoder().encode(chunk));
      }),
    );

    const failed = yield* Command.runWith(
      Command.make("console").pipe(Command.withSubcommands([SchoolCommand.command])),
      { version: "test" },
    )(args).pipe(
      Effect.provide(
        Stdio.layerTest({
          stdout: () => stdout,
          stdoutIsTerminal: Effect.succeed(terminal),
        }),
      ),
      Effect.as(undefined),
      Effect.catch((error) => Effect.succeed(error._tag)),
    );

    return { failed, bytes: Buffer.concat(chunks) };
  });

/** `console school exit export`. */
const exported = (school: string, terminal = false) =>
  ran(["school", "exit", "export", "--school", school], terminal);

/** `console school exit export-accounts` by hauke, with `flags`. */
const exportedAccounts = (school: string, flags: ReadonlyArray<string> = [], terminal = false) =>
  ran(
    ["school", "exit", "export-accounts", "--school", school, "--by", "hauke", ...flags],
    terminal,
  );

const sha256 = (bytes: Uint8Array) =>
  Effect.flatMap(Crypto.Crypto, (crypto) => crypto.digest("SHA-256", bytes)).pipe(
    Effect.map(Hex.encode),
  );

const decodeDay = Schema.decodeEffect(CivilTime.PlainDate);

const decodeManifest = Schema.decodeUnknownEffect(Schema.fromJsonString(SchoolExport.Manifest));
const decodeCounts = Schema.decodeUnknownEffect(Schema.fromJsonString(SchoolExport.Counts));

const decodeLine = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({ id: Schema.String, data: Schema.Record(Schema.String, Schema.Json) }),
  ),
);

const text = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes);

/** The live rows of the school's School and course spaces, counted by table. */
const liveRows = (school: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly tbl: string; readonly rows: number }>`
      select r.tbl, count(*)::int as rows from sync_row r join space s on s.id = r.space_id
      where (s.id = ${school} or (s.parent_id = ${school} and s.kind = ${Course.Space.name}))
        and r.data is not null
      group by r.tbl
    `,
  ).pipe(Effect.map((rows) => new Map(rows.map(({ tbl, rows }) => [tbl, rows]))));

const kept = (school: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly sha256: string | null; readonly at: Date | null }>`
      select export_sha256 as sha256, exported_at as at from school_exit where school_id = ${school}
    `,
  ).pipe(Effect.map(([row]) => row));

/** A sealed row in `space`, as a device's write leaves it, holding {@link sealedMarker}. */
const planSealed = (space: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`
      insert into sync_row (space_id, tbl, id, version, envelope, ct)
      values (
        ${space}, 'Homework', 'homework-1',
        (select coalesce(max(version), 0) + 1 from sync_row where space_id = ${space}),
        ${JSON.stringify({ marker: sealedMarker })}::jsonb, convert_to(${sealedMarker}, 'UTF8')
      )
    `,
  );

/** A school with nothing published, as `Schools.publish` leaves it. */
const emptySchool = (school: School.Id) =>
  Schools.publish(
    {
      id: school,
      school: { name: school, timeZone: "Europe/Berlin" },
      schoolYears: {},
      terms: {},
      subjects: {},
      classes: {},
      courses: {},
      offerings: {},
      teachers: {},
      rooms: {},
      closures: {},
      weekLabels: {},
      lessons: {},
      exams: {},
    },
    SchoolTesting.replacing,
  );

/** An account without an address, as a sign-up with a code alone leaves it. */
const cardAccount = (id: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`
      insert into auth_user (id, name, email, "emailVerified")
      values (${id}, '', ${`${id}@konto.placeholder.invalid`}, false)
    `,
  );

const nextVersion = (space: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly version: number }>`
      select (coalesce(max(version), 0) + 1)::float8 as version from sync_row
      where space_id = ${space}
    `,
  ).pipe(Effect.map(([row]) => row?.version ?? 1));

const jsonText = Schema.encodeEffect(Schema.fromJsonString(Schema.Json));

/** A readable row of `table` in `space`, as stored. */
const readableRow = (space: string, table: string, id: string, data: Schema.Json) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`
      insert into sync_row (space_id, tbl, id, version, data)
      values (${space}, ${table}, ${id}, ${yield* nextVersion(space)}, ${yield* jsonText(data)}::jsonb)
    `;
  });

/** A live sealed row of `space` holding `ct`, as a device's write leaves it, or its tombstone. */
const sealedRow = (space: string, id: string, ct: Uint8Array | null) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const envelope = { format: 1, suite: 1, keyEpoch: 0, author: `${space}-device` };

    yield* sql`
      insert into sync_row (space_id, tbl, id, version, envelope, ct, deleted_on)
      values (
        ${space}, '', ${id}, ${yield* nextVersion(space)},
        ${ct === null ? null : yield* jsonText(envelope)}::jsonb, ${ct},
        case when ${ct === null} then current_date end
      )
    `;
  });

/**
 * Every kind of key material and credential the server keeps for an account, and the notebook's
 * key box and history link, each holding a marker that no archive may contain. Answers the markers.
 */
const plantSecrets = (account: string, notebook: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const marker = (what: string) => `${what}-of-${account}-marker`;
    const json = (what: string) => jsonText({ marker: marker(what) });
    const session = `${account}-session`;

    yield* sql`
      insert into auth_account (id, "accountId", "providerId", "userId", password)
      values (${`${account}-password`}, ${account}, 'credential', ${account}, ${marker("password")})
    `;
    yield* sql`
      insert into auth_account (id, "accountId", "providerId", "userId")
      values (${`${account}-card`}, ${marker("card-login")}, 'recovery-code', ${account})
    `;
    yield* sql`
      insert into auth_session (id, "expiresAt", token, "ipAddress", "userAgent", "userId")
      values (
        ${session}, now() + interval '1 day', ${marker("token")}, ${marker("ip")},
        ${marker("agent")}, ${account}
      )
    `;
    yield* sql`
      insert into auth_passkey (id, "publicKey", "userId", "credentialID", counter, "deviceType", "backedUp")
      values (
        ${`${account}-passkey`}, ${marker("public-key")}, ${account}, ${marker("credential-id")}, 0,
        'singleDevice', false
      )
    `;
    yield* sql`
      insert into auth_verification (id, identifier, value, "expiresAt")
      values (${`${account}-code`}, ${`${account}@example.test`}, ${marker("code")}, now() + interval '1 hour')
    `;
    yield* sql`
      insert into account_key (account_id, generation, record)
      values (${account}, 0, ${yield* json("account-key")}::jsonb)
    `;
    yield* sql`
      insert into key_wrapper (account_id, id, kind, credential_id, statement, created_by_session)
      values (${account}, 'wrapper', 2, ${marker("wrapper-credential")}, ${yield* json("wrapper")}::jsonb, ${session})
    `;
    yield* sql`
      insert into key_wrapper_seal (account_id, wrapper_id, generation, seal)
      values (${account}, 'wrapper', 0, ${yield* json("seal")}::jsonb)
    `;
    yield* sql`
      insert into pending_card (session_id, login, statement, seal)
      values (${session}, ${marker("pending-login")}, ${yield* json("pending-statement")}::jsonb, ${yield* json("pending-seal")}::jsonb)
    `;
    yield* sql`
      insert into retired_card (account_id, digest)
      values (${account}, convert_to(${marker("retired-card")}, 'UTF8'))
    `;
    yield* sql`
      insert into key_renewal (account_id, ended_sessions)
      values (${account}, ${[marker("ended-session")]})
    `;
    yield* sql`
      insert into recovery_event (account_id, kind, method, credential_id)
      values (${account}, 'used', 'card', ${marker("recovery")})
    `;
    yield* sql`
      insert into account_lockout (account_id, reason) values (${account}, ${marker("lock")})
    `;
    yield* readableRow(notebook, "_key", `0:${account}`, { marker: marker("key-box") });
    yield* readableRow(notebook, "_keychain", "1", { marker: marker("history-link") });

    return [
      "password",
      "card-login",
      "token",
      "ip",
      "agent",
      "public-key",
      "credential-id",
      "code",
      "account-key",
      "wrapper-credential",
      "wrapper",
      "seal",
      "pending-login",
      "pending-statement",
      "pending-seal",
      "retired-card",
      "ended-session",
      "recovery",
      "lock",
      "key-box",
      "history-link",
    ].map(marker);
  });

const decodeAccountsManifest = Schema.decodeUnknownEffect(
  Schema.fromJsonString(SchoolExport.AccountsManifest),
);

const decodeAccount = Schema.decodeUnknownEffect(Schema.fromJsonString(SchoolExport.AccountLine));
const decodeSealed = Schema.decodeUnknownEffect(Schema.fromJsonString(SchoolExport.SealedLine));

const decodeNotebookLine = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({ id: Schema.String, notebook: Schema.String, data: Schema.Json }),
  ),
);

const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Json));

/** Each line of an archive's file, decoded. */
const linesOf = <A, E, R>(
  files: Record<string, Uint8Array>,
  path: string,
  decode: (line: string) => Effect.Effect<A, E, R>,
) =>
  Effect.forEach(text(files[path]).split("\n").filter(Boolean), (line) => decode(line), {
    concurrency: 1,
  });

/** The live rows of `table` in the school's notebooks, as stored, by notebook and id. */
const notebookRows = (school: string, table: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly notebook: string; readonly id: string; readonly data: string }>`
      select r.space_id as notebook, r.id, r.data::text as data
      from sync_row r join space s on s.id = r.space_id
      where s.parent_id = ${school} and s.kind = ${Notebook.Space.name} and r.tbl = ${table}
        and r.data is not null
      order by r.space_id, r.id
    `,
  ).pipe(
    Effect.flatMap((rows) =>
      Effect.forEach(
        rows,
        ({ notebook, id, data }) =>
          Effect.map(decodeJson(data), (json) => ({ id, notebook, data: json })),
        { concurrency: 1 },
      ),
    ),
  );

/** The live clock from the invented school's morning, moved for the import (`ImportTesting.at`). */
const database = Layer.merge(SchoolTesting.database, ImportTesting.clock);

describe.skipIf(Postgres18.socket === null)("SchoolExport on PostgreSQL 18", () => {
  layer(database, { excludeTestServices: true })((it) => {
    it.effect(
      "hands back every row of the School and course spaces, counts the rest, and keeps the last archive's hash",
      () =>
        Effect.gen(function* () {
          const school = School.Id.make("tiny-export");
          const account = "lena-export";

          yield* ImportRun.run({
            profile: { ...TinySchool.profile, id: school, publish: true },
            nightly: true,
            maximum: 350,
            source: () =>
              Layer.effect(WebUntisClient)(
                Effect.map(
                  RecordedWebUntis.make(TinySchool.corpus.reads, { asOf: morning }),
                  ({ client }) => client,
                ),
              ),
          }).pipe(ImportTesting.at(morning));

          yield* SchoolTesting.account(account);
          const { notebook } = yield* Access.admit(account, school, Option.none());
          const offered = yield* ImportTesting.at(morning)(Schools.offered(school, 11));
          yield* Access.enroll(notebook, Option.getOrThrow(offered));
          yield* planSealed(notebook);

          // A lesson the import removed later, whose tombstone stays out of the archive.
          const sql = yield* SqlClient.SqlClient;

          yield* sql`
            update sync_row set data = null, deleted_on = current_date
            where (space_id, tbl, id) = (
              select r.space_id, r.tbl, r.id from sync_row r join space s on s.id = r.space_id
              where s.parent_id = ${school} and r.tbl = 'Lesson' order by r.id limit 1
            )
          `;

          const code = yield* AccessCodes.mint({ school, kind: "student", maxUses: 30 });
          yield* sql`update access_code set uses = 2 where id = ${code.id}`;

          yield* ProcessingAgreement.set(
            school,
            Option.some(yield* decodeDay("2026-11-20")),
            "hauke",
          );
          yield* SchoolExitTesting.record(school);

          const first = yield* exported(school);
          const firstKept = yield* kept(school);
          const second = yield* exported(school);
          const secondKept = yield* kept(school);

          expect([first.failed, second.failed]).toEqual([undefined, undefined]);

          const files = unzipSync(second.bytes);
          const manifest = yield* decodeManifest(text(files["manifest.json"]));
          const live = yield* liveRows(school);

          const hashes = yield* Effect.forEach(
            manifest.files,
            ({ path }) => sha256(files[path] ?? new Uint8Array()),
            { concurrency: 1 },
          );

          const lines = yield* Effect.forEach(
            ExportFormat.tables,
            (table) =>
              Effect.forEach(
                text(files[`school/${table}.jsonl`]).split("\n").filter(Boolean),
                (line) => decodeLine(line),
                { concurrency: 1 },
              ).pipe(Effect.map((rows) => [table, rows.length] as const)),
            { concurrency: 1 },
          );

          expect({
            // Every file but the manifest is in it, and each matches the manifest's hash.
            paths: Object.keys(files).toSorted(),
            hashes,
            school: manifest.school,
            avvSignedOn: manifest.avvSignedOn,
            // Each table's file holds the space's live rows, one decodable line each.
            rows: Object.fromEntries(
              manifest.files.flatMap(({ path, rows }) =>
                rows === undefined ? [] : [[path, rows]],
              ),
            ),
            lines: Object.fromEntries(lines),
            counts: yield* decodeCounts(text(files["counts.json"])),
            // The text the register of export formats on the website offers for download.
            schema: text(files["schema.json"]),
            // The exit keeps the last archive's hash and time, which moved with the second run.
            kept: [firstKept?.sha256, secondKept?.sha256, secondKept?.at?.toISOString()],
          }).toEqual({
            paths: [
              "README.txt",
              "counts.json",
              "manifest.json",
              "schema.json",
              ...ExportFormat.tables.map((table) => `school/${table}.jsonl`),
            ].toSorted(),
            hashes: manifest.files.map(({ sha256 }) => sha256),
            school,
            avvSignedOn: "2026-11-20",
            rows: Object.fromEntries(
              ExportFormat.tables.map((table) => [`school/${table}.jsonl`, live.get(table) ?? 0]),
            ),
            lines: Object.fromEntries(
              ExportFormat.tables.map((table) => [table, live.get(table) ?? 0]),
            ),
            counts: {
              accounts: 1,
              notebooks: 1,
              sealedRows: { [Notebook.Space.name]: 1 },
              codes: 1,
              admissions: 2,
            },
            schema: ExportFormat.schemaJson(),
            kept: [yield* sha256(first.bytes), yield* sha256(second.bytes), manifest.exportedAt],
          });

          // The school's spaces hold no table the archive leaves out, and the import published
          // lessons, exams and teachers, so their files are no empty proof.
          expect({
            missing: [...live.keys()].filter(
              (table) => !ExportFormat.tables.some((name) => name === table),
            ),
            published: ["Lesson", "Exam", "Teacher", "SchoolEnd"].map(
              (table) => (live.get(table) ?? 0) > 0,
            ),
            moved: firstKept?.sha256 !== secondKept?.sha256,
          }).toEqual({ missing: [], published: [true, true, true, true], moved: true });

          // No sealed row, account, address, notebook or WebUntis read appears in any file.
          const everything = Object.values(files).map(text).join("\n");

          const [raw] = yield* sql<{ readonly body: string }>`
            select body::text as body from source_version where school_id = ${school} limit 1
          `;

          expect(
            [
              sealedMarker,
              account,
              `${account}@example.test`,
              notebook,
              "gridEntries",
              raw?.body.slice(0, 40) ?? "no read stored",
            ].filter((needle) => everything.includes(needle)),
          ).toEqual([]);
          expect(raw).toBeDefined();
        }),
    );

    it.effect(
      "hands over each account once, its notebooks' rows as stored and sealed rows byte for byte, and no key, credential or other school's row",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const school = School.Id.make("accounts-export");
          const other = School.Id.make("accounts-elsewhere");
          const lena = "lena-accounts";
          const card = "card-accounts";

          yield* emptySchool(school);
          yield* emptySchool(other);
          yield* SchoolTesting.account(lena);
          // A sign-up leaves the name empty, so an invented one shows nothing reads it.
          yield* sql`update auth_user set name = 'Lena Erfunden' where id = ${lena}`;
          yield* cardAccount(card);

          const lenaHere = (yield* Access.admit(lena, school, Option.none())).notebook;
          const cardHere = (yield* Access.admit(card, school, Option.none())).notebook;
          const lenaElsewhere = Notebook.Id.make(`${lena}-elsewhere`);
          yield* SchoolTesting.alsoAt(lena, other, lenaElsewhere);

          const enrollment = (term: string) => ({
            termId: term,
            gradeLevel: 11,
            courseIds: [`${term}-ma`],
          });

          yield* readableRow(lenaHere, "Enrollment", "term-here", enrollment("term-here"));
          yield* readableRow(cardHere, "Enrollment", "term-here", enrollment("term-here"));
          yield* readableRow(
            lenaElsewhere,
            "Enrollment",
            "term-elsewhere",
            enrollment("term-elsewhere"),
          );

          // Every byte value, so no text passes for the stored bytes.
          const bytes = Uint8Array.from({ length: 256 }, (_, index) => index);
          yield* sealedRow(lenaHere, "homework-1", bytes);
          yield* sealedRow(lenaHere, "homework-gone", null);
          yield* sealedRow(cardHere, "grade-1", bytes.toReversed());
          yield* sealedRow(lenaElsewhere, "homework-elsewhere", bytes);

          const secrets = [
            ...(yield* plantSecrets(lena, lenaHere)),
            ...(yield* plantSecrets(card, cardHere)),
          ];

          yield* SchoolExitTesting.record(school);

          const run = yield* exportedAccounts(school);
          const files = unzipSync(run.bytes);
          const manifest = yield* decodeAccountsManifest(text(files["manifest.json"]));
          const accounts = yield* linesOf(files, "accounts.jsonl", decodeAccount);
          const sealed = yield* linesOf(files, "sealed.jsonl", decodeSealed);

          const hashes = yield* Effect.forEach(
            manifest.files,
            ({ path }) => sha256(files[path] ?? new Uint8Array()),
            { concurrency: 1 },
          );

          const stored = yield* sql<{
            readonly notebook: string;
            readonly id: string;
            readonly version: number;
            readonly envelope: unknown;
            readonly ct: Uint8Array;
          }>`
            select r.space_id as notebook, r.id, r.version::float8 as version, r.envelope, r.ct
            from sync_row r join space s on s.id = r.space_id
            where s.parent_id = ${school} and r.ct is not null
            order by r.space_id, r.id
          `;

          const admitted = yield* sql<{
            readonly id: string;
            readonly at: Date;
            readonly made: Date;
          }>`
            select a.account_id as id, a.admitted_at as at, u."createdAt" as made
            from school_access a join auth_user u on u.id = a.account_id
            where a.school_id = ${school}
            order by a.account_id
          `;

          expect({
            failed: run.failed,
            paths: Object.keys(files).toSorted(),
            hashes,
            kind: manifest.kind,
            addresses: manifest.addresses,
            rows: Object.fromEntries(
              manifest.files.flatMap(({ path, rows }) =>
                rows === undefined ? [] : [[path, rows]],
              ),
            ),
            // Each account with access once, with no address key at all.
            accounts,
            notebooks: yield* linesOf(files, "notebook/Notebook.jsonl", decodeNotebookLine),
            enrollments: yield* linesOf(files, "notebook/Enrollment.jsonl", decodeNotebookLine),
            // Each live sealed row of the school's notebooks once; `ct` decodes to the stored bytes.
            sealed: sealed.map(({ ct, ...line }) => ({ ...line, ct: Buffer.from(ct, "base64") })),
            schema: text(files["schema.json"]),
            // The Urbs legal thread's words of 12.12., after the archive's opening paragraph.
            readme: text(files["README.txt"]).split("\n").slice(4, 7),
            runs: (yield* SchoolExport.accountRuns(school)).map(({ at, ...run }) => ({
              ...run,
              at: at.toISOString(),
            })),
          }).toEqual({
            failed: undefined,
            paths: [
              "README.txt",
              "accounts.jsonl",
              "lines.schema.json",
              "manifest.json",
              "notebook/Enrollment.jsonl",
              "notebook/Notebook.jsonl",
              "schema.json",
              "sealed.jsonl",
            ],
            hashes: manifest.files.map(({ sha256 }) => sha256),
            kind: "accounts",
            addresses: false,
            rows: {
              "accounts.jsonl": 2,
              "notebook/Notebook.jsonl": 2,
              "notebook/Enrollment.jsonl": 2,
              "sealed.jsonl": 2,
            },
            accounts: admitted.map(({ id, at, made }) => ({
              id,
              data: {
                createdAt: made.toISOString(),
                admittedAt: at.toISOString(),
                notebook: id === lena ? lenaHere : cardHere,
              },
            })),
            notebooks: yield* notebookRows(school, Notebook.Row.name),
            enrollments: yield* notebookRows(school, "Enrollment"),
            sealed: stored.map(({ ct, ...row }) => ({ ...row, ct: Buffer.from(ct) })),
            schema: ExportFormat.schemaJson(),
            readme: [
              "Diese Daten zeigen je Konto die Kurswahl und können so auf einzelne Schülerinnen und Schüler hindeuten. Studienbuch hat ihnen zugesagt, dass die Schule nicht erfährt, welches Konto wem gehört. Hat die Schule sie nicht schon vor ihrer Weisung informiert, holt sie das nach, bevor sie die Daten verwendet.",
              "",
              "E-Mail-Adressen: nicht enthalten. Die Konten stehen nur mit ihrer Kennung darin, ohne Namen und ohne E-Mail-Adresse.",
            ],
            runs: [
              {
                at: manifest.exportedAt,
                by: "hauke",
                sha256: yield* sha256(run.bytes),
                instruction: null,
              },
            ],
          });

          // No key material, credential, lock, address, name or row of the other school.
          const everything = Object.values(files).map(text).join("\n");

          expect(
            [
              ...secrets,
              "Lena Erfunden",
              "@example.test",
              "placeholder.invalid",
              lenaElsewhere,
              other,
              "term-elsewhere",
              "homework-gone",
              "_key",
            ].filter((needle) => everything.includes(needle)),
          ).toEqual([]);
        }),
    );

    it.effect(
      "adds addresses only on the school's written instruction, and goes out once unless --again",
      () =>
        Effect.gen(function* () {
          const school = School.Id.make("accounts-once");
          const mia = "mia-once";
          const card = "card-once";
          const instruction = "Schreiben vom 20.07.2027, Az. 7";

          yield* emptySchool(school);
          yield* SchoolTesting.account(mia);
          yield* cardAccount(card);
          yield* Access.admit(mia, school, Option.none());
          yield* Access.admit(card, school, Option.none());
          yield* SchoolExitTesting.record(school);

          // A pipe that breaks partway rolls the run back, so it isn't on record.
          const broken = yield* SchoolExport.handOverAccounts(
            school,
            { by: "hauke", again: false, addresses: Option.none() },
            Sink.forEach(() => Effect.die("the pipe broke")),
          ).pipe(Effect.exit);

          const first = yield* exportedAccounts(school);
          const twice = yield* exportedAccounts(school);
          const unnamed = yield* exportedAccounts(school, ["--again", "--with-emails"]);

          const blank = yield* exportedAccounts(school, [
            "--again",
            "--with-emails",
            "--instruction",
            " ",
          ]);

          const alone = yield* exportedAccounts(school, ["--again", "--instruction", instruction]);

          const again = yield* exportedAccounts(school, [
            "--again",
            "--with-emails",
            "--instruction",
            instruction,
          ]);

          // A cancelled exit keeps the hand-overs, so a school that leaves later needs --again.
          yield* SchoolExit.cancel(school);
          yield* SchoolExitTesting.record(school);
          const afterCancel = yield* exportedAccounts(school);

          const contents = (bytes: Uint8Array) =>
            Effect.gen(function* () {
              const files = unzipSync(bytes);

              return {
                addresses: (yield* decodeAccountsManifest(text(files["manifest.json"]))).addresses,
                accounts: (yield* linesOf(files, "accounts.jsonl", decodeAccount)).map(
                  ({ id, data }) => [id, Object.hasOwn(data, "address") ? data.address : "none"],
                ),
                mentionsAddress: Object.values(files).map(text).join("\n").includes(`${mia}@`),
              };
            });

          expect({
            broken: broken._tag,
            failed: [first, twice, unnamed, blank, alone, again, afterCancel].map(
              ({ failed }) => failed,
            ),
            // A refused run writes nothing.
            written: [twice, unnamed, blank, alone].map(({ bytes }) => bytes.length),
            first: yield* contents(first.bytes),
            again: yield* contents(again.bytes),
            runs: (yield* SchoolExport.accountRuns(school)).map(({ by, sha256, instruction }) => ({
              by,
              sha256,
              instruction,
            })),
          }).toEqual({
            broken: "Failure",
            failed: [
              undefined,
              "SchoolExport.HandedOver",
              "SchoolCommand.Addresses",
              "SchoolCommand.Addresses",
              "SchoolCommand.Addresses",
              undefined,
              "SchoolExport.HandedOver",
            ],
            written: [0, 0, 0, 0],
            first: {
              addresses: false,
              accounts: [
                [card, "none"],
                [mia, "none"],
              ],
              mentionsAddress: false,
            },
            // Only a confirmed address goes in; an account without one has null.
            again: {
              addresses: true,
              accounts: [
                [card, null],
                [mia, `${mia}@example.test`],
              ],
              mentionsAddress: true,
            },
            runs: [
              { by: "hauke", sha256: yield* sha256(first.bytes), instruction: null },
              { by: "hauke", sha256: yield* sha256(again.bytes), instruction },
            ],
          });
        }),
    );

    it.effect("a run that starts while another streams waits for it, then is refused", () =>
      Effect.gen(function* () {
        const school = School.Id.make("accounts-twice");
        const options = { by: "hauke", again: false, addresses: Option.none() };

        yield* emptySchool(school);
        yield* SchoolTesting.account("ben-twice");
        yield* Access.admit("ben-twice", school, Option.none());
        yield* SchoolExitTesting.record(school);

        const streaming = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();

        // The first run holds its transaction open at its first bytes until the second waits.
        const first = yield* SchoolExport.handOverAccounts(
          school,
          options,
          Sink.forEach(() =>
            Effect.andThen(Deferred.succeed(streaming, undefined), Deferred.await(release)),
          ),
        ).pipe(Effect.forkChild);

        yield* Deferred.await(streaming);

        const second = yield* SchoolExport.handOverAccounts(school, options, Sink.drain).pipe(
          Effect.as("ok"),
          Effect.catch((error) => Effect.succeed(error._tag)),
          Effect.forkChild,
        );

        yield* DatabaseTesting.someoneWaits;
        yield* Deferred.succeed(release, undefined);

        expect({
          first: (yield* Fiber.join(first)).by,
          second: yield* Fiber.join(second),
          runs: (yield* SchoolExport.accountRuns(school)).length,
        }).toEqual({ first: "hauke", second: "SchoolExport.HandedOver", runs: 1 });
      }),
    );

    it.effect(
      "refuses a school without an exit or whose deletion started, the demo school and a terminal",
      () =>
        Effect.gen(function* () {
          const school = School.Id.make("tiny-export-open");

          yield* emptySchool(school);

          const both = (terminal = false) =>
            Effect.all([exported(school, terminal), exportedAccounts(school, [], terminal)], {
              concurrency: 1,
            }).pipe(Effect.map((runs) => runs.map(({ failed }) => failed)));

          const open = yield* both();

          const demo = yield* Effect.all(
            [
              SchoolExport.make(DemoSchool.id),
              SchoolExport.handOverAccounts(
                DemoSchool.id,
                { by: "hauke", again: false, addresses: Option.none() },
                Sink.drain,
              ),
            ],
            { concurrency: 1 },
          ).pipe(
            Effect.as("ok"),
            Effect.catch((error) => Effect.succeed(error._tag)),
          );

          const terminal = yield* both(true);
          const keptWithoutExit = yield* kept(school);
          const sql = yield* SqlClient.SqlClient;
          yield* SchoolExitTesting.record(school);
          yield* sql`update school_exit set deleting_since = now() where school_id = ${school}`;
          const deleting = yield* both();

          expect({
            open,
            demo,
            terminal,
            kept: keptWithoutExit,
            deleting,
            keptWhileDeleting: (yield* kept(school))?.sha256,
            runsWhileDeleting: yield* SchoolExport.accountRuns(school),
          }).toEqual({
            open: ["SchoolExport.NoExit", "SchoolExport.NoExit"],
            demo: "SchoolExit.InventedSchool",
            terminal: ["SchoolCommand.ToTerminal", "SchoolCommand.ToTerminal"],
            kept: undefined,
            deleting: ["SchoolExit.Deleting", "SchoolExit.Deleting"],
            keptWhileDeleting: null,
            runsWhileDeleting: [],
          });
        }),
    );
  });
});
