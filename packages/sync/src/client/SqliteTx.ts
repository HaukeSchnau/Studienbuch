/**
 * The device's `Tx`: reads see the server's rows with the outbox's effect on top, writes go to the
 * overlay. The same SQL runs on every SQLite build the app ships (expo-sqlite on iOS and Android,
 * Effect's wasm client on the web), so it stays within SQLite 3.50.
 *
 * Run it inside the transaction that also writes the outbox:
 *
 * ```ts
 * sql.withTransaction(mutator.run(args).pipe(Effect.provide(SqliteTx.layer(runner))))
 * ```
 */
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as SqlClient from "effect/sql/SqlClient";
import type { Sync } from "../definition/Sync.ts";
import { Tx } from "../transaction/Tx.ts";

export * as SqliteTx from "./SqliteTx.ts";

/**
 * A readable command runs again on the server, which holds encrypted rows only as ciphertext, so
 * its mutator may not read them on the device either: it would copy plaintext into a readable row.
 */
const readableOnly = (tx: Tx.Interface, runner: Tx.Runner): Tx.Interface => {
  if (runner.writes.some((table) => table.class === "encrypted")) return tx;

  const refuse = (table: Sync.Any) =>
    table.class === "encrypted"
      ? Effect.die(`A readable command read the encrypted table ${table.name}`)
      : Effect.void;

  return {
    ...tx,
    get: (table, space, id) => Effect.andThen(refuse(table), tx.get(table, space, id)),
    list: (table, space, where) => Effect.andThen(refuse(table), tx.list(table, space, where)),
  };
};

/** The device's `Tx` for a command of the signed-in account. */
export const make = Effect.fnUntraced(function* (runner: Tx.Runner) {
  return readableOnly(Tx.make(store(yield* SqlClient.SqlClient, runner)), runner);
});

export const layer = (runner: Tx.Runner) => Layer.effect(Tx.Service, make(runner));

/** A row a transaction wrote, with its JSON from before and after, `null` for no row. */
export interface Written extends Tx.Written {
  readonly before: string | null;
  readonly after: string | null;
}

/**
 * The device's `Tx`, the rows it wrote so far (`Tx.tracked`) and a row's JSON as it is now. The
 * engine checks the roles of the spaces written, invalidates their tables and compares what a
 * replay took away (`Replaced`).
 */
export const tracked = Effect.fnUntraced(function* (runner: Tx.Runner) {
  const own = store(yield* SqlClient.SqlClient, runner);
  /** Each row's JSON as this transaction first met it: `Tx` reads most rows before it writes them. */
  const met = new Map<string, string | null>();
  const left = new Map<string, string | null>();
  const key = (space: string, table: string, id: string) => JSON.stringify([space, table, id]);

  const read: Tx.Store["read"] = (space, table, id) =>
    Effect.tap(own.read(space, table, id), (found) =>
      Effect.sync(() => {
        const at = key(space, table, id);

        if (!met.has(at)) met.set(at, Option.getOrNull(found));
      }),
    );

  const { tx, written } = Tx.tracked({
    ...own,
    read,
    write: (space, table, id, data) =>
      Effect.suspend(() => {
        const at = key(space, table, id);
        const write = own.write(space, table, id, data);
        left.set(at, data);

        return met.has(at) ? write : Effect.andThen(read(space, table, id), write);
      }),
  });

  return {
    tx: readableOnly(tx, runner),
    written: (): ReadonlyArray<Written> =>
      written().map((row) => {
        const at = key(row.space, row.table, row.id);

        return { ...row, before: met.get(at) ?? null, after: left.get(at) ?? null };
      }),
    now: ({ space, table, id }: Tx.Written) =>
      Effect.map(own.read(space, table, id), Option.getOrNull),
  };
});

const store = (sql: SqlClient.SqlClient, runner: Tx.Runner): Tx.Store => ({
  ...runner,
  location: "client",

  read: (space, table, id) =>
    sql<{ readonly data: string }>`
      select data from sync_row_view where space = ${space} and tbl = ${table} and id = ${id}
    `.pipe(Effect.map((rows) => Option.map(Option.fromNullishOr(rows[0]), (row) => row.data))),

  list: (space, table, filter) =>
    filter === undefined
      ? sql<{ readonly id: string; readonly data: string }>`
          select id, data from sync_row_view where space = ${space} and tbl = ${table}
          order by id
        `
      : listByIndex(sql, space, table, filter),

  write: (space, table, id, data) =>
    sql`
      insert into pending_row (space, tbl, id, data) values (${space}, ${table}, ${id}, ${data})
      on conflict (space, tbl, id) do update set data = excluded.data
    `.pipe(Effect.asVoid),
});

/**
 * `->` compares the field's JSON text, which is exact because rows are stored canonical. `->>`
 * alone would match `true` against `1` and an object against a string holding its JSON, but the
 * device's index on a scalar field is on `->>` (`DeviceSchema`), so the query names both. SQLite
 * uses a partial expression index only when the query repeats the table name and path as literals.
 */
const listByIndex = (
  sql: SqlClient.SqlClient,
  space: string,
  table: string,
  filter: Tx.StoreFilter,
) => {
  const path = literal(indexPath(filter.field));

  return sql.unsafe<{ readonly id: string; readonly data: string }>(
    `select id, data from sync_row_view
     where space = ? and tbl = ${literal(table)} and data ->> ${path} = ? and data -> ${path} = ?
     order by id`,
    [space, scalar(filter), filter.json],
  );
};

/** The JSON path of a top-level field, as the device's views and indexes write it. */
export const indexPath = (field: string) => `$."${field}"`;

const literal = (text: string) => `'${text.replaceAll("'", "''")}'`;

// What `->>` returns for a JSON value: text, a number, 1 or 0 for a boolean, the JSON text of an
// object or array.
const scalar = (filter: Tx.StoreFilter): string | number => {
  const { value } = filter;

  if (Predicate.isString(value) || Predicate.isNumber(value)) return value;

  if (Predicate.isBoolean(value)) return value ? 1 : 0;

  return filter.json;
};
