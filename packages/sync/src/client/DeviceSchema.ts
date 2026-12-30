/**
 * The device's SQLite schema as Drizzle declarations, derived from the synced tables, so one
 * definition in `packages/core` drives the device's storage and its typed queries. Each synced
 * table is a view over two engine tables of JSON rows, because the device never writes one
 * directly: the server fills `base_row`, the outbox fills `pending_row`.
 *
 * ```ts
 * // The schema file drizzle-kit reads next to `EngineTables.ts`. Each entity is a named export.
 * export const { base_row, pending_row, sync_row_view, Homework } = DeviceSchema.make([Homework.Row]);
 * // A typed read:
 * db.select().from(Homework).where(eq(Homework.courseId, courseId)).orderBy(Homework.dueOn)
 * ```
 */
import {
  customType,
  integer,
  primaryKey,
  sqliteTable,
  sqliteView,
  text,
} from "drizzle-orm/sqlite-core";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";
import type { Sync } from "../definition/Sync.ts";
import { Ids } from "../protocol/Ids.ts";
import { SqliteTx } from "./SqliteTx.ts";

export * as DeviceSchema from "./DeviceSchema.ts";

/**
 * How a field appears as a view column. Scalars come out of `->>` as SQL values, so queries can
 * compare and sort them. Anything else comes out of `->` as JSON text and is parsed, because `->>`
 * would return a string field and an object field holding the same text identically.
 */
export type Kind = "text" | "number" | "boolean" | "json";

export const kindOf = (field: Schema.Constraint): Kind =>
  scalarKind(SchemaAST.toEncoded(Schema.toCodecJson(field).ast)) ?? "json";

const scalarKind = (ast: SchemaAST.AST): Exclude<Kind, "json"> | undefined => {
  if (ast._tag === "String" || ast._tag === "TemplateLiteral") return "text";

  if (ast._tag === "Number") return "number";

  if (ast._tag === "Boolean") return "boolean";

  if (ast._tag === "Literal") {
    const { literal } = ast;

    if (Predicate.isString(literal)) return "text";

    if (Predicate.isNumber(literal)) return "number";

    return Predicate.isBoolean(literal) ? "boolean" : undefined;
  }

  if (ast._tag !== "Union") return undefined;

  const kinds = new Set(
    ast.types
      .filter((member) => member._tag !== "Null" && member._tag !== "Undefined")
      .map(scalarKind),
  );

  const [kind] = kinds;

  return kinds.size === 1 ? kind : undefined;
};

// Drizzle hands a custom column its driver value untyped, and the view's column type is the
// contract for what comes out.
/* oxlint-disable anti-slop/no-unknown-parameters, anti-slop/no-unknown-returns, typescript/no-unsafe-type-assertion -- see above */
const fromDriver: Record<Kind, (value: unknown) => unknown> = {
  text: (value) => value,
  number: (value) => value,
  boolean: (value) => value === 1,
  // `->` hands out JSON text that SQLite produced from a canonical row.
  json: (value) => JSON.parse(value as string),
};
/* oxlint-enable anti-slop/no-unknown-parameters, anti-slop/no-unknown-returns, typescript/no-unsafe-type-assertion */

type Encoded<F extends Schema.Constraint> = F["Encoded"];

type Column<F extends Schema.Constraint> = ReturnType<
  ReturnType<
    typeof customType<{
      data: Exclude<Encoded<F>, null | undefined>;
      driverData: unknown;
      notNull: null extends Encoded<F> ? false : undefined extends Encoded<F> ? false : true;
    }>
  >
>;

const column = <F extends Schema.Constraint>(name: string, field: F): Column<F> => {
  const kind = kindOf(field);

  const builder = customType({
    dataType: () => (kind === "number" ? "real" : kind === "boolean" ? "integer" : "text"),
    fromDriver: fromDriver[kind],
  })(name);

  // Drizzle can't type a column built from a runtime schema; `Column<F>` computes it from the field.
  // oxlint-disable-next-line anti-slop/no-chained-type-assertions, typescript/no-unsafe-type-assertion -- see above
  return builder as unknown as Column<F>;
};

