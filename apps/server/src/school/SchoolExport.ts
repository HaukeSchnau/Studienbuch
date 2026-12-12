/**
 * The archive a leaving school gets back (`console school exit export`, the AVV's Ziffer 9): the
 * rows of its School and course spaces as JSON Lines, read in one snapshot, the registry's JSON
 * Schema and counts of what only its students read. It is a plain ZIP: the runbook encrypts it on
 * the operator's own machine, and the server holds no crypto for it.
 */
import { type Enrollment, Notebook, type School, Studienbuch } from "@stu/core";
import { Evolution, type Sync } from "@stu/sync";
import * as Arr from "effect/Array";
import * as CliError from "effect/cli/CliError";
import * as Crypto from "effect/Crypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { zipSync } from "fflate";
import { DemoSchool } from "../demo/DemoSchool.ts";
import { SchoolExit } from "./SchoolExit.ts";
import { SchoolWipe } from "./SchoolWipe.ts";

export * as SchoolExport from "./SchoolExport.ts";

/** Every readable table but the notebook's own, which live in the School and course spaces. */
type SchoolTable = Exclude<
  Extract<(typeof Studienbuch.tables)[number], Sync.Readable>,
  typeof Notebook.Row | typeof Enrollment.Row
>["name"];

/** What each table's file holds, for the README. A new table fails the typecheck until it says. */
const holds = {
  School: "die Schule: Name, Zeitzone und ihre Regeln",
  SchoolYear: "die Schuljahre",
  Term: "die Halbjahre",
  Subject: "die Fächer",
  SchoolClass: "die Klassen",
  Course: "die Kurse",
  CourseOffering: "wer einen Kurs in welchem Halbjahr wählen kann",
  Teacher: "die Lehrkräfte, wie der Stundenplan sie nennt",
  Room: "die Räume",
  Closure: "Ferien und Feiertage",
  WeekLabel: "die Namen der Wochen, etwa A- und B-Wochen",
  ImportStatus: "wann die Daten zuletzt aus WebUntis übernommen wurden",
  SchoolEnd: "der Tag, an dem Studienbuch an der Schule endet",
  Lesson: "die Stunden im Plan mit Lehrkräften, Räumen, Vertretungen und Entfällen",
  Exam: "die Klausuren und Lernkontrollen der Kurse",
} satisfies Record<SchoolTable, string>;

const isSchoolTable = (name: string): name is SchoolTable => Object.hasOwn(holds, name);

/** In the registry's order, so the School comes first. */
export const tables = Studienbuch.tables.map(({ name }) => name).filter(isSchoolTable);

/** One file of the archive, with its row count if it holds a table. */
const Entry = Schema.Struct({
  path: Schema.String,
  sha256: Schema.String,
  rows: Schema.optionalKey(Schema.Int),
});

export const Manifest = Schema.Struct({
  school: Schema.String,
  /** `YYYY-MM-DD`, null for a school without an AVV on record. */
  avvSignedOn: Schema.NullOr(Schema.String),
  /** ISO 8601 in UTC. */
  exportedAt: Schema.String,
  schemaVersion: Schema.Int,
  files: Schema.Array(Entry),
});

/** What the school's members hold beyond its rows, which the archive only counts. */
export const Counts = Schema.Struct({
  accounts: Schema.Int,
  notebooks: Schema.Int,
  /** Live sealed rows, by the kind of space they live in. */
  sealedRows: Schema.Record(Schema.String, Schema.Int),
  codes: Schema.Int,
  /** Admissions through the school's codes so far. */
  admissions: Schema.Int,
});

const utf8 = (text: string) => new TextEncoder().encode(text);

/** A file of the archive as JSON. Its values are the server's own, so a failed encode is a defect. */
const json =
  <S extends Schema.Top>(schema: S) =>
  (value: S["Type"]) =>
    Schema.encodeEffect(Schema.fromJsonString(schema, { space: 2 }))(value).pipe(
      Effect.map((text) => utf8(`${text}\n`)),
      Effect.orDie,
    );

/** The archive and what `school_exit` keeps of it. */
export interface Archive {
  readonly bytes: Uint8Array;
  readonly sha256: string;
  readonly exportedAt: Date;
}

