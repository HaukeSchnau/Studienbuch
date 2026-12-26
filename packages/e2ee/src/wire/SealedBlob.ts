// `@stu/e2ee/schemas` exports this module without the crypto, like its neighbours.
import * as Schema from "effect/Schema";

export * as SealedBlob from "./SealedBlob.ts";

/** A blob's name everywhere: the SHA-256 of its ciphertext, in lowercase hex. */
export const Hash = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u));

/** A blob's own 32-byte key in base64url, which travels only inside the rows that name the blob. */
export const Key = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{43}$/u));