const literal = (text: string) => `'${text.replaceAll("'", "''")}'`;

const fieldExpression = (name: string, field: Schema.Constraint) =>
  `data ${kindOf(field) === "json" ? "->" : "->>"} ${literal(SqliteTx.indexPath(name))}`;

/** One synced table as a typed view: `space`, `id` and a column per field. */
export const view = <T extends Sync.Any>(table: T) => {
  const fields = Object.entries(table.fields);

  const columns = {
    space: text("space").$type<Ids.SpaceId>().notNull(),
    id: text("id").notNull(),
    // Object.fromEntries loses the per-field column types that `column` computed.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see above
    ...(Object.fromEntries(fields.map(([name, field]) => [name, column(name, field)])) as {
      [K in keyof T["fields"]]: Column<T["fields"][K]>;
    }),
  };

  // `derived` builds it, so drizzle-kit leaves it out of the migrations.
  return sqliteView(table.name, columns).existing();
};

const viewQuery = (table: Sync.Any) => {
  const select = ["space", "id"]
    .concat(
      Object.entries(table.fields).map(
        ([name, field]) => `${fieldExpression(name, field)} as "${name}"`,
      ),
    )
    .join(", ");

  return `select ${select} from sync_row_view where tbl = ${literal(table.name)}`;
};

const decodeIdentity = Schema.decodeUnknownEffect(
  Schema.Struct({ space: Ids.HeldSpaceId, id: Schema.String }),
);

/** A row's values in its columns' order, which a later read of the same columns compares. */
type Values = ReadonlyArray<unknown>;

const sameValues = (self: Values, that: Values) =>
  self.length === that.length &&
  self.every((value, index) => value === that[index] || Equal.equals(value, that[index]));

/**
 * Decodes rows of `table`'s view, as `db.select().from(view)` returns them. A field's `null` reads
 * as absent where the field is optional. Make it once per table, outside the query: a row whose
 * columns match the last call's comes back as the same object without decoding again.
 */
export const decodeView = <Fields extends Sync.Fields>(
  table: Sync.Table<string, Fields, string>,
) => {
  const decodeFields = Schema.decodeUnknownEffect(table.codec);

  const optional = new Set(
    Object.entries(table.fields).flatMap(([name, field]) =>
      SchemaAST.isOptional(field.ast) ? [name] : [],
    ),
  );

  const decodeRow = (names: ReadonlyArray<string>, values: Values) =>
    Effect.zipWith(
      decodeIdentity(Object.fromEntries(names.map((name, index) => [name, values[index]]))),
      decodeFields(
        Object.fromEntries(
          names.flatMap((name, index) =>
            values[index] !== null || !optional.has(name) ? [[name, values[index]]] : [],
          ),
        ),
      ),
      (identity, fields) => ({ ...identity, ...fields }),
    );

  type Decoded = Effect.Success<ReturnType<typeof decodeRow>>;

  let last = {
    columns: "",
    rows: new Map<string, { readonly values: Values; readonly decoded: Decoded }>(),
  };

  return (rows: ReadonlyArray<object>) => {
    const names = rows.length === 0 ? [] : Object.keys(rows[0] ?? {});
    const columns = names.join();
    const known = columns === last.columns ? last.rows : undefined;
    const [spaceAt, idAt] = [names.indexOf("space"), names.indexOf("id")];

    return Effect.forEach(
      rows,
      (row) => {
        const values = Object.values(row);
        const key = JSON.stringify([values[spaceAt], values[idAt]]);
        const kept = known?.get(key);

        return kept !== undefined && sameValues(kept.values, values)
          ? Effect.succeed({ key, values, decoded: kept.decoded })
          : Effect.map(decodeRow(names, values), (decoded) => ({ key, values, decoded }));
      },
      { concurrency: 1 },
    ).pipe(
      Effect.map((read) => {
        last = {
          columns,
          rows: new Map(read.map(({ key, values, decoded }) => [key, { values, decoded }])),
        };

        return read.map(({ decoded }) => decoded);
      }),
    );
  };
};

