/**
 * The archives a leaving school gets back as plain ZIPs, which the runbook encrypts on the
 * operator's machine: `make` its school data (the AVV's Ziffer 9), and `handOverAccounts`, once and
 * only on its request, its accounts, Kurswahlen and sealed rows as stored (M5.38).
 */
import { Accounts } from "@stu/api/Accounts";
import { Enrollment, ExportFormat, Notebook, type School, Studienbuch } from "@stu/core";
import * as Arr from "effect/Array";
import * as CliError from "effect/cli/CliError";
import * as Crypto from "effect/Crypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Hex from "effect/encoding/Hex";
import * as Option from "effect/Option";
import type * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import type * as Sink from "effect/Sink";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { Zip, ZipDeflate, zipSync } from "fflate";
// Effect's Crypto digests whole bytes only, and the accounts archive hashes its files as they pass.
// oxlint-disable-next-line effecttsgo/node-builtin-import -- see above
import * as NodeCrypto from "node:crypto";
import { DemoSchool } from "../demo/DemoSchool.ts";
import { SchoolExit } from "./SchoolExit.ts";
import { SchoolWipe } from "./SchoolWipe.ts";

export * as SchoolExport from "./SchoolExport.ts";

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

/** A whole file of an archive. */
interface File {
  readonly path: string;
  readonly bytes: Uint8Array;
}

