/**
 * The definition API that `packages/core` declares its synced data with: space kinds, tables,
 * mutators (the only writes a client makes) and membership rules. `Sync.schema` collects them with
 * their contract, and each engine checks the result with `Sync.validate` before it starts.
 *
 * ```ts
 * export const Notebook = Sync.spaceKind("notebook", { encryption: "sealed", roles: ["owner"] })
 *
 * export const Row = Sync.table("Homework", {
 *   class: "encrypted",
 *   ids: "random", // `Homework.Id`, a UUIDv4 under the brand `HomeworkId`
 *   fields: { courseId: CourseId, title: NonBlankText, dueOn: PlainDateSchema },
 *   indexes: ["dueOn", "courseId"],
 *   writableBy: { notebook: ["owner"] },
 * })
 *
 * export const create = Sync.mutator("homework.create", {
 *   version: 1,
 *   args: CreateArgs,
 *   error: CourseNotChosen,
 *   writes: [Row], // encrypted, so the device seals its result (`Seal`)
 *   spaces: (args) => [args.notebook],
 *   run: Effect.fn("Homework.create")(function* (args) { ... }),
 * })
 * ```
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import * as Arr from "effect/Array";
import type * as Brand from "effect/Brand";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlError from "effect/sql/SqlError";
import { Ids } from "../protocol/Ids.ts";
import { Attachments } from "./Attachments.ts";
import { Protocol } from "../protocol/Protocol.ts";
import { Refusal } from "../protocol/Refusal.ts";
import { CanonicalJson } from "../transaction/CanonicalJson.ts";
import { Tx } from "../transaction/Tx.ts";
import { Restore } from "./Restore.ts";

export * as Sync from "./Sync.ts";

/** Codecs that need no services, because the device and the server both run them. */
type Portable = Schema.Top & {
  readonly DecodingServices: never;
  readonly EncodingServices: never;
};

// Space kinds

export interface SpaceKind<Name extends string = string, Role extends string = string> {
  readonly name: Name;
  /**
   * `sealed`: the space's encrypted rows travel as envelopes and ciphertext under a key per epoch,
   * which only its members' devices hold. Its readable rows stay readable.
   */
  readonly encryption: "none" | "sealed";
  readonly roles: ReadonlyArray<Role>;
  /** `server`: no client command writes the space. The import and `SyncWriter` do. */
  readonly writtenBy: "members" | "server";
}

export const spaceKind = <const Name extends string, const Role extends string>(
  name: Name,
  options: {
    readonly encryption: SpaceKind["encryption"];
    readonly roles: ReadonlyArray<Role>;
    readonly writtenBy?: SpaceKind["writtenBy"];
  },
): SpaceKind<Name, Role> => ({
  name,
  encryption: options.encryption,
  roles: options.roles,
  writtenBy: options.writtenBy ?? "members",
});

// Tables

/**
 * `readable`: the server stores the row as JSON and runs the mutators that write it again.
 * `encrypted`: the row leaves the device as an envelope and ciphertext, and the device's result
 * is final. The server keeps a space's encrypted rows under one set of ids, so each encrypted
 * table declares how it makes its ids ({@link IdScheme}).
 */
export type Class = "readable" | "encrypted";

/**
 * How an encrypted table makes ids, since a space's encrypted rows share one set on the server:
 * `random`, a caller's UUIDv4 under the brand `<Table>Id`; `onePerSpace` and `spaceId`, one row
 * per space ({@link idIn}); or `perKey`, one row per key ({@link idFor}).
 */
export type IdScheme = "random" | "onePerSpace" | "spaceId" | "perKey";

/**
 * The ids `Tx` takes and gives for rows of `T`: any for a readable table, else ids an encrypted
 * table's scheme made, under the brand `<Table>Id`. A table that may be encrypted and has no known
 * name, such as `Any`, has a brand of its own, so its ids and a named table's never mix.
 */
export type IdOf<T extends Any> = string &
  (T["class"] extends "readable"
    ? unknown
    : Brand.Brand<string extends T["name"] ? "Sync.UnnamedTableId" : `${T["name"]}Id`>);

/** A readable table, whose rows take any id. */
export type Readable = Table<string, Fields, string, "readable">;

