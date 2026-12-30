/**
 * What another device wrote and this one took away unseen (ADR 0060): the replay compares, the
 * command carries it, and once that settles it stands in `sync_replaced` until the student decides.
 * Every function runs inside the caller's transaction.
 */
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Attachments } from "../definition/Attachments.ts";
import { Restore } from "../definition/Restore.ts";
import type { Sync } from "../definition/Sync.ts";
import { CanonicalJson } from "../transaction/CanonicalJson.ts";
import type { Tx } from "../transaction/Tx.ts";
import type { SqliteTx } from "./SqliteTx.ts";

export * as Replaced from "./Replaced.ts";

const rowFields = { space: Schema.String, table: Schema.String, id: Schema.String };

/** The kept values of a row by `Restore.pathOf` their part. */
const Values = Schema.Record(Schema.String, Schema.Json);

type Values = typeof Values.Type;

/** The kept values of a row a command wrote, as its first run met and left them. */
export const Saw = Schema.Struct({ ...rowFields, seen: Values, mine: Values });

export type Saw = typeof Saw.Type;

/** A value a replay took away: where it stood, and the row with it. */
export const Lost = Schema.Struct({ ...rowFields, part: Restore.Part, row: Restore.Stored });

export type Lost = typeof Lost.Type;

/** A lost value the student hasn't decided about yet. */
export interface Kept extends Lost {
  /** When the command that took it away settled, in epoch milliseconds by the device's clock. */
  readonly at: number;
}

/**
 * What names a kept value. An entry and part has one, the newest, and `at` tells it from the one a
 * screen may still show.
 */
export type Key = Pick<Kept, "space" | "table" | "id" | "part" | "at">;

const decodeStored = Schema.decodeEffect(Schema.fromJsonString(Restore.Stored));

// The device's rows are JSON objects it stored itself, so one that isn't is a defect.
const parse = (text: string | null) =>
  text === null ? Effect.succeed(null) : Effect.orDie(decodeStored(text));

/**
 * A row's files count by their blobs, which tells a photo somebody added from one the student saw.
 * Only a delete takes one along: commands add and remove files one by one.
 */
const isFile = (path: string) => path.startsWith(`${Attachments.field}/`);

const filesOf = (row: Restore.Stored): ReadonlyArray<string> =>
  row[Attachments.field] === undefined ? [] : Attachments.hashesOf(JSON.stringify(row));

const values = (table: Sync.Any, row: Restore.Stored | null): Values => {
  if (row === null) return {};

  const all = [
    ...table.keeps.map((field) => [[field], row[field]] as const),
    ...table.keepsEach.flatMap((field) =>
      Object.entries(Restore.entries(row[field])).map(
        ([key, value]) => [[field, key], value] as const,
      ),
    ),
    ...filesOf(row).map((hash) => [[Attachments.field, hash], true] as const),
  ];

  return Object.fromEntries(
    all.flatMap(([part, value]) =>
      value === undefined || value === null ? [] : [[Restore.pathOf(part), value] as const],
    ),
  );
};

/** The paths of `these` whose value `those` don't hold. */
const missing = (these: Values, those: Values) =>
  Object.keys(these).filter((path) => !Equal.equals(these[path], those[path]));

const keeping = (definition: Sync.Definition, name: string) =>
  Option.fromUndefinedOr(definition.byName.tables.get(name)).pipe(
    Option.filter((table) => table.attachments || table.keeps.length + table.keepsEach.length > 0),
    Option.getOrUndefined,
  );

/** Whether both are about one row. */
export const sameRow = (a: Tx.Written, b: Tx.Written) =>
  a.space === b.space && a.table === b.table && a.id === b.id;

/** An entry as it was on screen, as its row stores it: what its table keeps, and its files. */
export interface Shown extends Tx.Written {
  readonly row: Restore.Stored;
}

/** A row the first run left alone: nothing of it was part of what the student pressed for. */
const untouched: Pick<Saw, "seen" | "mine"> = { seen: {}, mine: {} };

/**
 * What the student saw and left in the rows of a command, for its later runs. They saw each row its first
 * run wrote as it found it, or as `shown`, where a screen asked them about it. One shown that this run left
 * alone, as another device had just changed it, may still go in a later one.
 */
export const saw = Effect.fnUntraced(function* (
  definition: Sync.Definition,
  ran: ReadonlyArray<SqliteTx.Written>,
  shown: ReadonlyArray<Shown> = [],
) {
  const found: Array<Saw> = [];

  for (const row of ran) {
    const table = keeping(definition, row.table);

    if (table === undefined) continue;
    const onScreen = shown.find((each) => sameRow(each, row))?.row;
    const seen = values(table, onScreen ?? (yield* parse(row.before)));
    const mine = values(table, yield* parse(row.after));
    found.push({ space: row.space, table: row.table, id: row.id, seen, mine });
  }

  for (const { row, ...entry } of shown) {
    const table = keeping(definition, entry.table);

    if (table === undefined || ran.some((each) => sameRow(each, entry))) continue;
    const seen = values(table, row);
    found.push({ ...entry, seen, mine: seen });
  }

  return found;
});

