/**
 * What a pull leaves on a device, for the tests that write it by hand. It refuses ids the server
 * doesn't make: a made-up one once hid a fault from every test, since a course's space and the course
 * had the same. It is stricter than the server in one point: a test gives no two things one id, where
 * a school named `ma` could have a subject `ma`.
 */
import { Course, CourseOffering, Studienbuch, Term } from "@stu/core";
import { Ids, Sync } from "@stu/sync";
import * as Effect from "effect/Effect";
import * as Hash from "effect/Hash";
import * as Option from "effect/Option";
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

/** Whose id the space of each kind has. */
const spaceOf: Record<Kind, string> = { notebook: "Notebook", school: "School", course: "no row" };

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

const isId = Schema.is(Ids.Id);

const isEntryId = Schema.is(Schema.String.check(Schema.isUUID(4)));

const isCourseSpace = (id: string) => /^course-[\da-f]{32}$/u.test(id);

const json = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const impossible = (what: string) =>
  Effect.die(`${what}. No server sends that (PulledTesting), so a test on it proves nothing.`);

/**
 * How far the pulls of a space have come: `listed` before its first patch, `arriving` during the
 * first pull, `whole` after it, and `again` while the rows of a space that was whole come once more,
 * as after a restore of the server.
 */
export type Stand = "listed" | "arriving" | "whole" | "again";

/** The spaces the account reads, each with its kind, all at one `stand`. */
export const spaces = Effect.fn("PulledTesting.spaces")(function* (
  held: Readonly<Record<string, Kind>>,
  stand: Stand = "arriving",
) {
  const sql = yield* SqlClient.SqlClient;
  const version = stand === "listed" ? null : 1;
  const synced = stand === "whole" ? 0 : null;
  const first = stand === "whole" || stand === "again" ? 0 : null;

  for (const [id, kind] of Object.entries(held)) {
    if ((kind === "course") !== isCourseSpace(id)) {
      return yield* impossible(`The ${kind} space ${id} has an id of another kind`);
    }

    const others = yield* sql<{ readonly tbl: string }>`
      select tbl from base_row where id = ${id} union select tbl from pending_row where id = ${id}
    `;

    const other = others.find(({ tbl }) => whose(tbl) !== spaceOf[kind]);

    if (other !== undefined) {
      return yield* impossible(`The ${kind} space ${id} has the id of a ${other.tbl}`);
    }

    yield* sql`
      insert into sync_space (id, kind, role, version, synced_at, first_synced_at)
      values (${id}, ${kind}, ${kind === "notebook" ? "owner" : "reader"}, ${version}, ${synced}, ${first})
      on conflict (id) do update set version = excluded.version, synced_at = excluded.synced_at,
        first_synced_at = excluded.first_synced_at
    `;
  }
});

const decodeNamed = Schema.decodeUnknownOption(
  Schema.Struct({ courseId: Schema.optional(Course.Id), termId: Schema.optional(Term.Id) }),
);

/** The id the server gives the row, where its space or its data say it. */
const idOf = ([space, table, , data]: Row): string | undefined => {
  const named = Option.getOrUndefined(decodeNamed(data));
  const [courseId, termId] = [named?.courseId, named?.termId];
  const definition = Studienbuch.tables.find((each) => each.name === table);

  if (definition?.class === "encrypted") {
    return definition.ids === "onePerSpace" || definition.ids === "spaceId"
      ? Sync.idIn(definition, space)
      : undefined;
  }

  if (["School", "Notebook"].includes(whose(table))) return space;

  if (table === "Enrollment") return termId;

  return table === "CourseOffering" && courseId !== undefined && termId !== undefined
    ? CourseOffering.idFor(courseId, termId)
    : undefined;
};

const check = Effect.fnUntraced(function* (row: Row) {
  const [space, table, id, data] = row;
  const sql = yield* SqlClient.SqlClient;
  const named = `${table} ${id} in ${space}`;

  if (!isId(id)) return yield* impossible(`${named} has an empty id or one that is too long`);

  const [held] = yield* sql<{
    readonly kind: string;
  }>`select kind from sync_space where id = ${space}`;

  // A test may leave a space out on purpose. Its id still tells a course's from the others.
  const fits =
    held === undefined
      ? isCourseSpace(space) === (kindOf[table] === "course")
      : held.kind === kindOf[table];

  if (!fits) return yield* impossible(`${named} doesn't lie in a ${kindOf[table]}'s space`);

  const courseId = Option.getOrUndefined(decodeNamed(data))?.courseId;

  if (kindOf[table] === "course" && courseId !== undefined && space !== courseSpace(courseId)) {
    return yield* impossible(`${named} lies in the space of another course than ${courseId}`);
  }

  const only = idOf(row);

  if (only !== undefined && id !== only) {
    return yield* impossible(`${named} has the id ${only} on the server`);
  }

  const definition = Studienbuch.tables.find((each) => each.name === table);

  if (definition?.class === "encrypted" && definition.ids === "random" && !isEntryId(id)) {
    return yield* impossible(`${named} has an id that isn't a UUIDv4`);
  }

  if (table === "DeviceName" && !id.startsWith("device-name:")) {
    return yield* impossible(`${named} isn't named after a session (DeviceName.idOf)`);
  }

  const others = yield* sql<{ readonly tbl: string }>`
    select tbl from base_row where id = ${id} union select tbl from pending_row where id = ${id}
    union select case kind when 'school' then 'School' when 'notebook' then 'Notebook'
      else 'course space' end from sync_space where id = ${id}
  `;

  const other = others.find(({ tbl }) => whose(tbl) !== whose(table));

  if (other !== undefined) return yield* impossible(`${named} has the id of a ${other.tbl}`);
});

/**
 * Writes `pulled` as a pull at `version` does. A row the device holds already changes with a later
 * version only, so that two rows of one id in a test's data don't pass as one.
 */
export const rows = Effect.fn("PulledTesting.rows")(function* (
  pulled: ReadonlyArray<Row>,
  version = 1,
) {
  const sql = yield* SqlClient.SqlClient;

  for (const row of pulled) {
    yield* check(row);
    const [space, table, id, data] = row;

    const written = yield* sql`
      insert into base_row (space, tbl, id, version, data)
      values (${space}, ${table}, ${id}, ${version}, ${json(data)})
      on conflict (space, tbl, id) do update set version = excluded.version, data = excluded.data
        where excluded.version > version
      returning 1
    `;

    if (written.length === 0) {
      return yield* impossible(`${table} ${id} in ${space} came at version ${version} before`);
    }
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