export const isReadable = (table: Any): table is Readable => table.class === "readable";

/** Row fields. */
export type Fields = Readonly<Record<string, Portable>>;

/** A device view already has these columns for a row's identity, so no table may declare them. */
export const reservedFields = ["space", "id"] as const;

/** The option {@link table} takes is the only way to a field of this name. */
const filesField = Attachments.field;

type WithoutReservedFields = {
  readonly [field in (typeof reservedFields)[number] | typeof filesField]?: never;
};

/** A table's fields with its attachments, if it takes any. */
type WithAttachments<TableFields extends Fields, Files> = Files extends true
  ? TableFields & { readonly [field in typeof filesField]: typeof Attachments.Files }
  : TableFields;

/**
 * The roles that may write a table, by space kind name. A table without an entry is written by
 * the server only.
 */
export interface WritableBy {
  readonly [kind: string]: ReadonlyArray<string>;
}

export interface Table<
  Name extends string = string,
  TableFields extends Fields = Fields,
  Index extends keyof TableFields & string = keyof TableFields & string,
  TableClass extends Class = Class,
  Scheme extends IdScheme | undefined = IdScheme | undefined,
> {
  readonly name: Name;
  readonly class: TableClass;
  /** How an encrypted table makes its ids. A readable table has none. */
  readonly ids: Scheme;
  /** Whether its rows hold files, in their field `attachments`. */
  readonly attachments: boolean;
  readonly fields: TableFields;
  /** Fields that `Tx.list` can filter on and the device indexes. */
  readonly indexes: ReadonlyArray<Index>;
  readonly writableBy: WritableBy;
  /**
   * The fields whose value stays on the device whose replay took it away unseen (`Replaced`): what
   * a student wrote or drew, not what one tap sets again.
   */
  readonly keeps: ReadonlyArray<string>;
  /** The same for a field of values by key, of which each stays on its own. */
  readonly keepsEach: ReadonlyArray<string>;
  /** The row's JSON codec. Both engines store its encoded side as canonical JSON. */
  readonly codec: Schema.Codec<Schema.Struct.Type<TableFields>, unknown>;
  /** The JSON codec of one indexed field, wrapped in an object so optional fields encode too. */
  indexCodec(index: Index): IndexCodec;
}

export type Any = Table<string, Fields, string>;

// One index's field under its name, which is known only at runtime.
// oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type -- see above
export type IndexCodec = Schema.Codec<Record<string, unknown>, unknown>;

export type Row<T extends Any> = Schema.Struct.Type<T["fields"]>;

export type IndexOf<T extends Any> = T["indexes"][number];

/**
 * An encrypted table declares its id scheme and may keep fields. A readable one has neither, as the
 * server runs its commands again.
 */
type SealedOptions<TableClass extends Class, Scheme, Field> = TableClass extends "encrypted"
  ? {
      readonly ids: Scheme & IdScheme;
      readonly keeps?: ReadonlyArray<Field>;
      readonly keepsEach?: ReadonlyArray<Field>;
    }
  : { readonly ids?: undefined; readonly keeps?: undefined; readonly keepsEach?: undefined };

/** Table names starting with `_` belong to the engine, such as the key boxes of a sealed space. */
export const table = <
  const Name extends string,
  const TableFields extends Fields & WithoutReservedFields,
  const TableClass extends Class,
  const Index extends keyof TableFields & string = never,
  const Scheme extends IdScheme | undefined = undefined,
  const Files extends boolean = false,