/** The school has no exit on record, which an archive needs. */
export class NoExit extends Schema.TaggedError<NoExit, { readonly brand: unique symbol }>()(
  "SchoolExport.NoExit",
  { school: Schema.String },
) {
  override get [CliError.userMessage]() {
    return `${this.school} has no exit on record, so it gets no archive. Record its exit first (school exit record).`;
  }
}

const sha256 = Effect.fn("SchoolExport.sha256")(function* (bytes: Uint8Array) {
  const crypto = yield* Crypto.Crypto;

  return Hex.encode(yield* crypto.digest("SHA-256", bytes));
}, Effect.orDie);

/** The exit, the school's rows as JSON lines and the counts, all from one snapshot. */
const snapshot = Effect.fn("SchoolExport.snapshot")(function* (school: School.Id) {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`set transaction isolation level repeatable read, read only`;

      const exit = yield* SchoolExit.recordOf(school);

      if (Option.isNone(exit)) return yield* NoExit.make({ school });

      // Its accounts may already be gone, so the archive would hold less than the school's data.
      if (exit.value.deletingSince !== null) return yield* SchoolExit.Deleting.make({ school });

      const spaces = yield* SchoolWipe.spacesOf(school);

      // `data` as stored, so the archive holds what devices receive and needs no mapping. A
      // tombstone has none.
      const rows = yield* sql<{ readonly tbl: string; readonly line: string }>`
        select tbl, jsonb_build_object('id', id, 'data', data)::text as line from sync_row
        where space_id = any(${spaces}) and tbl = any(${tables}) and data is not null
        order by tbl, id, space_id
      `;

      const [counts] = yield* sql<typeof Counts.Type>`
        select
          (select count(*)::int from school_access where school_id = ${school}) as accounts,
          (select count(*)::int from space
            where parent_id = ${school} and kind = ${Notebook.Space.name}) as notebooks,
          (select coalesce(jsonb_object_agg(kind, n order by kind), '{}'::jsonb) from (
            select s.kind, count(*)::int as n from sync_row r join space s on s.id = r.space_id
            where (s.id = ${school} or s.parent_id = ${school}) and r.envelope is not null
            group by s.kind
          ) sealed) as "sealedRows",
          (select count(*)::int from access_code where school_id = ${school}) as codes,
          (select coalesce(sum(uses), 0)::int from access_code
            where school_id = ${school}) as admissions
      `;

      if (counts === undefined) return yield* Effect.die("A select without a from returned no row");

      return { exit: exit.value, rows, counts };
    }),
  );
});

const readme = (options: {
  readonly school: School.Id;
  readonly exportedAt: string;
  readonly endsOn: string;
  readonly rows: ReadonlyMap<SchoolTable, number>;
}) =>
  [
    `Studienbuch: die Daten der Schule ${options.school}`,
    "",
    `Dieses Archiv enthält die Schuldaten, die Studienbuch für die Schule verarbeitet hat, so wie sie am ${options.exportedAt} (UTC) gespeichert waren. Am ${options.endsOn} löscht Studienbuch sie, mit allen Konten, Notizbüchern und Einträgen der Schule.`,
    "",
    `Format: JSON (RFC 8259), eine Datei je Tabelle im JSON-Lines-Format, Struktur als JSON Schema. Schema-Version ${Studienbuch.version}.`,
    "",
    "Die Dateien",
    "",
    "- manifest.json: die Schule, der Tag des AVV, der Zeitpunkt des Exports, die Schema-Version und für jede Datei ihre SHA-256-Prüfsumme, bei Tabellen auch die Zahl der Zeilen.",
    "- schema.json: die Struktur jeder Tabelle als JSON Schema (Draft 2020-12), unter tables.<Tabelle>.fields.",
    "- counts.json: wie viele Konten (accounts), Notizbücher (notebooks), verschlüsselte Einträge je Bereich (sealedRows), Zugangscodes (codes) und Zulassungen über diese Codes (admissions) es gibt. Die Einträge der Schülerinnen und Schüler sind Ende-zu-Ende-verschlüsselt. Nur sie selbst lesen sie und können sie in der App als PDF sichern; dieses Archiv zählt sie nur.",
    "- school/<Tabelle>.jsonl: die Zeilen einer Tabelle. Eine leere Datei heißt, dass die Tabelle keine Zeilen hat.",
    ...tables.map((table) => {
      const rows = options.rows.get(table) ?? 0;

      return `  - ${table}.jsonl (${rows} ${rows === 1 ? "Zeile" : "Zeilen"}): ${holds[table]}`;
    }),
    "",
    "JSON Lines lesen",
    "",
    'Jede Zeile einer .jsonl-Datei ist ein JSON-Objekt für sich: {"id": "...", "data": {...}}. "id" ist der Schlüssel der Zeile, mit dem andere Zeilen auf sie verweisen, etwa eine Stunde in Lesson.jsonl mit "courseId" auf ihren Kurs in Course.jsonl. "data" hält die Felder, die schema.json für die Tabelle beschreibt.',
    "",
    "Jede Programmiersprache mit einer JSON-Bibliothek liest die Dateien Zeile für Zeile, das Werkzeug jq auch direkt: jq . school/Lesson.jsonl",
    "Die Prüfsummen im Manifest prüft zum Beispiel: sha256sum school/Lesson.jsonl",
    "",
  ].join("\n");

