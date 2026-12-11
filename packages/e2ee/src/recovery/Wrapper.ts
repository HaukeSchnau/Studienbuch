/**
 * Every way back to an account's root key is a wrapper: the method's secret derives an X-Wing key
 * pair, the server stores its public key in a statement, and R sealed to it per generation. The
 * anchor proves the secret was there at creation; the endorsement says the newest generation keeps
 * the wrapper, and every renewal re-endorses the wrappers it keeps (ADR 0026).
 *
 * ```text
 * format 1   seed     = HKDF-SHA256(ikm = secret, salt = empty, 32,
 *                          info = "stu.wrapper.seed.v1" || u8(suite) || u8(kind) || text(accountId))
 *            M        = HKDF-SHA256(ikm = secret, salt = empty, 32,
 *                          info = "stu.wrapper.auth.v1" || u8(suite) || u8(kind) || text(accountId))
 *            pub      = the X-Wing public key of seed
 *            stmt     = "stu.wrapper.v1" || u8(suite) || text(accountId) || text(id) || u8(kind)
 *                       || text(place) || text(credentialId) || lp(pub)
 *            anchor   = HMAC-SHA256(M, "stu.wrapper.anchor.v1" || SHA-256(stmt) || u32(a)
 *                       || lp(aikPub_a)), a = anchorGeneration; empty for a device
 *            endorse  = Ed25519(AIK_e, "stu.wrapper.endorse.v1" || SHA-256(stmt) || u32(a)
 *                       || lp(anchor) || u32(e)), e = endorsedGeneration
 *
 *            info     = "stu.wrapper.seal.v1" || u8(suite) || text(accountId) || text(id) || u32(g)
 *            (ss, enc)= X-Wing.Encaps(pub)
 *            ct       = nonce(12) || AES-256-GCM(HKDF-SHA256(ss, empty, info, 32), nonce, R_g, info)
 *
 * kind       1 device: 32 random bytes in the keychain     2 prf: 32 PRF output bytes for prfSalt
 *            3 code: the Notfallkarte's 16 bytes           4 shamir: later
 * ```
 */
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";

import { AccountKey } from "../accounts/AccountKey.ts";
import { Bytes } from "../format/Bytes.ts";
import { E2ee } from "../format/E2ee.ts";
import { CryptoSuite } from "../suite/CryptoSuite.ts";
import { Wrapper as WrapperWire } from "../wire/Wrapper.ts";

export * as Wrapper from "./Wrapper.ts";

/** The format this build writes, for statements and seals alike. */
export const format = 1;

export const Kind = WrapperWire.Kind;

export type Kind = WrapperWire.Kind;

/** The byte each kind travels and is signed as. */
export const kindByte = WrapperWire.kindByte;

/** The length of each kind's secret, which `derive` holds it to. */
export const secretLength = { device: 32, prf: 32, code: 16 } satisfies {
  readonly [kind in Kind]: number;
};

const kindOf = (byte: number): Kind | undefined =>
  byte === kindByte.device
    ? "device"
    : byte === kindByte.prf
      ? "prf"
      : byte === kindByte.code
        ? "code"
        : undefined;

/** A recovery method as the server stores it. */
export const Statement = WrapperWire.Statement;

export type Statement = WrapperWire.Statement;

/** The root key of `generation`, sealed to one wrapper's public key. */
export const Seal = WrapperWire.Seal;

export type Seal = WrapperWire.Seal;

/** A method before it has keys: what its statement names. */
export interface Method {
  readonly id: string;
  readonly kind: Kind;
  readonly place: "" | "card" | "passwordManager";
  readonly credentialId: string;
}

/** What a method's secret derives. The seed and `M` stay `Redacted`. */
export interface Derived {
  readonly seed: Redacted.Redacted<Uint8Array>;
  /** `M`, the key of the anchor's MAC. */
  readonly authKey: Redacted.Redacted<Uint8Array>;
  readonly publicKey: Uint8Array;
}

/** The fields the statement bytes cover. */
export interface Fields {
  readonly suite: number;
  readonly id: string;
  readonly accountId: string;
  readonly kind: number;
  readonly place: string;
  readonly credentialId: string;
  readonly publicKey: Uint8Array;
}

const keyLength = 32;
const nonceLength = 12;
const encLength = 1120;

