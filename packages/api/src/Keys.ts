import { AccountKey, SpaceKey, Wrapper } from "@stu/e2ee/schemas";
import * as Effect from "effect/Effect";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Accounts } from "./Accounts.ts";
import { Busy } from "./Busy.ts";

// An account's key chain and its recovery wrappers (recovery.md, section 7). They aren't sync
// rows, because nobody but the account reads them, and the server holds public keys, signatures
// and sealed root keys only.

export * as Keys from "./Keys.ts";

/** How long after a sign-in the session may add a passkey or Notfallkarte wrapper. */
export const freshSignInMinutes = 10;

/** How many seal fetches an account gets in 24 hours, counted since the asking session signed in. */
export const fetchesPerDay = 20;

/** How many `prf` wrappers one passkey may have, one per distinct PRF output (recovery.md, 4). */
export const wrappersPerPasskey = 4;

/** A recovery method as the server keeps it: its statement and the root key sealed to it. */
export class Sealed extends Schema.Class<Sealed, { readonly brand: unique symbol }>("Keys.Sealed")({
  statement: Wrapper.Statement,
  seal: Wrapper.Seal,
}) {}

/** A recovery method without its seal, and when the server stored it. */
export class Listed extends Schema.Class<Listed, { readonly brand: unique symbol }>("Keys.Listed")({
  statement: Wrapper.Statement,
  createdAt: Schema.DateTimeUtc,
  /**
   * The device wrapper bound to the asking session, whose seal `Keys.ownSeal` answers it. A device
   * whose key is listed only under another session sends it again from this one.
   */
  own: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  /**
   * False for a Notfallkarte the student hasn't confirmed yet (`Keys.confirmCard`): it opens the
   * notebook, and nobody may call it a way back.
   */
  confirmed: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(true))),
}) {}

/**
 * The account's key chain, oldest generation first, and its wrappers, oldest first: every one a
 * renewal seals to. A device's wrapper counts only while the device's session lasts, and a
 * removed device's not at all.
 */
export class State extends Schema.Class<State, { readonly brand: unique symbol }>("Keys.State")({
  records: Schema.Array(AccountKey.Record),
  wrappers: Schema.Array(Listed),
  /**
   * While a renewal is due, the passkey links that open the notebook until it is through. It seals
   * to none of them, so a passkey opens the notebook again once it is used after it (`opening`).
   */
  untilRenewal: Schema.Array(Listed).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  /** Whether a passkey that opened the notebook before a renewal wasn't used since (`WaysIn.Passkey`). */
  droppedLink: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  /** A removal made the root key due for renewal, which a device that holds it does (`rotate`). */
  renewal: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  /**
   * Until when the due renewal waits for the student, because the asking session signed in with the
   * password of a reset and a passkey is the only other way into the notebook. The renewal goes
   * through at once from a sign-in by that passkey.
   */
  renewalWaitsUntil: Schema.NullOr(Schema.DateTimeUtc).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
  /**
   * The new cards that wait for their read-back (`newCard`) under the newest generation, which a
   * renewal seals to as well.
   */
  staged: Schema.Array(Wrapper.Statement).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  /**
   * A renewal sent again after a restore of the server dropped the account's Notfallkarte, made in
   * the time the restore took back, which the device asks the student to make anew.
   */
  droppedCard: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  /**
   * Until when the account's password makes no fresh sign-in, because a reset set it, so every step
   * that needs one answers `NotFresh`. A passkey or the card still makes one.
   */
  newPasswordUntil: Schema.NullOr(Schema.DateTimeUtc).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
  /**
   * For 35 days after a restore of the server, the last moment its backup holds: what came later is
   * gone there. `null` without such a restore, or where the backup didn't tell.
   */
  restoredTo: Schema.NullOr(Schema.DateTimeUtc).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
}) {
  /** What opens the notebook now, also the passkey links a due renewal leaves out. */
  get opening(): ReadonlyArray<Listed> {
    return [...this.wrappers, ...this.untilRenewal];
  }
}

/**
 * Where a renewal's history in one space came from: the key epoch the device read, and the
 * signature of the account's key box at that epoch as the box's row holds it (`Keyring.Basis`).
 */
export class Basis extends Schema.Class<Basis, { readonly brand: unique symbol }>("Keys.Basis")({
  space: Schema.String,
  epoch: Schema.Int,
  signature: Schema.String,
}) {}

/**
 * A new generation of the root key, linked from the newest (recovery.md, section 1); every wrapper
 * and staged card `State` lists that the newest generation endorses, endorsed again and sealed to;
 * and a key box opening the next key epoch of each sealed space, so the old root key opens nothing
 * written later.
 */
