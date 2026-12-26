/**
 * An encrypted file, such as a photo: a ciphertext named by its hash, under a random key that travels
 * in the rows naming it. The AAD names no row, so a photo moves between rows as it is; the random key
 * already ties it to them.
 *
 * ```text
 * stu.blob.v1  key    = 32 random bytes, one per blob
 *              ct     = nonce(12) || AES-256-GCM(key, nonce, pad(bytes), "stu.blob.v1")
 *              pad(x) = x || 0x80 || 0x00..., to a multiple of 65,536 bytes, at most 4 MiB
 *              hash   = lowercase hex SHA-256 of ct
 * ```
 */
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Hex from "effect/encoding/Hex";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { Bytes } from "../format/Bytes.ts";
import { E2ee } from "../format/E2ee.ts";
import { CryptoSuite } from "../suite/CryptoSuite.ts";
import { SealedBlob as SealedBlobWire } from "../wire/SealedBlob.ts";

export * as SealedBlob from "./SealedBlob.ts";

export const Hash = SealedBlobWire.Hash;

export const Key = SealedBlobWire.Key;

const label = Bytes.label("stu.blob.v1");
const keyLength = 32;
const nonceLength = 12;
const tagLength = 16;

/** Padded sizes are multiples of this, so a size tells the server little about a photo. */
export const step = 65_536;

/** The largest padded content. */
export const maxPadded = 4 * 1024 * 1024;

/** What `ct` adds to the padded content: the nonce before it and the tag after it. */
export const overhead = nonceLength + tagLength;

/** The largest ciphertext, which the server stores and no more. */
export const maxSealed = maxPadded + overhead;

/** Whether `seal` makes ciphertexts of `length` bytes, which is all the server can check of one. */
export const isSealedLength = (length: number): boolean =>
  length > overhead && length <= maxSealed && (length - overhead) % step === 0;

/** The file has more bytes than a blob holds. */
export class TooLarge extends Schema.TaggedError<TooLarge, { readonly brand: unique symbol }>()(
  "SealedBlob.TooLarge",
  { bytes: Schema.Int },
) {}

export interface Sealed {
  readonly hash: string;
  readonly key: string;
  readonly ct: Uint8Array;
}

/** The name of a ciphertext, which a device compares before it keeps a download. */
export const hashOf = Effect.fnUntraced(function* (ct: Uint8Array) {
  return Hex.encode(yield* (yield* CryptoSuite.Service).sha256(ct));
});

/** Seals a file under a new random key. */
export const seal = Effect.fn("SealedBlob.seal")(function* (bytes: Uint8Array) {
  const padded = Math.ceil((bytes.length + 1) / step) * step;

  if (padded > maxPadded) return yield* TooLarge.make({ bytes: bytes.length });
  const suite = yield* CryptoSuite.Service;
  const key = yield* suite.randomBytes(keyLength);
  const nonce = yield* suite.randomBytes(nonceLength);

  const ct = Bytes.concat(
    nonce,
    yield* suite.aead.seal(key, nonce, Bytes.pad(bytes, padded), label),
  );

  return { hash: yield* hashOf(ct), key: Base64Url.encode(key), ct } satisfies Sealed;
});

const malformed = (reason: string) => Effect.fail(E2ee.Malformed.make({ format: "blob", reason }));

/** Opens a ciphertext with the key its row holds. */
export const open = Effect.fn("SealedBlob.open")(function* (key: string, ct: Uint8Array) {
  const raw = Base64Url.decode(key);

  if (Result.isFailure(raw) || raw.success.length !== keyLength) return yield* malformed("key");

  if (!isSealedLength(ct.length)) return yield* malformed("length");
  const suite = yield* CryptoSuite.Service;

  const padded = yield* suite.aead
    .open(raw.success, ct.subarray(0, nonceLength), ct.subarray(nonceLength), label)
    .pipe(Effect.mapError(() => E2ee.WrongSecret.make({ format: "blob" })));

  return Bytes.unpad(padded) ?? (yield* malformed("padding"));
});