const malformed = (reason: string) => E2ee.Malformed.make({ format: "wrapper", reason });

const untrusted = (reason: E2ee.Untrusted["reason"]) =>
  E2ee.Untrusted.make({ format: "wrapper", reason });

/** The PRF salt every passkey evaluates: `SHA-256("studienbuch.prf.v1")`. */
export const prfSalt = CryptoSuite.Service.use((suite) =>
  suite.sha256(Bytes.label("studienbuch.prf.v1")),
);

const derivation = Effect.fn("Wrapper.derivation")(function* (
  kind: Kind,
  secret: Uint8Array,
  accountId: string,
) {
  const suite = yield* CryptoSuite.Service;
  const account = yield* Effect.fromResult(Bytes.text(accountId, "wrapper"));

  const derived = (label: string) =>
    suite.hkdf({
      ikm: secret,
      salt: new Uint8Array(0),
      info: Bytes.concat(
        Bytes.label(label),
        Bytes.u8(CryptoSuite.id),
        Bytes.u8(kindByte[kind]),
        account,
      ),
      length: keyLength,
    });

  const seed = yield* derived("stu.wrapper.seed.v1");
  const authKey = yield* derived("stu.wrapper.auth.v1");

  return {
    seed: Redacted.make(seed),
    authKey: Redacted.make(authKey),
    publicKey: yield* suite.kem.publicKey(seed),
  } satisfies Derived;
});

/**
 * The seed, the anchor's key and the public key that a method's secret derives for one account.
 * A secret of another length than its kind's is `Malformed`: an empty PRF output would derive the
 * key pair from the account id alone, which the server knows.
 */
export const derive = Effect.fn("Wrapper.derive")(function* (
  kind: Kind,
  secret: Redacted.Redacted<Uint8Array>,
  accountId: string,
) {
  if (Redacted.value(secret).length !== secretLength[kind]) {
    return yield* malformed("secret length");
  }

  return yield* derivation(kind, Redacted.value(secret), accountId);
});

/**
 * The public key an empty PRF output derives for the account, from its id alone. Builds before
 * `derive` held a secret to its length stored such a prf wrapper for a passkey without PRF, and the
 * server can open every seal to it (`console keys scan-empty-prf`).
 */
export const emptyPrfPublicKey = (accountId: string) =>
  Effect.map(derivation("prf", new Uint8Array(0), accountId), (derived) => derived.publicKey);

/**
 * Whether `statement` is a passkey wrapper an empty PRF output made (`emptyPrfPublicKey`). One whose
 * account id encodes to no bytes isn't: no endorsement of it verifies.
 */
export const fromEmptyPrf = Effect.fn("Wrapper.fromEmptyPrf")(
  function* (statement: Statement) {
    if (statement.kind !== kindByte.prf) return false;

    return Bytes.equal(statement.publicKey, yield* emptyPrfPublicKey(statement.accountId));
  },
  Effect.catchTags({ "E2ee.Malformed": () => Effect.succeed(false) }),
);

/** The statement bytes, which the anchor and the endorsement cover by their hash. */
export const signed = (fields: Fields) =>
  Result.gen(function* () {
    return Bytes.concat(
      Bytes.label("stu.wrapper.v1"),
      Bytes.u8(fields.suite),
      yield* Bytes.text(fields.accountId, "wrapper"),
      yield* Bytes.text(fields.id, "wrapper"),
      Bytes.u8(fields.kind),
      yield* Bytes.text(fields.place, "wrapper"),
      yield* Bytes.text(fields.credentialId, "wrapper"),
      Bytes.lp(fields.publicKey),
    );
  });

const statementHash = (fields: Fields) =>
  Effect.flatMap(Effect.fromResult(signed(fields)), (bytes) =>
    CryptoSuite.Service.use((suite) => suite.sha256(bytes)),
  );

const anchorOf = Effect.fn("Wrapper.anchorOf")(function* (
  authKey: Redacted.Redacted<Uint8Array>,
  fields: Fields,
  generation: number,
  signingKey: Uint8Array,
) {
  const suite = yield* CryptoSuite.Service;

  const message = Bytes.concat(
    Bytes.label("stu.wrapper.anchor.v1"),
    yield* statementHash(fields),
    Bytes.u32(generation),
    Bytes.lp(signingKey),
  );

  return yield* suite.hmac(Redacted.value(authKey), message);
});