/**
 * The `Reactivity` keys of the engine's own tables, which their queries follow. Synced tables use
 * their names as keys.
 */
export const keys = {
  outbox: "sync_outbox",
  refusals: "sync_rejected_command",
  replaced: "sync_replaced",
  spaces: "sync_space",
  rejoin: "sync_rejoin",
  blobs: "sync_blob",
} as const;

const rowView = `select space, tbl, id, data from pending_row where data is not null
      union all
      select space, tbl, id, data from base_row as base
      where not exists (
        select 1 from pending_row as pending
        where pending.space = base.space and pending.tbl = base.tbl and pending.id = base.id
      )`;

/** A view or index the device builds from the running code, with its SQL as `sqlite_schema` keeps it. */
export interface Derived {
  readonly type: "view" | "index";
  readonly name: string;
  readonly sql: string;
}

/**
 * The views, `sync_row_view` first, and the partial indexes that repeat a view's expression, so
 * SQLite uses them through it, and end with the id for `Tx.list`'s order. Each build makes its own
 * at open, so a rollback reads its own columns. The SQL is drizzle-kit's, as the old migrations hold.
 */
export const derived = (tables: ReadonlyArray<Sync.Any>): ReadonlyArray<Derived> => [
  { type: "view", name: "sync_row_view", sql: `CREATE VIEW \`sync_row_view\` AS ${rowView}` },
  ...tables.map((table) => ({
    type: "view" as const,
    name: table.name,
    sql: `CREATE VIEW \`${table.name}\` AS ${viewQuery(table)}`,
  })),
  ...["base_row", "pending_row"].flatMap((rowTable) =>
    tables.flatMap((table) =>
      table.indexes.map((field) => {
        const name = `${rowTable}_${table.name}_${field}`;
        // An index is a key of its table's fields.
        // oxlint-disable-next-line typescript/no-non-null-assertion -- see above
        const expression = fieldExpression(field, table.fields[field]!);

        return {
          type: "index" as const,
          name,
          sql: `CREATE INDEX \`${name}\` ON \`${rowTable}\` (space,${expression},id) WHERE tbl = ${literal(table.name)}`,
        };
      }),
    ),
  ),
];

export const make = <const Tables extends ReadonlyArray<Sync.Any>>(tables: Tables) => {
  const base_row = sqliteTable(
    "base_row",
    {
      space: text().notNull(),
      tbl: text().notNull(),
      id: text().notNull(),
      version: integer().notNull(),
      data: text().notNull(),
    },
    (row) => [primaryKey({ columns: [row.space, row.tbl, row.id] })],
  );

  // `data` is null for a row the outbox deleted.
  const pending_row = sqliteTable(
    "pending_row",
    { space: text().notNull(), tbl: text().notNull(), id: text().notNull(), data: text() },
    (row) => [primaryKey({ columns: [row.space, row.tbl, row.id] })],
  );

  const sync_row_view = sqliteView("sync_row_view", {
    space: text().notNull(),
    tbl: text().notNull(),
    id: text().notNull(),
    data: text().notNull(),
  }).existing();

  // Object.fromEntries loses each view's type, which `view<T>` computed per table.
  // oxlint-disable-next-line anti-slop/no-chained-type-assertions, typescript/no-unsafe-type-assertion -- see above
  const views = Object.fromEntries(tables.map((table) => [table.name, view(table)])) as unknown as {
    [T in Tables[number] as T["name"]]: ReturnType<typeof view<T>>;
  };

  return { base_row, pending_row, sync_row_view, ...views };
};