>(
  name: Name,
  options: {
    readonly class: TableClass;
    readonly fields: TableFields;
    /** Whether rows hold files, in a field `attachments` of their own: an encrypted table's only. */
    readonly attachments?: Files;
    readonly indexes?: ReadonlyArray<Index>;
    readonly writableBy?: WritableBy;
  } & SealedOptions<TableClass, Scheme, NoInfer<keyof TableFields & string>>,
): Table<Name, WithAttachments<TableFields, Files>, Index, TableClass, Scheme> => {
  const indexCodecs = new Map<string, IndexCodec>();

  // The conditional type adds the field exactly when `Files` is true.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see above
  const fields = (
    options.attachments === true
      ? { ...options.fields, [filesField]: Attachments.Files }
      : options.fields
  ) as WithAttachments<TableFields, Files>;

  return {
    name,
    class: options.class,
    // `ids` is absent exactly when `Scheme` is `undefined`.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see above
    ids: options.ids as Scheme,
    attachments: options.attachments ?? false,
    fields,
    indexes: options.indexes ?? [],
    writableBy: options.writableBy ?? {},
    keeps: options.keeps ?? [],
    keepsEach: options.keepsEach ?? [],
    codec: Schema.toCodecJson(Schema.Struct(fields)),
    indexCodec: (index) => {
      const known = indexCodecs.get(index);

      if (known !== undefined) return known;
      // `index` is a key of the table's fields.
      // oxlint-disable-next-line typescript/no-non-null-assertion -- see above
      const codec = Schema.toCodecJson(Schema.Struct({ [index]: options.fields[index]! }));
      indexCodecs.set(index, codec);

      return codec;
    },
  };
};

/** `ExamSubjects` as `exam-subjects`. */
const kebab = (name: string) =>
  name.replace(/[A-Z]/g, (letter, at: number) => `${at === 0 ? "" : "-"}${letter.toLowerCase()}`);

/**
 * The id of `table`'s one row in `space`: its name in kebab case (`ExamSubjects` as
 * `exam-subjects`), or for `spaceId` the space's own id, which one table of a space kind may have:
 * the profile, whose rows hold it from before the schemes. The server's row key holds the space.
 */
export const idIn = <
  T extends Table<string, Fields, string, "encrypted", "onePerSpace" | "spaceId">,
>(
  table: T,
  space: string,
): IdOf<T> =>
  // The table's scheme makes the id here, which is what the brand of `IdOf` stands for.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see above
  (table.ids === "spaceId" ? space : kebab(table.name)) as IdOf<T>;

/**
 * The id of `table`'s row for `key`: its name in kebab case, a colon and the key. Tx refuses an id
 * longer than `Ids.Id` allows, so the key leaves room for the prefix.
 */
export const idFor = <T extends Table<string, Fields, string, "encrypted", "perKey">>(
  table: T,
  key: string,
): IdOf<T> =>
  // The table's scheme makes the id here, which is what the brand of `IdOf` stands for.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see above
  `${kebab(table.name)}:${key}` as IdOf<T>;

// Mutators

/**
 * How a command reaches the server. `Mutate` sends the arguments, and the server runs the mutator
 * again on its own rows. `Seal` sends the device's result as envelopes and ciphertext, and the
 * server checks what it can see without reading them.
 */
export type Mode = "Mutate" | "Seal";

export type ModeOf<Writes extends ReadonlyArray<Any>> = Writes[number]["class"] extends "encrypted"
  ? "Seal"
  : "Mutate";

/** A command carries one mode, so its tables share one class. */
type OneClass<Writes extends ReadonlyArray<Any>> = "readable" extends Writes[number]["class"]
  ? "encrypted" extends Writes[number]["class"]
    ? "A mutator writes readable tables or encrypted tables, never both"
    : unknown
  : unknown;

export interface Mutator<
  Name extends string = string,
  Args = unknown,
  Own extends { readonly _tag: string } = { readonly _tag: string },
  Writes extends ReadonlyArray<Any> = ReadonlyArray<Any>,
> {
  readonly name: Name;
  /** The arguments' version. A device records it with each command, as `name@version`. */
  readonly version: number;
  /** The arguments' JSON codec. A `Mutate` command carries them in its encoded form. */
  readonly args: Schema.Codec<Args, Schema.Json>;
  /** The JSON codec of the refusals the mutator fails with, each tagged `Area.Reason`. */
  readonly error: Schema.Codec<Own, Schema.Json>;
  /** The JSON codec of every refusal a run ends with: the mutator's own and `Tx`'s. */
  readonly refusal: Schema.Codec<Own | Tx.Refused, Schema.Json>;
  readonly writes: Writes;
  readonly mode: ModeOf<Writes>;
  /**
   * The spaces a command writes, and may read. The engines lock them in sorted order and check
   * that the actor is a member of each before the mutator runs, and {@link mayWrite} for each row
   * it wrote after. A write elsewhere is a defect.
   */
  readonly spaces: (args: Args) => ReadonlyArray<string>;
  /**
   * Reads and writes rows through `Tx` only, and reads no clock, randomness or network: ids and
   * times arrive in the arguments. It runs on the device for every command, and again on the
   * server for `Mutate`. It handles no `Tx` error (`studienbuch/mutator-keeps-tx-errors`).
   */
  readonly run: (args: Args) => Effect.Effect<void, Own | Tx.Error, Tx.Service>;
}

