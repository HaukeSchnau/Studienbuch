import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Busy } from "./Busy.ts";

// "Geräte": the devices signed in to the account, one per session, and removing one. A device's
// name is encrypted notebook content (`DeviceName`), so the server answers ids and times only.

export * as Devices from "./Devices.ts";

/** One signed-in device: a session of the account. */
export class Device extends Schema.Class<Device, { readonly brand: unique symbol }>(
  "Devices.Device",
)({
  /** The session's id, the key of the device's `DeviceName` row (`DeviceName.idOf`). */
  id: Schema.String,
  signedInAt: Schema.DateTimeUtc,
  /** When the session last renewed, which a device in use does at most once a day (D27). */
  renewedAt: Schema.DateTimeUtc,
  /** Whether it is the session asking. */
  current: Schema.Boolean,
}) {}

/** The request carries no valid session. */
export class SignedOut extends Schema.TaggedError<SignedOut, { readonly brand: unique symbol }>()(
  "Devices.SignedOut",
  {},
) {}

/** Removing a device needs a sign-in in the last `Keys.freshSignInMinutes`, as deleting does. */
export class NotFresh extends Schema.TaggedError<NotFresh, { readonly brand: unique symbol }>()(
  "Devices.NotFresh",
  {},
) {}

/**
 * The id names no other device of the account: it ended already, belongs to another account, or
 * is the asking device's own, which signs out instead.
 */
export class NotFound extends Schema.TaggedError<NotFound, { readonly brand: unique symbol }>()(
  "Devices.NotFound",
  {},
) {}

/** A demo persona that every tester shares, so nobody signs out another tester's device (D98). */
export class DemoAccount extends Schema.TaggedError<
  DemoAccount,
  { readonly brand: unique symbol }
>()("Devices.DemoAccount", {}) {}

export const Rpcs = RpcGroup.make(
  /** The account's sessions that haven't expired, the oldest sign-in first. */
  Rpc.make("Devices.list", { success: Schema.Array(Device), error: SignedOut }),
  /**
   * Ends another device's session. The device wipes itself when it next reaches the server
   * (`AccountDeletion.endedBy`). A demo persona's refuses (`DemoAccount`).
   */
  Rpc.make("Devices.remove", {
    payload: { id: Schema.String },
    error: Schema.Union([SignedOut, NotFresh, NotFound, DemoAccount]),
  }),
).middleware(Busy.Answer);
