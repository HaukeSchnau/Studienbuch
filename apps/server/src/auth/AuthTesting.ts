import * as Hex from "effect/encoding/Hex";
import type { Auth } from "./Auth.ts";

export * as AuthTesting from "./AuthTesting.ts";

const digest = (password: string) =>
  globalThis.crypto.subtle
    .digest("SHA-256", new TextEncoder().encode(password.normalize("NFKC")))
    .then((bytes) => `test-sha256:${Hex.encode(new Uint8Array(bytes))}`);

/**
 * A hasher for tests that don't test hashing, as Better Auth's own test instance has. Its scrypt
 * takes about 0.1 s of CPU per hash, and a class of thirty signing up hashes 150 times. A stored
 * scrypt hash never verifies against it.
 */
export const password: Auth.Hasher = {
  hash: digest,
  verify: ({ hash, password: plain }) => digest(plain).then((expected) => expected === hash),
};