/** Any mutator, with its arguments' type erased. Engines run one through {@link invoke}. */
export interface AnyMutator {
  readonly name: string;
  readonly version: number;
  readonly args: Schema.Codec<unknown, Schema.Json>;
  readonly error: Schema.Codec<{ readonly _tag: string }, Schema.Json>;
  readonly refusal: Schema.Codec<{ readonly _tag: string }, Schema.Json>;
  readonly writes: ReadonlyArray<Any>;
  readonly mode: Mode;
  readonly spaces: (args: never) => ReadonlyArray<string>;
  readonly run: (
    args: never,
  ) => Effect.Effect<void, { readonly _tag: string } | Tx.Error, Tx.Service>;
}

/** A command bound to its decoded arguments. */
export interface Invocation {
  readonly spaces: ReadonlyArray<string>;
  readonly run: Effect.Effect<void, { readonly _tag: string } | Tx.Error, Tx.Service>;
}

/** A command from a newer app than this build. The server answers `Retry`: a deploy race. */
export class NewerVersion extends Schema.TaggedError<
  NewerVersion,
  { readonly brand: unique symbol }
>()("Sync.NewerVersion", { mutator: Schema.String, version: Schema.Int }) {}

/**
 * A command of an older mutator version. Upgrade chains arrive with the first version 2 mutator,
 * and until then the server refuses one as `Sync.InvalidArgs`.
 */
export class OlderVersion extends Schema.TaggedError<
  OlderVersion,
  { readonly brand: unique symbol }
>()("Sync.OlderVersion", { mutator: Schema.String, version: Schema.Int }) {}

/**
 * Decodes a command's arguments as stored in the outbox or sent in `Mutate`, and binds them to its
 * mutator, for the replay on the device and the server's run.
 */
export const invoke = (
  mutator: AnyMutator,
  version: number,
  args: Schema.Json,
): Effect.Effect<Invocation, Schema.SchemaError | NewerVersion | OlderVersion> => {
  if (version > mutator.version) {
    return Effect.fail(NewerVersion.make({ mutator: mutator.name, version }));
  }

  if (version < mutator.version) {
    return Effect.fail(OlderVersion.make({ mutator: mutator.name, version }));
  }

  return Effect.map(Schema.decodeEffect(mutator.args)(args), (decoded) => {
    // The mutator's own codec decoded them, so they are the arguments its functions take.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see above
    const bound = decoded as never;

    return { spaces: mutator.spaces(bound), run: mutator.run(bound) };
  });
};

export const mutator = <
  const Name extends string,
  const Writes extends readonly [Any, ...ReadonlyArray<Any>],
  ArgsSchema extends Portable,
  ErrorSchema extends Portable & { readonly Type: { readonly _tag: string } } = Schema.Never,
>(
  name: Name,
  options: {
    readonly version: number;
    readonly args: ArgsSchema;
    readonly error?: ErrorSchema;
    readonly writes: Writes & OneClass<Writes>;
    readonly spaces: (args: ArgsSchema["Type"]) => ReadonlyArray<string>;
    readonly run: (
      args: ArgsSchema["Type"],
    ) => Effect.Effect<void, ErrorSchema["Type"] | Tx.Error, Tx.Service>;
  },
): Mutator<Name, ArgsSchema["Type"], ErrorSchema["Type"], Writes> => {
  const error = options.error ?? Schema.Never;

  return {
    name,
    version: options.version,
    args: Schema.toCodecJson(options.args),
    error: Schema.toCodecJson(error),
    refusal: Schema.toCodecJson(Schema.Union([error, Tx.Refused])),
    writes: options.writes,
    mode: modeOf(options.writes),
    spaces: options.spaces,
    run: options.run,
  };
};

