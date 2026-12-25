/**
 * The engine's own commands: `sync.restore.<table>` writes back a value of an encrypted row that a
 * replay took away unseen (`Replaced`). A `Seal` travels without a name, so neither the contract
 * nor the server knows them, and a build before the table sends the drafts a newer one left.
 */
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Tx } from "../transaction/Tx.ts";
import type { Sync } from "./Sync.ts";

export * as Restore from "./Restore.ts";

const prefix = "sync.restore.";

export const nameOf = (table: string) => `${prefix}${table}`;

export const isOne = (mutator: string) => mutator.startsWith(prefix);

/** A row's JSON as it is stored, with the fields only a newer app declares. */
export const Stored = Schema.Record(Schema.String, Schema.Json);

export type Stored = typeof Stored.Type;

/** Where in a row a value stands: its field, then the key for a field kept by key. `[]` is the row. */
export const Part = Schema.Array(Schema.String);

export type Part = typeof Part.Type;

/** A part as text, such as `teacherSignatures/ma`. A field's name holds no slash. */
export const pathOf = (part: Part) => part.join("/");

export const partOf = (path: string): Part => {
  const slash = path.indexOf("/");

  if (slash === -1) return path === "" ? [] : [path];

  return [path.slice(0, slash), path.slice(slash + 1)];
};

const isStored = Schema.is(Stored);

/** The entries of a field kept by key, none where it is absent. */
export const entries = (field: Schema.Json | undefined): Stored => (isStored(field) ? field : {});

/** `row` with `value` at `part`. */
export const put = (row: Stored, [field, key]: Part, value: Schema.Json): Stored =>
  field === undefined
    ? entries(value)
    : { ...row, [field]: key === undefined ? value : { ...entries(row[field]), [key]: value } };

/** What `row` holds at `part`. */
const at = (row: Stored, [field, key]: Part): Schema.Json | undefined =>
  field === undefined ? row : key === undefined ? row[field] : entries(row[field])[key];

export const Args = Schema.Struct({
  space: Schema.String,
  id: Schema.String,
  part: Part,
  /** The row as it was with the value. An entry deleted since comes back as this. */
  row: Stored,
});

const codec = Schema.toCodecJson(Stored);

/** `table`, read and written as stored, so a field this build doesn't declare comes back too. */
const asStored = (table: Sync.Any): Sync.Any => ({ ...table, fields: {}, codec });

/** The commands for the encrypted ones of `tables`. */
export const mutators = (tables: ReadonlyArray<Sync.Any>): ReadonlyArray<Sync.AnyMutator> =>
  tables.flatMap((each) => (each.class === "encrypted" ? [mutator(asStored(each))] : []));

const mutator = (table: Sync.Any): Sync.AnyMutator => ({
  name: nameOf(table.name),
  version: 1,
  args: Schema.toCodecJson(Args),
  error: Schema.toCodecJson(Schema.Never),
  refusal: Schema.toCodecJson(Tx.Refused),
  writes: [table],
  mode: "Seal",
  spaces: (args: typeof Args.Type) => [args.space],
  run: Effect.fn("Restore.run")(function* (args: typeof Args.Type) {
    const tx = yield* Tx.Service;
    // The row had this id before, so the table's scheme made it.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see above
    const id = args.id as Sync.IdOf<Sync.Any>;
    const held = Option.filter(yield* tx.get(table, args.space, id), isStored);
    const value = at(args.row, args.part);

    yield* tx.put(
      table,
      args.space,
      id,
      Option.isNone(held) || value === undefined ? args.row : put(held.value, args.part, value),
    );
  }),
});
