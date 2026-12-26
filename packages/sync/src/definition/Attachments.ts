/**
 * The files a row holds, such as a homework's photos: one reserved top-level field, `attachments`,
 * that a table turns on with `Sync.table`'s option of that name. The engine reads it from a row's
 * raw JSON whatever the table, so an app that doesn't know a table's attachments yet still keeps
 * their blobs, and no other field can hold one.
 */
import { SealedBlob } from "@stu/e2ee";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export * as Attachments from "./Attachments.ts";

/** The reserved field's name. */
export const field = "attachments";

/**
 * The most files one row may hold, in every table, which `Bounds` refuses a write past. A domain that
 * wants fewer says so in its mutator: a limit in the field would keep an older app from reading a row
 * once the limit rises.
 */
export const maxPerRow = 8;

/** One attached file: the blob's name, the key that opens it, and what a screen lays out by. */
export const Ref = Schema.Struct({
  blob: SealedBlob.Hash,
  key: SealedBlob.Key,
  /** Its media type, such as `image/jpeg`. Open, so an older app still reads a row with a new one. */
  type: Schema.String,
  width: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  height: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
});

export type Ref = typeof Ref.Type;

/** The field as a table with files declares it. */
export const Files = Schema.optional(Schema.Array(Ref).check(Schema.isMaxLength(maxPerRow)));

const decodeListed = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ [field]: Schema.Array(Schema.Unknown) })),
);

const decodeNamed = Schema.decodeUnknownOption(Schema.Struct({ blob: SealedBlob.Hash }));

/** The blobs a row's JSON names, each once. A newer app's file of another shape still counts. */
export const hashesOf = (json: string): ReadonlyArray<string> => [
  ...new Set(
    Option.match(decodeListed(json), {
      onNone: () => [],
      onSome: ({ attachments }) =>
        attachments.flatMap((each) =>
          Option.match(decodeNamed(each), { onNone: () => [], onSome: ({ blob }) => [blob] }),
        ),
    }),
  ),
];

/** A row's JSON without any files. */
export const bare = (row: Readonly<Record<string, Schema.Json>>) => {
  const { [field]: _files, ...rest } = row;

  return rest;
};

/**
 * A row's JSON without its files of blob `hash`, and without the field once it names none. `row`
 * itself if it names no such file.
 */
export const without = (row: Readonly<Record<string, Schema.Json>>, hash: string) => {
  const { [field]: files, ...rest } = row;

  if (!Array.isArray(files)) return row;

  const left = files.filter(
    (each) => !Option.exists(decodeNamed(each), ({ blob }) => blob === hash),
  );

  if (left.length === files.length) return row;

  return left.length === 0 ? rest : { ...rest, [field]: left };
};

/** Whether `other` has files beyond those of `row`, which {@link joined} would add. */
export const lacks = (
  row: Readonly<Record<string, Schema.Json>>,
  other: Readonly<Record<string, Schema.Json>>,
) => joined(row, other) !== row;

/** `row` with the files `other` has beyond its own. `row` itself if there are none. */
export const joined = (
  row: Readonly<Record<string, Schema.Json>>,
  other: Readonly<Record<string, Schema.Json>>,
) => {
  const own = new Set(hashesOf(JSON.stringify(row)));
  const { [field]: files } = row;
  const { [field]: others } = other;

  const more = (Array.isArray(others) ? others : []).filter((each) =>
    Option.exists(decodeNamed(each), ({ blob }) => !own.has(blob)),
  );

  return more.length === 0
    ? row
    : { ...row, [field]: [...(Array.isArray(files) ? files : []), ...more] };
};