const modeOf = <Writes extends ReadonlyArray<Any>>(writes: Writes): ModeOf<Writes> =>
  // `OneClass` keeps the classes of `writes` alike, so the first table decides.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see above
  (writes[0]?.class === "encrypted" ? "Seal" : "Mutate") as ModeOf<Writes>;

const decodeReason = Schema.decodeUnknownEffect(Refusal.Reason);

/**
 * A refusal a mutator's run ended with, its own or `Tx`'s, as the server sends it and the device
 * keeps it. Any other error is the mutator's bug and fails the encoding.
 */
const encodeRefusal = (
  mutator: AnyMutator,
  error: { readonly _tag: string },
): Effect.Effect<Refusal.Reason, Schema.SchemaError> =>
  Effect.flatMap(Schema.encodeUnknownEffect(mutator.refusal)(error), decodeReason);

/** The refusals the engines make: `Refusal.Engine`'s, and the device's own from a replay's drafts. */
const Engines = Schema.toCodecJson(Schema.Union([Refusal.Engine, Refusal.Device]));

const isEngines = Schema.is(Engines);
const encodeEngines = Schema.encodeEffect(Engines);
const isOlder = Schema.is(OlderVersion);

/**
 * The database's failure in `cause`. A savepoint whose rollback failed, as after SQLite rolled the
 * whole transaction back on SQLITE_IOERR, ends with it as a defect.
 */
export const databaseFailure = (cause: Cause.Cause<unknown>) =>
  Arr.findFirst(cause.reasons, (reason) => {
    if (Cause.isFailReason(reason) && SqlError.isSqlError(reason.error)) {
      return Option.some(reason.error);
    }

    if (Cause.isDieReason(reason) && SqlError.isSqlError(reason.defect)) {
      return Option.some(reason.defect);
    }

    return Option.none();
  });

/**
 * What a command's failed invocation or run says about it, on the device and the server alike:
 * the refusal it ended with, or `None` for no verdict, and the command waits for a build that
 * gives one. A defect, an interruption and an error outside the codecs, as a newer app's version,
 * are no verdict. The database failing is none either, and fails the caller.
 */
export const verdict = Effect.fnUntraced(function* (
  mutator: AnyMutator,
  version: number,
  cause: Cause.Cause<{ readonly _tag: string }>,
) {
  const database = databaseFailure(cause);

  if (Option.isSome(database)) return yield* database.value;

  const error = Cause.findErrorOption(cause);

  if (Cause.hasDies(cause) || Cause.hasInterrupts(cause) || Option.isNone(error)) {
    return Option.none<Refusal.Reason>();
  }

  // Only decoding the arguments fails with a `SchemaError`: `Tx` reports a row's as `InvalidRow`.
  const refusal =
    isOlder(error.value) || Schema.isSchemaError(error.value)
      ? Refusal.InvalidArgs.make({ mutator: mutator.name, version })
      : error.value;

  return yield* (
    isEngines(refusal)
      ? Effect.flatMap(encodeEngines(refusal), decodeReason)
      : encodeRefusal(mutator, refusal)
  ).pipe(Effect.option);
});

/**
 * Every refusal tag a command of `Mutators` can end with, which a screen names: each mutator's
 * own, `Tx`'s, the server engine's, the device's own (`Refusal.Device`) and the revocation that
 * ends every waiting command.
 */
export type RefusalTag<Mutators extends ReadonlyArray<AnyMutator>> =
  | Mutators[number]["refusal"]["Type"]["_tag"]
  | Refusal.Engine["_tag"]
  | Refusal.Device["_tag"]
  | Protocol.DeviceRevoked["_tag"];

// Who may write

const writers = (table: Any | undefined, kind: string) => table?.writableBy[kind] ?? [];

/**
 * Whether the account's `role` in a space of `kind` may write rows of `table`. Both engines ask
 * for each row a command's run wrote, so a mutator may declare tables it writes only sometimes.
 */
export const mayWrite = (definition: Definition, role: string, kind: string, table: string) =>
  writers(definition.byName.tables.get(table), kind).includes(role);

