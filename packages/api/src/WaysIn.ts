import * as Effect from "effect/Effect";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Busy } from "./Busy.ts";
import { Devices } from "./Devices.ts";
import { Keys } from "./Keys.ts";

// "Geräte und Schlüssel": every way into an account and its notebook, and removing some of them
// with a renewal of the root key in one call (ADR 0043). The server answers ids, kinds and times.
// A device's name is encrypted notebook content (`DeviceName`), and the device builds its rows
// from the wrappers a renewal would seal to.

export * as WaysIn from "./WaysIn.ts";

/** A passkey of the account, as Better Auth keeps it. */
export class Passkey extends Schema.Class<Passkey, { readonly brand: unique symbol }>(
  "WaysIn.Passkey",
)({
  /** Better Auth's id of the passkey, which `remove` names. */
  id: Schema.String,
  /** The credential its notebook wrappers name (`Wrapper.Statement.credentialId`). */
  credentialId: Schema.String,
  /** The authenticator's AAGUID, which names a password manager. Apple's are all zeros. */
  aaguid: Schema.NullOr(Schema.String),
  /** The password manager the AAGUID names, by Better Auth's short list, such as "1Password". */
  provider: Schema.NullOr(Schema.String),
  /** WebAuthn's `singleDevice` or `multiDevice`. */
  deviceType: Schema.String,
  backedUp: Schema.Boolean,
  /** How the authenticator is reached, such as `internal`, `hybrid` or `usb`. */
  transports: Schema.Array(Schema.String),
  createdAt: Schema.NullOr(Schema.DateTimeUtc),
  /** When a new device last opened the notebook with it (`Keys.fetchSeals`). */
  lastUsed: Schema.NullOr(Schema.DateTimeUtc),
  /**
   * When the notebook got a new key this passkey doesn't open yet, though it opened the one before.
   * `null` once it was used where the notebook is open, and for one that only ever signed in.
   */
  linkDroppedAt: Schema.NullOr(Schema.DateTimeUtc).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
}) {}

/** The account's Notfallkarte, beyond the wrappers `List.keys` lists. */
export class Card extends Schema.Class<Card, { readonly brand: unique symbol }>("WaysIn.Card")({
  /** Its login signs in, as the card of an account that signed up without an address does. */
  signsIn: Schema.Boolean,
  /** When a new device last opened the notebook with it (`Keys.fetchSeals`). */
  lastUsed: Schema.NullOr(Schema.DateTimeUtc),
}) {}

/** The session that added one of the wrappers `List.keys` lists. */
export class Added extends Schema.Class<Added, { readonly brand: unique symbol }>("WaysIn.Added")({
  wrapperId: Schema.String,
  /** It may have ended since. None for what the demo seed published. */
  session: Schema.NullOr(Schema.String),
}) {}

/** Every way in, read in one snapshot with the key state a renewal is built from. */
export class List extends Schema.Class<List, { readonly brand: unique symbol }>("WaysIn.List")({
  /** The account's sessions that haven't expired, the oldest sign-in first. */
  devices: Schema.Array(Devices.Device),
  passkeys: Schema.Array(Passkey),
  /** None while the account has neither a card login nor a card wrapper. */
  card: Schema.NullOr(Card),
  added: Schema.Array(Added),
  keys: Keys.State,
  /** The asking session may remove a way in: a fresh sign-in, not by a new password (`Keys.State`). */
  fresh: Schema.Boolean,
}) {}

/**
 * A chosen device, passkey or card isn't the account's any more: another removal, a sign-out or a
 * new card came first. The device reads the list again.
 */
export class Gone extends Schema.TaggedError<Gone, { readonly brand: unique symbol }>()(
  "WaysIn.Gone",
  {},
) {}

/** An account without an address and a password keeps at least one passkey or its card's login. */
export class LastWayIn extends Schema.TaggedError<LastWayIn, { readonly brand: unique symbol }>()(
  "WaysIn.LastWayIn",
  {},
) {}

/** What a removal names, and the renewal it makes. */
const removal = {
  sessions: Schema.Array(Schema.String),
  /** By `Passkey.id`. */
  passkeys: Schema.Array(Schema.String),
  /** Every Notfallkarte, also one the student hasn't confirmed. */
  card: Schema.Boolean,
  /** Only the ones the student hasn't confirmed (`Keys.Listed.confirmed`). */
  unconfirmed: Schema.optional(Schema.Boolean),
  rotation: Schema.optional(Keys.Rotation),
};

const removalErrors = Schema.Union([
  Keys.SignedOut,
  Keys.NotFresh,
  Keys.Invalid,
  Keys.Stale,
  Devices.DemoAccount,
  Gone,
  LastWayIn,
]);

export const Rpcs = RpcGroup.make(
  Rpc.make("WaysIn.list", { success: List, error: Keys.SignedOut }),
  /**
   * Ends sessions, deletes passkeys with their notebook wrappers and the card with its login, and
   * renews the root key with `rotation`, in one transaction: what `keys` listed minus what goes and
   * every passkey link no kept device made. With a rotation it may name nothing (ADR 0048). Without
   * one, it names one session or more, and the renewal stays due for a device that holds the key.
   */
  Rpc.make("WaysIn.remove", { payload: removal, error: removalErrors }),
  /**
   * `remove`, answering its renewal as the server keeps it (`Keys.Kept`), or `null` without one.
   * The device keeps it to send again after a restore of the server took it back.
   */
  Rpc.make("WaysIn.removeKept", {
    payload: removal,
    success: Schema.NullOr(Keys.Kept),
    error: removalErrors,
  }),
).middleware(Busy.Answer);