/** Each whole file with its SHA-256, in order. */
const hashed = <F extends File>(files: ReadonlyArray<F>) =>
  Effect.forEach(files, (file) => Effect.map(sha256(file.bytes), (hash) => ({ file, hash })), {
    concurrency: 1,
  });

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
        where space_id = any(${spaces}) and tbl = any(${ExportFormat.tables}) and data is not null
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
  readonly rows: ReadonlyMap<ExportFormat.Table, number>;
}) =>
  [
    `Studienbuch: die Daten der Schule ${options.school}`,
    "",
    `Dieses Archiv enthält die Schuldaten, die Studienbuch für die Schule verarbeitet hat, so wie sie am ${options.exportedAt} (UTC) gespeichert waren. Am ${options.endsOn} löscht Studienbuch sie, mit allen Konten, Notizbüchern und Einträgen der Schule.`,
    "",
    `Format: ${ExportFormat.summary}. Schema-Version ${Studienbuch.version}.`,
    "",
    "Die Dateien",
    "",
    "- manifest.json: die Schule, der Tag des AVV, der Zeitpunkt des Exports, die Schema-Version und für jede Datei ihre SHA-256-Prüfsumme, bei Tabellen auch die Zahl der Zeilen.",
    "- schema.json: die Struktur jeder Tabelle als JSON Schema (Draft 2020-12), unter tables.<Tabelle>.fields.",
    "- counts.json: wie viele Konten (accounts), Notizbücher (notebooks), verschlüsselte Einträge je Bereich (sealedRows), Zugangscodes (codes) und Zulassungen über diese Codes (admissions) es gibt. Die Einträge der Schülerinnen und Schüler sind Ende-zu-Ende-verschlüsselt. Nur sie selbst lesen sie und können sie in der App als PDF sichern; dieses Archiv zählt sie nur.",
    "- school/<Tabelle>.jsonl: die Zeilen einer Tabelle. Eine leere Datei heißt, dass die Tabelle keine Zeilen hat.",
    ...ExportFormat.tables.map((table) => {
      const rows = options.rows.get(table) ?? 0;

      return `  - ${table}.jsonl (${rows} ${rows === 1 ? "Zeile" : "Zeilen"}): ${ExportFormat.holds[table]}`;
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

  const tableFiles = ExportFormat.tables.map((table) => {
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
      bytes: utf8(ExportFormat.schemaJson()),
    },
    { path: "counts.json", bytes: yield* json(Counts)(counts) },
  ];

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

/** One line of `accounts.jsonl`: an account with access to the school. */
export const AccountLine = Schema.Struct({
  id: Schema.String,
  data: Schema.Struct({
    /** ISO 8601 in UTC, as `admittedAt`. */
    createdAt: Schema.String,
    admittedAt: Schema.String,
    /** The account's notebook at the school, which the notebook files and `sealed.jsonl` name. */
    notebook: Schema.String,
    /** Only in an archive with addresses: the confirmed address, null for an account without. */
    address: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
});

/** One line of `sealed.jsonl`: a live sealed row of one of the school's notebooks, as stored. */
export const SealedLine = Schema.Struct({
  id: Schema.String,
  notebook: Schema.String,
  version: Schema.Int,
  /** As the device sent it: the format, the suite, the key epoch and the author, never a key. */
  envelope: Schema.Json,
  /** The stored ciphertext, base64. */
  ct: Schema.String,
});

export const AccountsManifest = Schema.Struct({
  ...Manifest.fields,
  kind: Schema.Literal("accounts"),
  /** Whether `accounts.jsonl` holds addresses, which only the school's written instruction adds. */
  addresses: Schema.Boolean,
});

/** A run of the accounts export, as `account_handover` keeps every one. */
export interface AccountsRun {
  readonly at: Date;
  readonly by: string;
  readonly sha256: string;
  /** The reference of the school's written instruction naming the addresses; null without them. */
  readonly instruction: string | null;
}

/** The school's account data went out before, and only a lost file makes another run. */
export class HandedOver extends Schema.TaggedError<HandedOver, { readonly brand: unique symbol }>()(
  "SchoolExport.HandedOver",
  { school: Schema.String, at: Schema.String },
) {
  override get [CliError.userMessage]() {
    return `${this.school}'s account data was handed over at ${this.at}, and it goes out once. Only if that file is lost, run it again with --again, which is recorded too.`;
  }
}

/**
 * A file or archive past ZIP's 32-bit sizes and offsets, which only ZIP64 holds and fflate doesn't
 * write. Failing keeps a corrupt archive from counting as the one run.
 */
export class TooLarge extends Schema.TaggedError<TooLarge, { readonly brand: unique symbol }>()(
  "SchoolExport.TooLarge",
  { what: Schema.String },
) {
  override get [CliError.userMessage]() {
    return `${this.what} passed the 4 GiB a ZIP without ZIP64 holds, so the archive would be corrupt. Nothing was recorded; the export needs ZIP64 first.`;
  }
}

/** The largest size or offset a ZIP without ZIP64 holds. */
const zipLimit = 2 ** 32 - 1;

const encodeAccount = Schema.encodeEffect(Schema.fromJsonString(AccountLine));
const encodeSealed = Schema.encodeEffect(Schema.fromJsonString(SealedLine));

/** `lines.schema.json`: the JSON Schema of the two files whose lines are no table's rows. */
const linesSchemaJson = `${JSON.stringify(
  {
    "accounts.jsonl": Schema.toJsonSchemaDocument(AccountLine),
    "sealed.jsonl": Schema.toJsonSchemaDocument(SealedLine),
  },
  null,
  2,
)}\n`;

/** Every run of the school's accounts export, oldest first, also after a cancelled exit. */
export const accountRuns = Effect.fn("SchoolExport.accountRuns")(function* (school: School.Id) {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql<AccountsRun>`
    select at, by, sha256, instruction from account_handover where school_id = ${school}
    order by at
  `;
});

/**
 * The accounts with access to the school. An address goes in only with `addresses`, and only a
 * confirmed one: an account without an address carries a placeholder.
 */
const accountLines = (school: School.Id, addresses: boolean) =>
  Stream.unwrap(
    Effect.map(
      SqlClient.SqlClient,
      (sql) =>
        sql<{
          readonly id: string;
          readonly createdAt: Date;
          readonly admittedAt: Date;
          readonly notebook: string;
          readonly email: string;
          readonly confirmed: boolean;
        }>`
        select a.account_id as id, u."createdAt" as "createdAt", a.admitted_at as "admittedAt",
          a.notebook_id as notebook, u.email, u."emailVerified" as confirmed
        from school_access a join auth_user u on u.id = a.account_id
        where a.school_id = ${school}
        order by a.account_id
      `.stream,
    ),
  ).pipe(
    Stream.mapEffect(({ id, createdAt, admittedAt, notebook, email, confirmed }) => {
      const data = {
        createdAt: createdAt.toISOString(),
        admittedAt: admittedAt.toISOString(),
        notebook,
      };

      const address = confirmed && !Accounts.isPlaceholder(email) ? email : null;

      return Effect.orDie(encodeAccount({ id, data: addresses ? { ...data, address } : data }));
    }),
  );

/** The live rows of `table` in the school's notebooks, with `data` as stored. */
const notebookLines = (school: School.Id, table: string) =>
  Stream.unwrap(
    Effect.map(
      SqlClient.SqlClient,
      (sql) =>
        sql<{ readonly line: string }>`
        select jsonb_build_object('id', r.id, 'notebook', r.space_id, 'data', r.data)::text as line
        from sync_row r join space s on s.id = r.space_id
        where s.parent_id = ${school} and s.kind = ${Notebook.Space.name} and r.tbl = ${table}
          and r.data is not null
        order by r.space_id, r.id
      `.stream,
    ),
  ).pipe(Stream.map(({ line }) => line));

/**
 * The live sealed rows of the school's notebooks, ciphertext byte for byte. Only a sealed row has
 * `ct`, so key boxes and every other readable row stay out, and so do tombstones.
 */
const sealedLines = (school: School.Id) =>
  Stream.unwrap(
    Effect.map(
      SqlClient.SqlClient,
      (sql) =>
        sql<{
          readonly id: string;
          readonly notebook: string;
          readonly version: number;
          readonly envelope: Schema.Json;
          readonly ct: Uint8Array;
        }>`
        select r.id, r.space_id as notebook, r.version::float8 as version, r.envelope, r.ct
        from sync_row r join space s on s.id = r.space_id
        where s.parent_id = ${school} and s.kind = ${Notebook.Space.name} and r.ct is not null
        order by r.space_id, r.id
      `.stream,
    ),
  ).pipe(
    Stream.mapEffect(({ ct, ...row }) =>
      Effect.orDie(encodeSealed({ ...row, ct: Base64.encode(ct) })),
    ),
  );

/**
 * A ZIP written as its files' lines arrive, so neither a file nor the archive sits in memory whole.
 * Each file starts after the one before it ended, so fflate writes it directly and hands its bytes
 * over during `push`. The whole files `closing` makes from the streamed files' entries come last.
 */
const streamedZip = <E, R, RC>(
  mtime: Date,
  files: ReadonlyArray<{ readonly path: string; readonly lines: Stream.Stream<string, E, R> }>,
  closing: (
    written: ReadonlyArray<typeof Entry.Type>,
  ) => Effect.Effect<ReadonlyArray<File>, never, RC>,
): Stream.Stream<Uint8Array, E | TooLarge, R | RC> =>
  Stream.suspend(() => {
    const out: Array<Uint8Array> = [];
    const failures: Array<Error> = [];
    const written: Array<typeof Entry.Type> = [];
    const archive = { bytes: 0 };

    const zip = new Zip((error, chunk) => {
      if (error === null) out.push(chunk);
      else failures.push(error);
    });

    // Every name and byte is the server's own, so an error of fflate's is a defect.
    const taken = Effect.suspend(() => {
      const [failure] = failures;

      if (failure !== undefined) return Effect.die(failure);

      const chunks = out.splice(0);
      archive.bytes += chunks.reduce((sum, chunk) => sum + chunk.length, 0);

      return archive.bytes > zipLimit
        ? TooLarge.make({ what: "The archive" })
        : Effect.succeed(chunks);
    });

    const pushed = (file: ZipDeflate, bytes: Uint8Array, final: boolean) =>
      Effect.andThen(
        Effect.sync(() => file.push(bytes, final)),
        taken,
      );

    const open = (path: string) => {
      const file = new ZipDeflate(path, { level: 6 });
      file.mtime = mtime;
      zip.add(file);

      return file;
    };

    const streamed = ({ path, lines }: (typeof files)[number]) =>
      Stream.suspend(() => {
        const file = open(path);
        const hash = NodeCrypto.createHash("sha256");
        const count = { rows: 0, bytes: 0 };

        return lines.pipe(
          Stream.chunks,
          Stream.mapEffect((chunk) => {
            const bytes = utf8(chunk.map((line) => `${line}\n`).join(""));
            hash.update(bytes);
            count.rows += chunk.length;
            count.bytes += bytes.length;

            return count.bytes > zipLimit
              ? TooLarge.make({ what: path })
              : pushed(file, bytes, false);
          }),
          Stream.concat(
            Stream.fromEffect(
              Effect.suspend(() => {
                written.push({ path, sha256: hash.digest("hex"), rows: count.rows });

                return pushed(file, new Uint8Array(), true);
              }),
            ),
          ),
          Stream.flattenIterable,
        );
      });

    const closed = Stream.fromEffect(
      Effect.gen(function* () {
        const whole = yield* closing(written);

        const bytes = yield* Effect.forEach(
          whole,
          (file) => pushed(open(file.path), file.bytes, true),
          { concurrency: 1 },
        );

        const end = yield* Effect.andThen(
          Effect.sync(() => zip.end()),
          taken,
        );

        return [...bytes.flat(), ...end];
      }),
    ).pipe(Stream.flattenIterable);

    return Stream.fromIterable(files).pipe(Stream.flatMap(streamed), Stream.concat(closed));
  });

const accountsReadme = (options: {
  readonly school: School.Id;
  readonly exportedAt: string;
  readonly endsOn: string;
  readonly addresses: boolean;
  readonly written: ReadonlyArray<typeof Entry.Type>;
}) => {
  const file = (path: string) => {
    const rows = options.written.find((entry) => entry.path === path)?.rows ?? 0;

    return `${path} (${rows} ${rows === 1 ? "Zeile" : "Zeilen"})`;
  };

  return [
    `Studienbuch: die Konten und verschlüsselten Einträge der Schule ${options.school}`,
    "",
    `Dieses Archiv enthält die Konten mit Zugang zur Schule, ihre Notizbücher, Kurswahlen und verschlüsselten Einträge, so wie sie am ${options.exportedAt} (UTC) gespeichert waren. Urbs gibt sie einmalig gesondert heraus, weil die Schule auch diese Daten verlangt hat. Am ${options.endsOn} löscht Studienbuch sie.`,
    "",
    "Diese Daten zeigen je Konto die Kurswahl und können so auf einzelne Schülerinnen und Schüler hindeuten. Studienbuch hat ihnen zugesagt, dass die Schule nicht erfährt, welches Konto wem gehört. Hat die Schule sie nicht schon vor ihrer Weisung informiert, holt sie das nach, bevor sie die Daten verwendet.",
    "",
    options.addresses
      ? 'E-Mail-Adressen: enthalten, auf die schriftliche Weisung der Schule. Ein Konto ohne E-Mail-Adresse hat "address": null.'
      : "E-Mail-Adressen: nicht enthalten. Die Konten stehen nur mit ihrer Kennung darin, ohne Namen und ohne E-Mail-Adresse.",
    "",
    `Format: ${ExportFormat.summary}. Schema-Version ${Studienbuch.version}.`,
    "",
    "Die Dateien",
    "",
    "- manifest.json: die Schule, der Tag des AVV, der Zeitpunkt des Exports, die Schema-Version, ob E-Mail-Adressen enthalten sind (addresses), und für jede Datei ihre SHA-256-Prüfsumme, bei .jsonl-Dateien auch die Zahl der Zeilen.",
    "- schema.json: die Struktur jeder Tabelle als JSON Schema (Draft 2020-12), unter tables.<Tabelle>.fields. Für dieses Archiv zählen Notebook und Enrollment.",
    "- lines.schema.json: die Struktur der Zeilen von accounts.jsonl und sealed.jsonl als JSON Schema.",
    `- ${file("accounts.jsonl")}: je Konto mit Zugang zur Schule seine Kennung (id) und unter data, wann es angelegt wurde (createdAt), seit wann es Zugang zur Schule hat (admittedAt) und sein Notizbuch an der Schule (notebook)${options.addresses ? ", dazu seine bestätigte E-Mail-Adresse (address)" : ""}. Zeitpunkte stehen in UTC nach ISO 8601.`,
    `- ${file("notebook/Notebook.jsonl")}: je Notizbuch seine Kennung (id und notebook) und unter data seine Schule.`,
    `- ${file("notebook/Enrollment.jsonl")}: die Kurswahlen, je Notizbuch (notebook) und Halbjahr (id), unter data mit Jahrgang, Klasse und den gewählten Kursen.`,
    `- ${file("sealed.jsonl")}: die verschlüsselten Einträge der Notizbücher unverändert, etwa Hausaufgaben, Noten und Fehlzeiten: ihre Kennung (id), ihr Notizbuch (notebook), ihre Version (version), ihr Umschlag (envelope) mit Format, Verfahren, Schlüsselgeneration und Verfasser, und ihr verschlüsselter Inhalt (ct) als Base64.`,
    "",
    "Die verschlüsselten Einträge können nur die Schülerinnen und Schüler selbst lesen, solange ihr Konto besteht, die Schule und Urbs nicht. Ihre Schlüssel liegen nur auf den Geräten der Schülerinnen und Schüler, und dieses Archiv enthält keine Schlüssel und keine Anmeldedaten.",
    "",
    "JSON Lines lesen",
    "",
    'Jede Zeile einer .jsonl-Datei ist ein JSON-Objekt für sich. Die Dateien verweisen über die Kennung des Notizbuchs aufeinander: "notebook" eines Kontos in accounts.jsonl nennt seine Zeilen in den Notizbuch-Dateien und in sealed.jsonl.',
    "",
    "Jede Programmiersprache mit einer JSON-Bibliothek liest die Dateien Zeile für Zeile, das Werkzeug jq auch direkt: jq . accounts.jsonl",
    "Die Prüfsummen im Manifest prüft zum Beispiel: sha256sum accounts.jsonl",
    "",
  ].join("\n");
};

/** The accounts archive of the school's snapshot, which the caller's transaction holds. */
const accountsArchive = (
  school: School.Id,
  exit: SchoolExit.Exit,
  exportedAt: Date,
  addresses: boolean,
) =>
  streamedZip(
    exportedAt,
    [
      { path: "accounts.jsonl", lines: accountLines(school, addresses) },
      { path: "notebook/Notebook.jsonl", lines: notebookLines(school, Notebook.Row.name) },
      { path: "notebook/Enrollment.jsonl", lines: notebookLines(school, Enrollment.Row.name) },
      { path: "sealed.jsonl", lines: sealedLines(school) },
    ],
    (written) =>
      Effect.gen(function* () {
        const files = [
          {
            path: "README.txt",
            bytes: utf8(
              accountsReadme({
                school,
                exportedAt: exportedAt.toISOString(),
                endsOn: exit.endsOn,
                addresses,
                written,
              }),
            ),
          },
          { path: "schema.json", bytes: utf8(ExportFormat.schemaJson()) },
          { path: "lines.schema.json", bytes: utf8(linesSchemaJson) },
        ];

        const manifest = yield* json(AccountsManifest)({
          school,
          avvSignedOn: exit.avvSignedOn,
          exportedAt: exportedAt.toISOString(),
          schemaVersion: Studienbuch.version,
          kind: "accounts",
          addresses,
          files: [
            ...written,
            ...(yield* hashed(files)).map(({ file, hash }) => ({ path: file.path, sha256: hash })),
          ],
        });

        return [...files, { path: "manifest.json", bytes: manifest }];
      }),
  );

export interface AccountsOptions {
  /** The operator who runs it. */
  readonly by: string;
  /** Another run after one on record, for a lost file. */
  readonly again: boolean;
  /** The reference of the school's written instruction naming the addresses, which adds them. */
  readonly addresses: Option.Option<string>;
}

/**
 * Streams the school's accounts archive into `into` and records the run in `account_handover`, in
 * one repeatable-read transaction: a run that fails partway records nothing. Refuses as `make`
 * does, and a school whose account data went out before unless `again`.
 */
export const handOverAccounts = Effect.fn("SchoolExport.handOverAccounts")(function* (
  school: School.Id,
  options: AccountsOptions,
  into: Sink.Sink<void, Uint8Array, never, PlatformError.PlatformError>,
) {
  if (school === DemoSchool.id) return yield* SchoolExit.InventedSchool.make();

  const sql = yield* SqlClient.SqlClient;
  const exportedAt = DateTime.toDateUtc(yield* DateTime.now);
  const addresses = Option.isSome(options.addresses);

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`set transaction isolation level repeatable read`;
      // Runs take turns. `lock table` takes no snapshot, so this one's starts after the run before
      // it committed, and sees that run.
      yield* sql`lock table account_handover in share row exclusive mode`;
      // Until the run is recorded, a change, a cancel or the deletion's start of the exit waits.
      yield* sql`select 1 from school_exit where school_id = ${school} for no key update`;

      const exit = yield* SchoolExit.recordOf(school);

      if (Option.isNone(exit)) return yield* NoExit.make({ school });

      // Its accounts may already be gone, so the archive would hold less than the school's data.
      if (exit.value.deletingSince !== null) return yield* SchoolExit.Deleting.make({ school });

      const last = Arr.last(yield* accountRuns(school));

      if (Option.isSome(last) && !options.again) {
        return yield* HandedOver.make({ school, at: last.value.at.toISOString() });
      }

      const archive = NodeCrypto.createHash("sha256");
      const size = { bytes: 0 };

      yield* accountsArchive(school, exit.value, exportedAt, addresses).pipe(
        Stream.tap((chunk) =>
          Effect.sync(() => {
            archive.update(chunk);
            size.bytes += chunk.length;
          }),
        ),
        Stream.run(into),
      );

      const run = {
        at: exportedAt,
        by: options.by,
        sha256: archive.digest("hex"),
        instruction: Option.getOrNull(options.addresses),
      } satisfies AccountsRun;

      yield* sql`
        insert into account_handover (school_id, at, by, sha256, instruction)
        values (${school}, ${run.at}, ${run.by}, ${run.sha256}, ${run.instruction})
      `;

      return { ...run, bytes: size.bytes };
    }),
  );
});
