/**
 * The format a leaving school gets its data back in (AVV Ziffer 9, Data Act Art. 26(b)): the
 * server's export writes it, and the landing page's register of export formats describes it, both
 * from here.
 */
import { Evolution, type Sync } from "@stu/sync";
import type { Enrollment } from "../notebook/Enrollment.ts";
import type { Notebook } from "../notebook/Notebook.ts";
import { Studienbuch } from "./Studienbuch.ts";

export * as ExportFormat from "./ExportFormat.ts";

/** The legal thread's wording, which the README and the register both name. */
export const summary =
  "JSON (RFC 8259), eine Datei je Tabelle im JSON-Lines-Format, Struktur als JSON Schema";

/** Every readable table but the notebook's own, which live in the School and course spaces. */
export type Table = Exclude<
  Extract<(typeof Studienbuch.tables)[number], Sync.Readable>,
  typeof Notebook.Row | typeof Enrollment.Row
>["name"];

/** What each table's file holds. A new table fails the typecheck until it says. */
export const holds = {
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
} satisfies Record<Table, string>;

const isTable = (name: string): name is Table => Object.hasOwn(holds, name);

/** The tables an export holds, in the registry's order, so the School comes first. */
export const tables = Studienbuch.tables.map(({ name }) => name).filter(isTable);

/** The export's `schema.json`: the registry's published schema of this release, as text. */
export const schemaJson = () =>
  `${JSON.stringify(Evolution.snapshot(Studienbuch.schema), null, 2)}\n`;
