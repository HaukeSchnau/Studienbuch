// `@stu/e2ee/schemas` exports this module to the console and packages/api, which must not bundle
// the crypto, so it imports neither noble nor `suite/`. `rows/SealedRow.ts` re-exports it
// with the code that seals and opens rows.
import * as Schema from "effect/Schema";

import { Bytes } from "../format/Bytes.ts";
import { SealedBlob } from "./SealedBlob.ts";

export * as SealedRow from "./SealedRow.ts";

export class Envelope extends Schema.Class<Envelope, { readonly brand: unique symbol }>(
  "SealedRow.Envelope",
)({
  /** The format version. An app opens only versions it knows and parks the others. */
  format: Bytes.U8,
  /** The `CryptoSuite` id the row was sealed with. */
  suite: Bytes.U8,
  /** The space key's epoch that encrypted the row. The server refuses a stale one. */
  keyEpoch: Bytes.U32,
  /** The account that wrote the row. The server checks that it is the connection's account. */
  author: Schema.String,
  /**
   * Every blob the row's content names, outside the AAD: the server decides by it who may download a
   * blob and when to delete it. A device reads its blobs from the opened row and never from here.
   * Absent from an app that knows no blobs, whose write keeps the list the server has.
   */
  blobs: Schema.optionalKey(Schema.Array(SealedBlob.Hash)),
}) {}
