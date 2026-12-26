/**
 * What a pull leaves on a device, for the tests that write it by hand. It refuses what no server
 * could have sent: a made-up id once hid a fault from every test, since a course's space and the
 * course had the same one.
 */
import { Studienbuch } from "@stu/core";
import { Sync } from "@stu/sync";
import * as Effect from "effect/Effect";
import * as Hash from "effect/Hash";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

export * as PulledTesting from "./PulledTesting.ts";

type Kind = "notebook" | "school" | "course";

type Table = (typeof Studienbuch.tables)[number]["name"];

/** One row as a pull leaves it: its space, table, id and data. */
export type Row = readonly [space: string, table: Table, id: string, data: object];

/** The kind of space that the server keeps each table's rows in. */
const kindOf: Record<Table, Kind> = {
  School: "school",
  SchoolYear: "school",
  Term: "school",
  Subject: "school",
  SchoolClass: "school",
  Course: "school",
  CourseOffering: "school",
  Teacher: "school",
  Room: "school",
  Closure: "school",
  WeekLabel: "school",
  ImportStatus: "school",
  SchoolEnd: "school",
  Lesson: "course",
  Exam: "course",
  Notebook: "notebook",
  NotebookProfile: "notebook",
  Enrollment: "notebook",
  Homework: "notebook",
  Grade: "notebook",
  ExamSubjects: "notebook",
  Absence: "notebook",
  CourseHistory: "notebook",
  DeviceName: "notebook",
};

/** The tables whose rows carry another's id on purpose. Any others with one id are a mix-up. */
const namedAfter = new Map<string, Table>([
  ["ImportStatus", "School"],
  ["SchoolEnd", "School"],
  ["NotebookProfile", "Notebook"],
  ["Enrollment", "Term"],
]);

const whose = (table: string) => namedAfter.get(table) ?? table;

/**
 * The id of a course's space, in the form `Schools.courseSpace` gives it on the server. It is never
 * the course's own id, which is only the space's key there.
 */
export const courseSpace = (course: string) =>
  `course-${[0, 1, 2, 3]
    .map((part) => (Hash.string(`${part} ${course}`) >>> 0).toString(16).padStart(8, "0"))
    .join("")}`;

/** The `number`th id a device could have drawn for an entry, a UUIDv4 as the schemas ask for. */
export const entryId = (number: number) =>
  `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;

const isEntryId = Schema.is(Schema.String.check(Schema.isUUID(4)));

const isCourseSpace = (id: string) => /^course-[\da-f]{32}$/u.test(id);

const json = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const impossible = (what: string) =>
  Effect.die(`${what}. No server sends that (PulledTesting), so a test on it proves nothing.`);

/** The spaces the account reads, each with its kind. `whole` once their first pull has ended. */
export const spaces = Effect.fn("PulledTesting.spaces")(function* (
  held: Readonly<Record<string, Kind>>,
  { whole = false }: { readonly whole?: boolean } = {},
) {
  const sql = yield* SqlClient.SqlClient;
  const at = whole ? 0 : null;

  for (const [id, kind] of Object.entries(held)) {
    if ((kind === "course") !== isCourseSpace(id)) {
      return yield* impossible(`The ${kind} space ${id} has an id of another kind`);
    }

    yield* sql`
      insert into sync_space (id, kind, role, version, synced_at, first_synced_at)
      values (${id}, ${kind}, ${kind === "notebook" ? "owner" : "reader"}, 1, ${at}, ${at})
      on conflict (id) do update
      set synced_at = excluded.synced_at, first_synced_at = excluded.first_synced_at
    `;
  }
});

const check = Effect.fnUntraced(function* ([space, table, id]: Row) {
  const sql = yield* SqlClient.SqlClient;
  const named = `${table} ${id} in ${space}`;

  const [held] = yield* sql<{
    readonly kind: string;
  }>`select kind from sync_space where id = ${space}`;

  const kind = held?.kind ?? (isCourseSpace(space) ? "course" : undefined);

  if (kind !== undefined && kind !== kindOf[table]) {
    return yield* impossible(
      `${named} is a ${kind}'s space, and its rows lie in a ${kindOf[table]}'s`,
    );
  }

  const definition = Studienbuch.tables.find((each) => each.name === table);

  if (definition?.class === "encrypted") {
    if (definition.ids === "random" && !isEntryId(id)) {
      return yield* impossible(`${named} has an id that isn't a UUIDv4`);
    }

    if (definition.ids === "onePerSpace" || definition.ids === "spaceId") {
      const only: string = Sync.idIn(definition, space);

      if (id !== only) return yield* impossible(`${named} is the space's only one, under ${only}`);
    }
  }

  const others = yield* sql<{ readonly tbl: string }>`
    select tbl from base_row where id = ${id} union select tbl from pending_row where id = ${id}
    union select 'School' from sync_space where id = ${id} and kind = 'school'
    union select 'Notebook' from sync_space where id = ${id} and kind = 'notebook'
  `;

  const other = others.find(({ tbl }) => whose(tbl) !== whose(table));

  if (other !== undefined) return yield* impossible(`${named} has the id of a ${other.tbl}`);
});

/** Writes `rows` as a pull at `version` does. */
export const rows = Effect.fn("PulledTesting.rows")(function* (
  pulled: ReadonlyArray<Row>,
  version = 1,
) {
  const sql = yield* SqlClient.SqlClient;

  for (const row of pulled) {
    yield* check(row);
    const [space, table, id, data] = row;
    yield* sql`
      insert into base_row (space, tbl, id, version, data)
      values (${space}, ${table}, ${id}, ${version}, ${json(data)})
      on conflict (space, tbl, id) do update set version = excluded.version, data = excluded.data
    `;
  }
});

/** Writes `rows` as the outbox does for changes the server hasn't confirmed. */
export const waiting = Effect.fn("PulledTesting.waiting")(function* (written: ReadonlyArray<Row>) {
  const sql = yield* SqlClient.SqlClient;

  for (const row of written) {
    yield* check(row);
    const [space, table, id, data] = row;
    yield* sql`
      insert into pending_row (space, tbl, id, data) values (${space}, ${table}, ${id}, ${json(data)})
    `;
  }
});