export class Rotation extends Schema.Class<Rotation, { readonly brand: unique symbol }>(
  "Keys.Rotation",
)({
  record: AccountKey.Record,
  wrappers: Schema.Array(Sealed),
  boxes: Schema.Array(SpaceKey.KeyBox),
  /**
   * Every card `State` lists as staged, endorsed again and sealed to. The release before sends no
   * field, and its renewal ends every staging.
   */
  staged: Schema.optionalKey(Schema.Array(Sealed)),
  /**
   * New links for the passkey at hand, made under the new key, which no older link gets. The server
   * takes them from a fresh sign-in only, and `Kept` leaves them out.
   */
  links: Schema.optionalKey(Schema.Array(Sealed)),
  /** Each sealed space's basis, which the server checks. The release before sends none. */
  basis: Schema.optionalKey(Schema.Array(Basis)),
}) {}

/** What a renewal ended, by id, so that sending it again after a restore ends it again. */
export class Ended extends Schema.Class<Ended, { readonly brand: unique symbol }>("Keys.Ended")({
  /** The SHA-256 of each ended session's token, as `deleted_session` keeps it. */
  sessions: Schema.Array(Schema.String),
  /** By Better Auth's passkey id. */
  passkeys: Schema.Array(Schema.String),
  /** The statement id of the Notfallkarte it removed. */
  card: Schema.optionalKey(Schema.String),
}) {}

/**
 * A renewal the server took, as the account's devices keep it for 35 days: the rotation as sent,
 * what it ended, and the server's receipt over both. After a restore took it back, a device sends
 * it again (`Keys.resend`), and only the receipt lets it through.
 */
export class Kept extends Schema.Class<Kept, { readonly brand: unique symbol }>("Keys.Kept")({
  rotation: Rotation,
  ended: Ended,
  receipt: Schema.String,
}) {}

/** How the server took each renewal sent again, oldest first, up to the first it didn't take. */
export const Outcome = Schema.Literals(["applied", "stale", "fork", "invalid"]);

export type Outcome = typeof Outcome.Type;

/**
 * What a re-send came to, and the wrappers it deleted that the renewal didn't keep, beyond the card
 * it removed itself: such as one added in the time the restore took back, and every passkey link.
 */
export class Resent extends Schema.Class<Resent, { readonly brand: unique symbol }>("Keys.Resent")({
  outcomes: Schema.Array(Outcome),
  dropped: Schema.Array(Schema.String),
}) {}

/** The newest seal of the asking device's own wrapper, with the chain to check it against. */
export class OwnSeal extends Schema.Class<OwnSeal, { readonly brand: unique symbol }>(
  "Keys.OwnSeal",
)({
  seal: Wrapper.Seal,
  records: Schema.Array(AccountKey.Record),
  /** The renewals the server took in the last 35 days, which the device keeps to send again. */
  kept: Schema.Array(Kept).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
}) {}

/** What a recovering device checks and opens: the whole chain and the method's sealed wrappers. */
export class Seals extends Schema.Class<Seals, { readonly brand: unique symbol }>("Keys.Seals")({
  records: Schema.Array(AccountKey.Record),
  wrappers: Schema.Array(Sealed),
}) {}

/** A new device unlocks with one passkey's PRF output. */
export const Passkey = Schema.TaggedStruct("Passkey", { credentialId: Schema.String });

/** A new device unlocks with a Notfallkarte, typed in. */
export const RecoveryCode = Schema.TaggedStruct("RecoveryCode", {});

export const Method = Schema.Union([Passkey, RecoveryCode]);

export type Method = typeof Method.Type;

/** The request carries no valid session. */
export class SignedOut extends Schema.TaggedError<SignedOut, { readonly brand: unique symbol }>()(
  "Keys.SignedOut",
  {},
) {}

/** The account has a key chain already, made by another device or by the demo seed. */
export class ChainExists extends Schema.TaggedError<
  ChainExists,
  { readonly brand: unique symbol }
>()("Keys.ChainExists", {}) {}

/**
 * The account's notebook was sealed under a key the server has no record of, and the record sent
 * isn't that key's. A second chain would leave everything sealed so far unreadable, so only a
 * device that still holds the old key can publish it again.
 */
export class KeysLost extends Schema.TaggedError<KeysLost, { readonly brand: unique symbol }>()(
  "Keys.KeysLost",
  {},
) {}

/** What the device sent doesn't verify, or doesn't belong to the account or generation it names. */
export class Invalid extends Schema.TaggedError<Invalid, { readonly brand: unique symbol }>()(
  "Keys.Invalid",
  {
    reason: Schema.Literals([
      // The key record isn't a self-signed generation 0 of this account, or for a renewal, the
      // next generation linked from the newest; or the account is a demo account, whose root key
      // never changes (ADR 0027).
      "record",
      // The statement isn't endorsed by the newest generation, or its fields don't fit its kind.
      "statement",
      // The seal isn't for this wrapper, account and generation.
      "seal",
      // Another statement already has this wrapper's id.
      "id",
      // The passkey has `wrappersPerPasskey` wrappers already, or the session added its device's.
      "limit",
      // No new card with this login waits to be confirmed (`Keys.confirmCard`): it never arrived, or
      // another one was confirmed since.
      "unstaged",
      // A renewal's key box isn't signed by its record, or seals another space's next epoch.
      "box",
      // A removal (`WaysIn.remove`) names the asking device, nothing, or a passkey or the card
      // without a renewal.
      "removal",
    ]),
  },
) {}