/**
 * Whether `role` in a space of `kind` may write its encrypted tables, as the server checks a
 * sealed write, whose table it can't see. `validate` keeps one set of those roles per kind, and
 * none in a kind without keys.
 */
export const maySeal = (definition: Definition, role: string, kind: string) =>
  definition.tables.some(
    (table) => table.class === "encrypted" && writers(table, kind).includes(role),
  );

// Membership rules

export interface MembershipRule<From extends Any> {
  /** The kind of the spaces the rule grants. */
  readonly kind: SpaceKind;
  readonly role: string;
  /** A readable table, because the server evaluates the rule on its own rows. */
  readonly from: From;
  /**
   * The spaces whose `role` the members of a space hold, from that space's rows of `from`. The
   * server runs it in every command that writes `from` and applies the difference to the
   * memberships.
   */
  readonly spaces: (rows: ReadonlyArray<Tx.Entry<Row<From>>>) => ReadonlyArray<string>;
}

export const membershipRule = <const Kind extends SpaceKind, const From extends Any>(options: {
  readonly kind: Kind;
  readonly role: Kind["roles"][number];
  readonly from: From;
  readonly spaces: (rows: ReadonlyArray<Tx.Entry<Row<From>>>) => ReadonlyArray<string>;
}): MembershipRule<From> => options;

/** Any membership rule, with its rows' type erased. The server evaluates one through {@link grants}. */
export interface AnyMembershipRule {
  readonly kind: SpaceKind;
  readonly role: string;
  readonly from: Any;
  readonly spaces: (rows: never) => ReadonlyArray<string>;
}

/**
 * The spaces a rule grants the members of `space`, from that space's current rows. It keeps only
 * ids that `existing` reports as spaces of the rule's kind, so an enrollment that names a notebook
 * grants nothing.
 */
export const grants = <E, R>(
  rule: AnyMembershipRule,
  space: string,
  existing: (
    kind: string,
    spaces: ReadonlyArray<string>,
  ) => Effect.Effect<ReadonlyArray<string>, E, R>,
): Effect.Effect<ReadonlyArray<string>, Tx.Error | E, Tx.Service | R> =>
  Effect.flatMap(Tx.Service, (tx) => tx.list(rule.from, space)).pipe(
    // `tx.list` decoded the rows with the rule's own table.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see above
    Effect.map((rows) => [...new Set(rule.spaces(rows as never))]),
    Effect.flatMap((spaces) => existing(rule.kind.name, spaces)),
  );

// The schema

export interface Definition {
  readonly spaceKinds: ReadonlyArray<SpaceKind>;
  readonly tables: ReadonlyArray<Any>;
  readonly mutators: ReadonlyArray<AnyMutator>;
  readonly membership: ReadonlyArray<AnyMembershipRule>;
  readonly byName: {
    readonly spaceKinds: ReadonlyMap<string, SpaceKind>;
    readonly tables: ReadonlyMap<string, Any>;
    /**
     * By mode first, so a `Mutate` command never finds a mutator whose result is sealed. `Seal`'s
     * hold the engine's own as well (`Restore`).
     */
    readonly mutators: { readonly [mode in Mode]: ReadonlyMap<string, AnyMutator> };
  };
  readonly contract: Protocol.Contract;
}

export const schema = (options: {
  /** The definition's version, which the contract carries as `schema`. */
  readonly version: number;
  readonly spaceKinds: ReadonlyArray<SpaceKind>;
  readonly tables: ReadonlyArray<Any>;
  readonly mutators: ReadonlyArray<AnyMutator>;
  readonly membership?: ReadonlyArray<AnyMembershipRule>;
}): Definition => {
  const parts = { ...options, membership: options.membership ?? [] };

  return {
    spaceKinds: parts.spaceKinds,
    tables: parts.tables,
    mutators: parts.mutators,
    membership: parts.membership,
    byName: {
      spaceKinds: byName(parts.spaceKinds),
      tables: byName(parts.tables),
      mutators: {
        Mutate: byName(parts.mutators.filter((mutator) => mutator.mode === "Mutate")),
        Seal: byName([
          ...parts.mutators.filter((mutator) => mutator.mode === "Seal"),
          ...Restore.mutators(parts.tables),
        ]),
      },
    },
    contract: {
      protocol: Protocol.version,
      schema: parts.version,
      hash: hash(describe(parts)),
    },
  };
};

