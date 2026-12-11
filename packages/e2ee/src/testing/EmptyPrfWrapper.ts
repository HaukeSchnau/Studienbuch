/**
 * A passkey wrapper as builds before `Wrapper.derive` held a PRF output to its length made it from
 * an empty one: its key pair comes from the account id alone, so the server opens its seals.
 */
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import type { AccountKey } from "../accounts/AccountKey.ts";
import { Wrapper } from "../recovery/Wrapper.ts";
import { CryptoSuite } from "../suite/CryptoSuite.ts";

export * as EmptyPrfWrapper from "./EmptyPrfWrapper.ts";

/**
 * The wrapper, endorsed and sealed by `keys`. `Wrapper.create` refuses an empty secret now, so its
 * anchor comes from another one, which only a recovery with the secret would notice.
 */
export const make = Effect.fn("EmptyPrfWrapper.make")(function* (
  id: string,
  credentialId: string,
  keys: AccountKey.Keys,
) {
  const suite = yield* CryptoSuite.Service;
  const secret = Redacted.make(new Uint8Array(Wrapper.secretLength.prf).fill(1));
  const made = yield* Wrapper.create({ id, kind: "prf", place: "", credentialId }, secret, keys);
  const { anchorGeneration, anchor } = made.statement;

  if (anchor === undefined) return yield* Effect.die("A passkey wrapper has an anchor");

  const fields = {
    suite: CryptoSuite.id,
    id,
    accountId: keys.accountId,
    kind: Wrapper.kindByte.prf,
    place: "",
    credentialId,
    publicKey: yield* Wrapper.emptyPrfPublicKey(keys.accountId),
  };

  const endorsedGeneration = keys.generation;
  const message = yield* Wrapper.endorsed(fields, anchorGeneration, anchor, endorsedGeneration);
  const endorsement = yield* suite.sign.sign(Redacted.value(keys.signingSeed), message);

  const statement = Wrapper.Statement.make({
    ...fields,
    format: Wrapper.format,
    anchorGeneration,
    anchor,
    endorsedGeneration,
    endorsement,
  });

  return { statement, seal: yield* Wrapper.seal(statement, keys) };
});