/**
 * The school's archive, from one snapshot. Refuses the demo school, whose data is invented, a
 * school without an exit on record, and one whose deletion has started.
 */
export const make = Effect.fn("SchoolExport.make")(function* (school: School.Id) {
  if (school === DemoSchool.id) return yield* SchoolExit.InventedSchool.make();

  const exportedAt = DateTime.toDateUtc(yield* DateTime.now);
  const { exit, rows, counts } = yield* snapshot(school);
  const byTable = Arr.groupBy(rows, ({ tbl }) => tbl);

  const tableFiles = tables.map((table) => {
    const lines = byTable[table] ?? [];

    return {
      table,
      path: `school/${table}.jsonl`,
      bytes: utf8(lines.map(({ line }) => `${line}\n`).join("")),
      rows: lines.length,
    };
  });

  const files = [
    {
      path: "README.txt",
      bytes: utf8(
        readme({
          school,
          exportedAt: exportedAt.toISOString(),
          endsOn: exit.endsOn,
          rows: new Map(tableFiles.map(({ table, rows }) => [table, rows])),
        }),
      ),
    },
    {
      path: "schema.json",
      bytes: yield* json(Schema.Unknown)(Evolution.snapshot(Studienbuch.schema)),
    },
    { path: "counts.json", bytes: yield* json(Counts)(counts) },
  ];

  const hashed = <F extends { readonly path: string; readonly bytes: Uint8Array }>(
    of: ReadonlyArray<F>,
  ) =>
    Effect.forEach(of, (file) => Effect.map(sha256(file.bytes), (hash) => ({ file, hash })), {
      concurrency: 1,
    });

  const entries = [
    ...(yield* hashed(files)).map(({ file, hash }) => ({ path: file.path, sha256: hash })),
    ...(yield* hashed(tableFiles)).map(({ file, hash }) => ({
      path: file.path,
      sha256: hash,
      rows: file.rows,
    })),
  ];

  const manifest = yield* json(Manifest)({
    school,
    avvSignedOn: exit.avvSignedOn,
    exportedAt: exportedAt.toISOString(),
    schemaVersion: Studienbuch.version,
    files: entries,
  });

  const bytes = zipSync(
    Object.fromEntries([
      ["manifest.json", manifest],
      ...[...files, ...tableFiles].map(({ path, bytes }) => [path, bytes] as const),
    ]),
    { mtime: exportedAt },
  );

  return { bytes, sha256: yield* sha256(bytes), exportedAt } satisfies Archive;
});

/**
 * Keeps the archive's SHA-256 and time in the school's exit, which the letter names. The last
 * archive handed over counts.
 */
export const recordHandedOver = Effect.fn("SchoolExport.recordHandedOver")(function* (
  school: School.Id,
  archive: Archive,
) {
  const sql = yield* SqlClient.SqlClient;

  const updated = yield* sql`
    update school_exit set exported_at = ${archive.exportedAt}, export_sha256 = ${archive.sha256}
    where school_id = ${school}
    returning school_id
  `;

  if (updated.length === 0) return yield* NoExit.make({ school });
});