/** What the identity key of `endorsedGeneration` signs to keep a wrapper. */
export const endorsed = Effect.fn("Wrapper.endorsed")(function* (
  fields: Fields,
  anchorGeneration: number,
  anchor: Uint8Array | undefined,
  endorsedGeneration: number,
) {
  return Bytes.concat(
    Bytes.label("stu.wrapper.endorse.v1"),
    yield* statementHash(fields),
    Bytes.u32(anchorGeneration),
    Bytes.lp(anchor ?? new Uint8Array(0)),
    Bytes.u32(endorsedGeneration),
  );
});

const fieldsOf = (statement: Statement): Fields => ({
  suite: statement.suite,
  id: statement.id,
  accountId: statement.accountId,
  kind: statement.kind,
  place: statement.place,
  credentialId: statement.credentialId,
  publicKey: statement.publicKey,
});

const known = (statement: Statement) =>
  statement.format === format &&
  statement.suite === CryptoSuite.id &&
  kindOf(statement.kind) !== undefined
    ? Effect.void
    : Effect.fail(
        E2ee.Unsupported.make({
          format: "wrapper",
          version: statement.format,
          suite: statement.suite,
        }),
      );

/** Whether `signingKey`, of `generation`, endorses the statement. */
const endorsement = Effect.fn("Wrapper.endorsement")(function* (
  statement: Statement,
  accountId: string,
  generation: number,
  signingKey: Uint8Array,
) {
  const suite = yield* CryptoSuite.Service;

  if (statement.accountId !== accountId || statement.endorsedGeneration !== generation) {
    return false;
  }

  const message = yield* endorsed(
    fieldsOf(statement),
    statement.anchorGeneration,
    statement.anchor,
    statement.endorsedGeneration,
  );

  return yield* suite.sign.verify(signingKey, message, statement.endorsement);
});

/** `endorsement`, and the statement's public key is one a root key can be sealed to. */
const endorsedBy = Effect.fn("Wrapper.endorsedBy")(function* (
  statement: Statement,
  accountId: string,
  generation: number,
  signingKey: Uint8Array,
) {
  const suite = yield* CryptoSuite.Service;

  return (
    (yield* endorsement(statement, accountId, generation, signingKey)) &&
    (yield* suite.kem.validate(statement.publicKey))
  );
});

/**
 * Whether `record`, the account's key record at the statement's endorsed generation, endorses it,
 * and a root key can be sealed to its public key. A kind, format or suite this build doesn't know
 * is `Unsupported`, never a forgery, so a rotating app asks for an update instead of revoking a
 * wrapper it can't read. The server runs this on every statement it accepts.
 */
export const verify = Effect.fn("Wrapper.verify")(function* (
  statement: Statement,
  record: AccountKey.Record,
) {
  yield* known(statement);

  return yield* endorsedBy(statement, record.accountId, record.generation, record.signingKey);
});

const endorse = Effect.fn("Wrapper.endorse")(function* (
  fields: Fields,
  anchorGeneration: number,
  anchor: Uint8Array | undefined,
  keys: AccountKey.Keys,
) {
  const suite = yield* CryptoSuite.Service;
  const message = yield* endorsed(fields, anchorGeneration, anchor, keys.generation);
  const endorsement = yield* suite.sign.sign(Redacted.value(keys.signingSeed), message);
  const unanchored = { ...fields, format, anchorGeneration, endorsedGeneration: keys.generation };

  return anchor === undefined
    ? Statement.make({ ...unanchored, endorsement })
    : Statement.make({ ...unanchored, anchor, endorsement });
});

/**
 * Keeps a wrapper across a renewal: `previous` is the generation that endorsed it so far, and
 * `keys` the new generation, which endorses it again. A statement `previous` doesn't endorse is
 * refused, so a wrapper planted with a stolen older key ends at the first renewal after it.
 */
export const reendorse = Effect.fn("Wrapper.reendorse")(function* (
  statement: Statement,
  previous: AccountKey.Record,
  keys: AccountKey.Keys,
) {
  if (!(yield* verify(statement, previous)) || keys.accountId !== statement.accountId) {
    return yield* untrusted("signature");
  }

  return yield* endorse(fieldsOf(statement), statement.anchorGeneration, statement.anchor, keys);
});