/**
 * What a run on newer rows took away. `first` is what the command's first run saw and `later` what
 * the device's later commands did. `ran` holds the rows this run wrote and those only the first did.
 */
export const lost = Effect.fnUntraced(function* (
  definition: Sync.Definition,
  first: ReadonlyArray<Saw>,
  later: ReadonlyArray<Saw>,
  ran: ReadonlyArray<SqliteTx.Written>,
) {
  const found: Array<Lost> = [];

  for (const { space, table: name, id, ...texts } of ran) {
    const table = keeping(definition, name);

    if (table === undefined) continue;
    const row = { space, table: name, id };
    const before = yield* parse(texts.before);
    const after = yield* parse(texts.after);
    const was = values(table, before);
    const left = values(table, after);
    const { seen, mine } = first.find((each) => sameRow(each, row)) ?? untouched;
    const unseen = missing(was, seen);
    const counts = (path: string) => after === null || !isFile(path);
    const theirs = missing(was, left).filter((path) => unseen.includes(path) && counts(path));

    if (before !== null && theirs.length > 0) {
      if (after === null) found.push({ ...row, part: [], row: before });
      else {
        for (const path of theirs) found.push({ ...row, part: Restore.partOf(path), row: before });
      }
    }

    if (after === null) continue;
    const changed = missing(mine, seen);

    // A later command of the device that met the value and left another: the student took it back.
    const takenBack = (path: string) =>
      later.some(
        (each) =>
          sameRow(each, row) &&
          Equal.equals(each.seen[path], mine[path]) &&
          missing(each.seen, each.mine).includes(path),
      );

    for (const path of missing(mine, left).filter(counts)) {
      const value = mine[path];

      if (value === undefined || !changed.includes(path) || takenBack(path)) continue;
      const part = Restore.partOf(path);
      found.push({ ...row, part, row: Restore.put(after, part, value) });
    }
  }

  return found;
});

const decodeKept = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      ...rowFields,
      path: Schema.String,
      row: Schema.fromJsonString(Restore.Stored),
      at: Schema.Int,
    }),
  ),
);

const kept = ({ path, ...value }: { readonly path: string } & Omit<Kept, "part">): Kept => ({
  ...value,
  part: Restore.partOf(path),
});

/**
 * Keeps lost values, each in place of an older one of the same entry and part. Only a whole entry
 * keeps its files: beside a lost text they would outlive the day the user removed them.
 */
export const file = Effect.fnUntraced(function* (lost: ReadonlyArray<Lost>, at: number) {
  const sql = yield* SqlClient.SqlClient;

  for (const { space, table, id, part, row } of lost) {
    const data = yield* CanonicalJson.encode(part.length === 0 ? row : Attachments.bare(row)).pipe(
      Effect.fromResult,
      Effect.orDie,
    );

    yield* sql`
      insert into sync_replaced (space, tbl, id, part, data, at)
      values (${space}, ${table}, ${id}, ${Restore.pathOf(part)}, ${data}, ${at})
      on conflict (space, tbl, id, part) do update set data = excluded.data, at = excluded.at
    `;
  }
});

/** The lost values the student hasn't decided about, oldest first. */
export const list = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql`
    select space, tbl as "table", id, part as path, data as row, at from sync_replaced
    order by at, space, tbl, id, part
  `;

  return (yield* Effect.orDie(decodeKept(rows))).map(kept);
});

/** Deletes a kept value and returns it, or `None` when it is gone or a newer one took its place. */
export const take = Effect.fnUntraced(function* ({ space, table, id, part, at }: Key) {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql`
    delete from sync_replaced
    where space = ${space} and tbl = ${table} and id = ${id} and part = ${Restore.pathOf(part)}
      and at = ${at}
    returning space, tbl as "table", id, part as path, data as row, at
  `;

  return Option.map(Option.fromUndefinedOr((yield* Effect.orDie(decodeKept(rows)))[0]), kept);
});

/** The entry of a kept value as the device shows it now, `null` once it is gone. */
export const entry = Effect.fnUntraced(function* ({ space, table, id }: Tx.Written) {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql<{ readonly data: string }>`
    select data from sync_row_view where space = ${space} and tbl = ${table} and id = ${id}
  `;

  return yield* parse(row?.data ?? null);
});

/** How long a lost value waits for the student. */
export const keepFor = 90 * 24 * 60 * 60 * 1000;

/**
 * Deletes the values kept for longer than {@link keepFor}, and those their entry holds again, as
 * after the student wrote one once more on another device. Returns whether there were any.
 */
export const prune = Effect.fnUntraced(function* (definition: Sync.Definition, at: number) {
  let pruned = false;

  for (const each of yield* list) {
    const table = keeping(definition, each.table);
    const now = yield* entry(each);

    const back =
      table !== undefined &&
      now !== null &&
      !missing(values(table, each.row), values(table, now)).some(
        (path) => each.part.length === 0 || path === Restore.pathOf(each.part),
      );

    if (!back && each.at >= at - keepFor) continue;
    yield* take(each);
    pruned = true;
  }

  return pruned;
});
