import { WebUntisClient } from "@schnau/webuntis-api";
import { describe, expect, layer } from "@effect/vitest";
import { CivilTime, Course, ExportFormat, Notebook, School } from "@stu/core";
import { Postgres18 } from "@stu/sync/testing";
import * as Command from "effect/cli/Command";
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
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
import { RecordedWebUntis } from "../infra/webuntis/RecordedWebUntis.ts";
import { Access } from "./Access.ts";
import { AccessCodes } from "./AccessCodes.ts";
import { ProcessingAgreement } from "./ProcessingAgreement.ts";
import { SchoolCommand } from "./SchoolCommand.ts";
import { SchoolExitTesting } from "./SchoolExitTesting.ts";
import { SchoolExport } from "./SchoolExport.ts";
import { SchoolTesting } from "./SchoolTesting.ts";
import { Schools } from "./Schools.ts";

const { morning } = ImportTesting;

/** A marker in the planted sealed row's envelope and ciphertext. */
const sealedMarker = "sealed-marker-7f3a";

/**
 * `console school exit export` with standard output as `terminal` says: the bytes it wrote there,
 * and the tag it failed with, if it did.
 */
const exported = (school: string, terminal = false) =>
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
    )(["school", "exit", "export", "--school", school]).pipe(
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

describe.skipIf(Postgres18.socket === null)("SchoolExport on PostgreSQL 18", () => {
  // The live clock, moved to the invented school's dates for the import (`ImportTesting.at`).
  layer(SchoolTesting.database, { excludeTestServices: true })((it) => {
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
      "refuses a school without an exit or whose deletion started, the demo school and a terminal",
      () =>
        Effect.gen(function* () {
          const school = School.Id.make("tiny-export-open");

          yield* Schools.publish(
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

          const open = (yield* exported(school)).failed;

          const demo = yield* SchoolExport.make(DemoSchool.id).pipe(
            Effect.as("ok"),
            Effect.catch((error) => Effect.succeed(error._tag)),
          );

          const terminal = (yield* exported(school, true)).failed;
          const keptWithoutExit = yield* kept(school);
          const sql = yield* SqlClient.SqlClient;
          yield* SchoolExitTesting.record(school);
          yield* sql`update school_exit set deleting_since = now() where school_id = ${school}`;
          const deleting = (yield* exported(school)).failed;

          expect({
            open,
            demo,
            terminal,
            kept: keptWithoutExit,
            deleting,
            keptWhileDeleting: (yield* kept(school))?.sha256,
          }).toEqual({
            open: "SchoolExport.NoExit",
            demo: "SchoolExit.InventedSchool",
            terminal: "SchoolCommand.ToTerminal",
            kept: undefined,
            deleting: "SchoolExit.Deleting",
            keptWhileDeleting: null,
          });
        }),
    );
  });
});