const byName = <A extends { readonly name: string }>(items: ReadonlyArray<A>) =>
  new Map(items.map((item) => [item.name, item]));

const sorted = (names: ReadonlyArray<string>) => [...names].sort();

const sortedBy = <A>(items: ReadonlyArray<A>, key: (item: A) => string) =>
  [...items].sort((left, right) => (key(left) < key(right) ? -1 : 1));

/**
 * Names, not field types: a field never changes its type, and a mutator's arguments change only
 * with its version, so names see every allowed change. JSON Schemas of 15 tables and 15 mutators
 * took 35 ms on Node, which a phone would spend on its JS thread at the first sync.
 */
const describe = (
  parts: Omit<Definition, "byName" | "contract"> & { readonly version: number },
) => ({
  version: parts.version,
  spaceKinds: sortedBy(parts.spaceKinds, (kind) => kind.name),
  tables: sortedBy(parts.tables, (table) => table.name).map((table) => ({
    name: table.name,
    class: table.class,
    fields: sorted(Object.keys(table.fields)),
    indexes: sorted(table.indexes),
    writableBy: table.writableBy,
  })),
  mutators: sortedBy(parts.mutators, (mutator) => mutator.name).map((mutator) => ({
    name: mutator.name,
    version: mutator.version,
    writes: sorted(mutator.writes.map((table) => table.name)),
  })),
  membership: sortedBy(parts.membership, (rule) => `${rule.kind.name} ${rule.from.name}`).map(
    (rule) => ({ kind: rule.kind.name, role: rule.role, from: rule.from.name }),
  ),
});

const hash = (description: ReturnType<typeof describe>) => {
  // Only a name holding U+0000 or a lone surrogate has no canonical form. Its plain JSON text
  // still names the build.
  const text = Result.getOrElse(CanonicalJson.encode(description), () =>
    JSON.stringify(description),
  );

  return bytesToHex(sha256(utf8ToBytes(text))).slice(0, 16);
};

// Validation

export class InvalidDefinition extends Schema.TaggedError<
  InvalidDefinition,
  { readonly brand: unique symbol }
>()("Sync.InvalidDefinition", {
  reason: Schema.Literals([
    // A table name starting with `_`, or a field named `space`, `id` or `attachments`.
    "reserved-name",
    // Two space kinds, tables or mutators with one name.
    "duplicate",
    // A space kind, role or table that the schema doesn't declare.
    "undeclared",
    // A mutator that writes readable and encrypted tables.
    "mixed-classes",
    // A role writing in a space kind only the server writes, or a mutator writing a table no
    // role may write.
    "not-writable",
    // An encrypted table in a space kind without keys, encrypted tables of one kind that
    // different roles write, or a membership rule the server can't read.
    "encryption",
    // A name outside `Ids.Name`, or a mutator version below 1.
    "out-of-bounds",
    // An encrypted table without an id scheme or a readable one with one, a derived id from a
    // name that isn't PascalCase or that `Ids.Id` doesn't fit, or two tables under a space's id.
    "ids",
    // Files on a readable table, whose content the server reads.
    "attachments",
  ]),
  /** Where, such as `table Homework` or `mutator homework.create`. */
  subject: Schema.String,
}) {}

/** The first rule the definition breaks, or the definition. Engines die on a failure at start. */
export const validate = (definition: Definition): Result.Result<Definition, InvalidDefinition> => {
  const first = problems(definition).next();

  return first.done === true ? Result.succeed(definition) : Result.fail(first.value);
};

const fitsName = Schema.is(Ids.Name);

const isName = (name: string): boolean => fitsName(name);

const fitsId = Schema.is(Ids.Id);

/** PascalCase, so that two names never make one id in kebab case. */
const derivable = (table: Any) =>
  /^[A-Z][A-Za-z0-9]*$/.test(table.name) &&
  fitsId(`${kebab(table.name)}${table.ids === "perKey" ? ":" : ""}`);

