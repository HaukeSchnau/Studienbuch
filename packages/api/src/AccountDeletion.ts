import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Busy } from "./Busy.ts";

// "Konto löschen": the signed-in account deletes itself (Art. 17 DSGVO), and a device whose
// session ended learns whether that or "Gerät entfernen" was the reason, so it wipes itself too.

export * as AccountDeletion from "./AccountDeletion.ts";

/** Why a session ended that leaves its device nothing to keep. */
export const Ending = Schema.Literals([
  // "Konto löschen", on this device or another.
  "accountDeleted",
  // "Gerät entfernen" on another device of the account (`Devices.remove`).
  "deviceRemoved",
]);

export type Ending = typeof Ending.Type;

export const WhyEnded = Schema.Struct({
  ending: Ending,
  /** `null` for a deletion by a release that didn't note it. */
  schoolEnded: Schema.NullOr(Schema.Boolean),
});

/** The request carries no valid session. */
export class SignedOut extends Schema.TaggedError<SignedOut, { readonly brand: unique symbol }>()(
  "AccountDeletion.SignedOut",
  {},
) {}

/** Deleting needs a sign-in in the last `Keys.freshSignInMinutes`, as a new passkey does. */
export class NotFresh extends Schema.TaggedError<NotFresh, { readonly brand: unique symbol }>()(
  "AccountDeletion.NotFresh",
  {},
) {}

/** A demo persona that every tester shares, so nobody deletes it (D98). */
export class DemoAccount extends Schema.TaggedError<
  DemoAccount,
  { readonly brand: unique symbol }
>()("AccountDeletion.DemoAccount", {}) {}

/** The server can't answer now, as when its database fails. Asking again later may work. */
export class Unavailable extends Schema.TaggedError<
  Unavailable,
  { readonly brand: unique symbol }
>()("AccountDeletion.Unavailable", {}) {}

export const Rpcs = RpcGroup.make(
  /**
   * Deletes the account of the request's session with everything the server keeps of it, and
   * ends the sessions of all its devices. A demo persona's refuses (`DemoAccount`).
   */
  Rpc.make("AccountDeletion.delete", {
    error: Schema.Union([SignedOut, NotFresh, DemoAccount]),
  }).middleware(Busy.Answer),
  /**
   * Whether the request's bearer token belonged to an account that was deleted or a device that
   * was removed. The release before `endedBy` asks this once its session ended, with the token it
   * still holds, and wipes itself on `true`.
   */
  Rpc.make("AccountDeletion.deleted", { success: Schema.Boolean, error: Unavailable }),
  /**
   * Why the request's bearer token's session ended, if the device should wipe itself: `null` for
   * an expiry, a sign-out or any other end, after which the device keeps its data (D27).
   */
  Rpc.make("AccountDeletion.endedBy", { success: Schema.NullOr(Ending), error: Unavailable }),
  /**
   * `endedBy` with whether the end of Studienbuch at the account's school was the reason, so the
   * device offers the entries before it wipes itself. A call of its own, because an app before it
   * can't read a new `Ending`. It names neither the school nor the account.
   */
  Rpc.make("AccountDeletion.whyEnded", { success: Schema.NullOr(WhyEnded), error: Unavailable }),
);