/**
 * Seals the root key of `keys` to a wrapper that `keys` endorses: one it created or re-endorsed.
 * Sealing to any other statement fails, so only verified wrappers receive the root key.
 */
export const seal = Effect.fn("Wrapper.seal")(function* (
  statement: Statement,
  keys: AccountKey.Keys,
) {
  yield* known(statement);
  const suite = yield* CryptoSuite.Service;

  if (!(yield* endorsedBy(statement, keys.accountId, keys.generation, keys.signingKey))) {
    return yield* untrusted("signature");
  }

  const info = yield* Effect.fromResult(sealInfo(keys.accountId, statement.id, keys.generation));

  const { sharedSecret, enc } = yield* suite.kem
    .encapsulate(statement.publicKey)
    .pipe(Effect.mapError(() => malformed("public key")));

  const k = yield* suite.hkdf({
    ikm: sharedSecret,
    salt: new Uint8Array(0),
    info,
    length: keyLength,
  });

  const nonce = yield* suite.randomBytes(nonceLength);

  const ct = Bytes.concat(
    nonce,
    yield* suite.aead.seal(k, nonce, Redacted.value(keys.rootKey), info),
  );

  return Seal.make({
    format,
    suite: CryptoSuite.id,
    wrapperId: statement.id,
    accountId: keys.accountId,
    generation: keys.generation,
    enc,
    ct,
  });
});

/**
 * A new wrapper for `secret`: its statement, anchored at the current generation (not for a device)
 * and endorsed by it, and the current root key sealed to it.
 */
export const create = Effect.fn("Wrapper.create")(function* (
  method: Method,
  secret: Redacted.Redacted<Uint8Array>,
  keys: AccountKey.Keys,
) {
  const derived = yield* derive(method.kind, secret, keys.accountId);

  const fields: Fields = {
    suite: CryptoSuite.id,
    id: method.id,
    accountId: keys.accountId,
    kind: kindByte[method.kind],
    place: method.place,
    credentialId: method.credentialId,
    publicKey: derived.publicKey,
  };

  const anchor =
    method.kind === "device"
      ? undefined
      : yield* anchorOf(derived.authKey, fields, keys.generation, keys.signingKey);

  const statement = yield* endorse(fields, keys.generation, anchor, keys);

  return { statement, seal: yield* seal(statement, keys) };
});

/** The seal's key derivation info, which is also its associated data. */
export const sealInfo = (accountId: string, wrapperId: string, generation: number) =>
  Result.gen(function* () {
    return Bytes.concat(
      Bytes.label("stu.wrapper.seal.v1"),
      Bytes.u8(CryptoSuite.id),
      yield* Bytes.text(accountId, "wrapperSeal"),
      yield* Bytes.text(wrapperId, "wrapperSeal"),
      Bytes.u32(generation),
    );
  });

/**
 * Opens a seal with a wrapper's seed. The account and wrapper come from the device, not the seal,
 * so a seal of another account or wrapper fails like a wrong seed.
 */
export const open = Effect.fn("Wrapper.open")(function* (
  sealed: Seal,
  accountId: string,
  wrapperId: string,
  seed: Redacted.Redacted<Uint8Array>,
) {
  if (sealed.format !== format || sealed.suite !== CryptoSuite.id) {
    return yield* E2ee.Unsupported.make({
      format: "wrapperSeal",
      version: sealed.format,
      suite: sealed.suite,
    });
  }

  if (sealed.enc.length !== encLength || sealed.ct.length !== nonceLength + keyLength + 16) {
    return yield* E2ee.Malformed.make({ format: "wrapperSeal", reason: "length" });
  }

  const suite = yield* CryptoSuite.Service;
  const info = yield* Effect.fromResult(sealInfo(accountId, wrapperId, sealed.generation));

  const sharedSecret = yield* suite.kem
    .decapsulate(sealed.enc, Redacted.value(seed))
    .pipe(
      Effect.mapError(() =>
        E2ee.Malformed.make({ format: "wrapperSeal", reason: "encapsulation" }),
      ),
    );

  const k = yield* suite.hkdf({
    ikm: sharedSecret,
    salt: new Uint8Array(0),
    info,
    length: keyLength,
  });

  const rootKey = yield* suite.aead
    .open(k, sealed.ct.subarray(0, nonceLength), sealed.ct.subarray(nonceLength), info)
    .pipe(Effect.mapError(() => E2ee.WrongSecret.make({ format: "wrapperSeal" })));

  return Redacted.make(rootKey);
});

