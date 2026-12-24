/**
 * An encrypted row: a plaintext envelope that the server checks, and a ciphertext. The AAD ties the
 * ciphertext to its row, space, key epoch and author. The table name travels inside, padded so the
 * server can't tell a grade from homework by size. A delete has an envelope and no ciphertext.
 *
 * ```text
 * format 1   aad        = "stu.row.v1" || u8(suite) || text(space) || text(id) || u32(keyEpoch)
 *                         || text(author) || text("")
 *            plaintext  = pad(text(table) || UTF-8 of the row's JSON)
 *            ct         = nonce(12) || AES-256-GCM(K_keyEpoch, nonce, plaintext, aad)
 *            pad(x)     = x || 0x80 || 0x00..., to a power of two of at least 1,024 bytes
 *
 * text("") is reserved for shared spaces, whose write rules will need the table in plaintext.
 * The AAD binds no row version against a server that serves an older ciphertext (ADR 0022).
 * ```
 */
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";

import { Bytes } from "../format/Bytes.ts";
import { E2ee } from "../format/E2ee.ts";
import { CryptoSuite } from "../suite/CryptoSuite.ts";
import { SealedRow as SealedRowWire } from "../wire/SealedRow.ts";

export * as SealedRow from "./SealedRow.ts";

/** The format this build writes. */
export const format = 1;

export const Envelope = SealedRowWire.Envelope;

export type Envelope = SealedRowWire.Envelope;

/** `envelope` with the blobs the row names, which its AAD doesn't cover. */
export const naming = (envelope: Envelope, blobs: ReadonlyArray<string>) =>
  Envelope.make({
    format: envelope.format,
    suite: envelope.suite,
    keyEpoch: envelope.keyEpoch,
    author: envelope.author,
    blobs,
  });

/** Where a row lives. The server assigns its version later, so the AAD can't bind that. */
export interface Location {
  readonly space: string;
  readonly id: string;
}

/** The associated data of format 1. */
export const aad = (location: Location, envelope: Envelope) =>
  Result.gen(function* () {
    return Bytes.concat(
      Bytes.label("stu.row.v1"),
      Bytes.u8(envelope.suite),
      yield* Bytes.text(location.space, "row"),
      yield* Bytes.text(location.id, "row"),
      Bytes.u32(envelope.keyEpoch),
      yield* Bytes.text(envelope.author, "row"),
      yield* Bytes.text("", "row"),
    );
  });

/**
 * The smallest padded size. A grade is about 270 bytes and short homework under 256, so a smaller
 * minimum would tell them apart. A 3,000-row notebook takes about 3 MB on the server.
 */
export const minimumPadded = 1024;

/** The size `length` bytes of plaintext pad to: a power of two with room for the 0x80 marker. */
export const paddedLength = (length: number): number => {
  let size = minimumPadded;

  while (size < length + 1) size *= 2;

  return size;
};

export interface Row extends Location {
  readonly table: string;
  /** The row's JSON text, which the engine stores as it is. */
  readonly json: string;
}

export interface Sealed {
  readonly envelope: Envelope;
  readonly ct: Uint8Array;
}

export interface Opened {
  readonly table: string;
  readonly json: string;
}

const nonceLength = 12;
const tagLength = 16;

/** What `ct` adds to the padded plaintext: the nonce before it and the tag after it. */
export const overhead = nonceLength + tagLength;

const decoder = new TextDecoder();

const malformed = (reason: string) => Effect.fail(E2ee.Malformed.make({ format: "row", reason }));

/**
 * Seals a row under the space key of `keyEpoch`. Called once per row on every push, so it carries
 * no span.
 */
export const seal = Effect.fnUntraced(function* (
  row: Row,
  author: string,
  keyEpoch: number,
  key: Redacted.Redacted<Uint8Array>,
) {
  const suite = yield* CryptoSuite.Service;
  const envelope = Envelope.make({ format, suite: CryptoSuite.id, keyEpoch, author });
  const associated = yield* Effect.fromResult(aad(row, envelope));
  const table = yield* Effect.fromResult(Bytes.text(row.table, "row"));
  const json = yield* Effect.fromResult(Bytes.utf8(row.json, "row"));
  const nonce = yield* suite.randomBytes(nonceLength);
  const content = Bytes.concat(table, json);
  const plaintext = Bytes.pad(content, paddedLength(content.length));
  const sealed = yield* suite.aead.seal(Redacted.value(key), nonce, plaintext, associated);

  return { envelope, ct: Bytes.concat(nonce, sealed) } satisfies Sealed;
});

/**
 * Opens a row with the space key of `envelope.keyEpoch`. Any padded size opens, so a later minimum
 * changes nothing for stored rows. Called once per pulled row, untraced.
 */
export const open = Effect.fnUntraced(function* (
  location: Location,
  envelope: Envelope,
  ct: Uint8Array,
  key: Redacted.Redacted<Uint8Array>,
) {
  if (envelope.format !== format || envelope.suite !== CryptoSuite.id) {
    return yield* E2ee.Unsupported.make({
      format: "row",
      version: envelope.format,
      suite: envelope.suite,
    });
  }

  if (ct.length < nonceLength + tagLength + 1) return yield* malformed("short");
  const suite = yield* CryptoSuite.Service;
  const associated = yield* Effect.fromResult(aad(location, envelope));

  const padded = yield* suite.aead
    .open(Redacted.value(key), ct.subarray(0, nonceLength), ct.subarray(nonceLength), associated)
    .pipe(Effect.mapError(() => E2ee.WrongSecret.make({ format: "row" })));

  const plaintext = Bytes.unpad(padded);

  if (plaintext === undefined) return yield* malformed("padding");
  const reader = new Bytes.Reader(plaintext);
  const table = reader.lp();

  if (table === undefined) return yield* malformed("table");

  return { table: decoder.decode(table), json: decoder.decode(reader.rest()) } satisfies Opened;
});