function* problems(definition: Definition): Generator<InvalidDefinition> {
  const { spaceKinds, tables } = definition.byName;

  const problem = (reason: InvalidDefinition["reason"], subject: string) =>
    InvalidDefinition.make({ reason, subject });

  const mutators = new Set(definition.mutators.map((mutator) => mutator.name));

  for (const [what, items, named] of [
    ["space kind", definition.spaceKinds.length, spaceKinds.size],
    ["table", definition.tables.length, tables.size],
    ["mutator", definition.mutators.length, mutators.size],
  ] as const) {
    if (items !== named) yield problem("duplicate", `${what} names`);
  }

  const names = [
    ...definition.spaceKinds.flatMap((kind) => [kind.name, ...kind.roles]),
    ...definition.tables.map((table) => table.name),
    ...mutators,
  ];

  for (const name of names) {
    if (!isName(name)) yield problem("out-of-bounds", `name ${name}`);
  }

  for (const table of definition.tables) {
    const subject = `table ${table.name}`;

    if (table.name.startsWith("_")) yield problem("reserved-name", subject);

    for (const field of reservedFields) {
      if (Object.hasOwn(table.fields, field)) yield problem("reserved-name", `${subject}.${field}`);
    }

    if (table.attachments && table.class !== "encrypted") yield problem("attachments", subject);

    if (!table.attachments && Object.hasOwn(table.fields, filesField)) {
      yield problem("reserved-name", `${subject}.${filesField}`);
    }

    for (const [name, roles] of Object.entries(table.writableBy)) {
      const kind = spaceKinds.get(name);

      if (kind === undefined) {
        yield problem("undeclared", `${subject} in space kind ${name}`);
        continue;
      }

      for (const role of roles) {
        if (!kind.roles.includes(role)) yield problem("undeclared", `${subject}, role ${role}`);
      }

      if (kind.writtenBy === "server") yield problem("not-writable", `${subject} in ${name}`);

      if (table.class === "encrypted" && kind.encryption !== "sealed") {
        yield problem("encryption", `${subject} in ${name}`);
      }
    }

    if ((table.class === "encrypted") !== (table.ids !== undefined)) yield problem("ids", subject);

    if ((table.ids === "onePerSpace" || table.ids === "perKey") && !derivable(table)) {
      yield problem("ids", subject);
    }
  }

  for (const kind of definition.spaceKinds) {
    // The server sees no table name in a sealed write, so it can check only one set of roles.
    const roleSets = new Set(
      definition.tables
        .filter((table) => table.class === "encrypted")
        .flatMap((table) => {
          const roles = table.writableBy[kind.name];

          return roles === undefined ? [] : [[...roles].sort().join(" ")];
        }),
    );

    if (roleSets.size > 1)
      yield problem("encryption", `roles writing encrypted tables in ${kind.name}`);

    const underSpaceId = definition.tables.filter(
      (table) => table.ids === "spaceId" && Object.hasOwn(table.writableBy, kind.name),
    );

    if (underSpaceId.length > 1) yield problem("ids", `tables under the id of a ${kind.name}`);
  }

  for (const mutator of definition.mutators) {
    const subject = `mutator ${mutator.name}`;

    if (!Number.isSafeInteger(mutator.version) || mutator.version < 1) {
      yield problem("out-of-bounds", `${subject}, version ${mutator.version}`);
    }

    for (const table of mutator.writes) {
      if (tables.get(table.name) !== table)
        yield problem("undeclared", `${subject} writes ${table.name}`);

      if (Object.keys(table.writableBy).length === 0) {
        yield problem("not-writable", `${subject} writes ${table.name}`);
      }
    }

    if (new Set(mutator.writes.map((table) => table.class)).size > 1) {
      yield problem("mixed-classes", subject);
    }
  }

  for (const rule of definition.membership) {
    const subject = `membership rule for ${rule.kind.name} from ${rule.from.name}`;

    if (spaceKinds.get(rule.kind.name) !== rule.kind) yield problem("undeclared", subject);

    if (!rule.kind.roles.includes(rule.role))
      yield problem("undeclared", `${subject}, role ${rule.role}`);

    if (tables.get(rule.from.name) !== rule.from) yield problem("undeclared", subject);

    if (rule.from.class === "encrypted") yield problem("encryption", subject);
  }
}