/** Opens the newest generation's seal and checks that the root key derives that generation's record. */
const openNewest = Effect.fn("Wrapper.openNewest")(function* (
  sealed: Seal,
  newest: AccountKey.Record,
  wrapperId: string,
  seed: Redacted.Redacted<Uint8Array>,
) {
  // The seal must be for the newest record the walk verified, so an honest server's renewals reach
  // the device. That record is what the server sent: it can withhold a later one, and with an old
  // root key fork one, unless the device's pin refuses it (ADR 0026).
  if (sealed.generation !== newest.generation) return yield* untrusted("chain");
  const rootKey = yield* open(sealed, newest.accountId, wrapperId, seed);
  const keys = yield* AccountKey.derive(rootKey, newest.accountId, newest.generation);

  return AccountKey.matches(keys, newest) ? keys : yield* untrusted("rootKey");
});

/**
 * Recovers the root key of the signed-in `accountId` on a new device from a passkey's PRF output or
 * a Notfallkarte. It accepts the key only if the anchor verifies under the secret's `M` and the
 * identity key of the anchor's generation, every link from there, and from `pin`, to the newest
 * record verifies, the newest generation endorses the statement, and the key derives that record.
 */
export const recover = Effect.fn("Wrapper.recover")(function* (
  kind: "prf" | "code",
  secret: Redacted.Redacted<Uint8Array>,
  accountId: string,
  statement: Statement,
  sealed: Seal,
  records: ReadonlyArray<AccountKey.Record>,
  pin?: AccountKey.Pin,
) {
  yield* known(statement);
  const derived = yield* derive(kind, secret, accountId);

  const fits =
    statement.kind === kindByte[kind] &&
    statement.accountId === accountId &&
    Bytes.equal(derived.publicKey, statement.publicKey);

  if (!fits) return yield* E2ee.WrongSecret.make({ format: "wrapper" });

  const origin = records.find(
    (candidate) =>
      candidate.generation === statement.anchorGeneration && candidate.accountId === accountId,
  );

  // Recovery seals to no key: it derived the statement's public key itself, and `openNewest` checks
  // that the root key derives the newest record. So it checks signatures, not sealing keys.
  if (origin === undefined || !(yield* AccountKey.verifySignatures(origin))) {
    return yield* untrusted("chain");
  }

  const anchor = yield* anchorOf(
    derived.authKey,
    fieldsOf(statement),
    origin.generation,
    origin.signingKey,
  );

  if (statement.anchor === undefined || !Bytes.equal(anchor, statement.anchor)) {
    return yield* untrusted("anchor");
  }

  const newest = yield* AccountKey.verifyChain(origin, records);

  // With `pin`, the hash of a record the device verified before, the chain must also walk from that
  // record to the newest, so a device never trades its key for a fork. Without one, as on a new
  // device, a server that holds an old generation's key can fork the chain from there (ADR 0026).
  if (pin !== undefined) {
    const pinned = yield* AccountKey.pinOf(yield* AccountKey.verifyFromPin(pin, records));

    // Both walks end at the newest record, unless two records claim the generation one starts at.
    if (!AccountKey.samePin(pinned, yield* AccountKey.pinOf(newest))) {
      return yield* untrusted("chain");
    }
  }

  if (!(yield* endorsement(statement, newest.accountId, newest.generation, newest.signingKey))) {
    return yield* untrusted("signature");
  }

  return yield* openNewest(sealed, newest, statement.id, derived.seed);
});

/**
 * Picks up a renewed root key on a device that held an older generation: it walks the chain from
 * the record it trusts to the newest and opens its own device seal with its keychain's secret. The
 * records are the server's word: one that holds the trusted generation's key can fork them from
 * there, and this accepts the fork (ADR 0026).
 */
export const renewed = Effect.fn("Wrapper.renewed")(function* (
  secret: Redacted.Redacted<Uint8Array>,
  wrapperId: string,
  trusted: AccountKey.Record,
  sealed: Seal,
  records: ReadonlyArray<AccountKey.Record>,
) {
  const derived = yield* derive("device", secret, trusted.accountId);
  const newest = yield* AccountKey.verifyChain(trusted, records);

  return yield* openNewest(sealed, newest, wrapperId, derived.seed);
});