/**
 * The account has no key chain, or a newer generation than the wrapper was made for. For a new
 * passkey or card wrapper: a renewal is due, which the device makes first. For a renewal: another
 * one came first, or the wrappers, spaces or key epochs changed since the device read them.
 */
export class Stale extends Schema.TaggedError<Stale, { readonly brand: unique symbol }>()(
  "Keys.Stale",
  {},
) {}

/** A passkey or Notfallkarte wrapper needs a sign-in in the last `freshSignInMinutes`. */
export class NotFresh extends Schema.TaggedError<NotFresh, { readonly brand: unique symbol }>()(
  "Keys.NotFresh",
  {},
) {}

/** The account fetched seals `fetchesPerDay` times in 24 hours since this session signed in. */
export class TooManyAttempts extends Schema.TaggedError<
  TooManyAttempts,
  { readonly brand: unique symbol }
>()("Keys.TooManyAttempts", {}) {}

export const Rpcs = RpcGroup.make(
  Rpc.make("Keys.state", { success: State, error: SignedOut }),
  /**
   * The first device of an account publishes generation 0 and its own device wrapper. A repeat of
   * the same record succeeds and changes nothing, so a device can send it again after a lost answer.
   */
  Rpc.make("Keys.init", {
    payload: { record: AccountKey.Record, wrapper: Sealed },
    error: Schema.Union([SignedOut, ChainExists, KeysLost, Invalid]),
  }),
  /**
   * A device that holds the root key adds a wrapper at the newest generation: its own device
   * wrapper after an unlock, or a passkey or Notfallkarte, which need a fresh sign-in and no renewal
   * due. A card that signs in needs its `login` (`KeyStore.addWrapper`).
   */
  Rpc.make("Keys.addWrapper", {
    payload: { wrapper: Sealed, login: Schema.optional(Accounts.Login) },
    error: Schema.Union([SignedOut, Invalid, Stale, NotFresh]),
  }),
  /**
   * "Notfallkarte erstellen", within a fresh sign-in and with no renewal due. An `added` card opens
   * the notebook, and counts only from `Keys.confirmCard` on, or at once without `confirms`, as the
   * app one release back sends it. One that takes over another's sign-in, or `signsIn` from now on,
   * is `staged` and does nothing until then.
   */
  Rpc.make("Keys.newCard", {
    payload: {
      wrapper: Sealed,
      login: Accounts.Login,
      confirms: Schema.optional(Schema.Boolean),
      signsIn: Schema.optional(Schema.Boolean),
    },
    success: Schema.Literals(["added", "staged"]),
    error: Schema.Union([SignedOut, Invalid, Stale, NotFresh]),
  }),
  /**
   * The student has the new card with this `login`: it becomes the account's only one. The first
   * confirmed wins, and `unstaged` answers the rest. The session that made it needs no fresh sign-in,
   * any other one does, and a `staged` card takes no other. Retiring a card that signed in ends every
   * other session. The release before also sends the card as `wrapper`, which the server ignores.
   */
  Rpc.make("Keys.confirmCard", {
    payload: { login: Accounts.Login },
    error: Schema.Union([SignedOut, Invalid, Stale, NotFresh]),
  }),
  /**
   * A new device's unlock: the account's passkey wrappers for one credential, or its Notfallkarte
   * wrappers, each with its seal of the newest generation. Each fetch that finds a seal is recorded.
   */
  Rpc.make("Keys.fetchSeals", {
    payload: { method: Method },
    success: Seals,
    error: Schema.Union([SignedOut, TooManyAttempts]),
  }),
  /**
   * A device that holds the newest root key renews it after a removal. Every listed wrapper gets
   * the new key, so no recovery method has to be present.
   */
  Rpc.make("Keys.rotate", {
    payload: { rotation: Rotation },
    error: Schema.Union([SignedOut, Invalid, Stale]),
  }),
  /**
   * `rotate`, answering the renewal as the server keeps it, which the device keeps to send again
   * after a restore. For 35 days after a restore of the server it answers `NotFresh`, and `rotate`
   * `Stale`: the student reviews the ways in first, and `WaysIn.removeKept` renews.
   */
  Rpc.make("Keys.rotateKept", {
    payload: { rotation: Rotation },
    success: Kept,
    error: Schema.Union([SignedOut, Invalid, Stale, NotFresh]),
  }),
  /**
   * Renewals a restore of the server took back, oldest first, as the server answered them before.
   * Each needs its receipt, and must follow the newest generation (`Resent`).
   */
  Rpc.make("Keys.resend", {
    payload: { operations: Schema.Array(Kept) },
    success: Resent,
    error: SignedOut,
  }),
  /**
   * The asking device's own seal of the newest generation, which brings it the renewed root key;
   * `null` when the device's wrapper isn't bound to this session.
   */
  Rpc.make("Keys.ownSeal", { success: Schema.NullOr(OwnSeal), error: SignedOut }),
).middleware(Busy.Answer);
