/**
 * What the device engine needs from the app on each platform. Besides these it takes Effect's
 * `SqlClient` (one per device database) and `CryptoSuite` from `@stu/e2ee`. The Sync Lab provides
 * one set per virtual device.
 */
import type { AccountKey } from "@stu/e2ee";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import type * as RpcClient from "effect/rpc/RpcClient";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";
import type { Connection } from "../protocol/Connection.ts";

export * as Ports from "./Ports.ts";

/**
 * The secrets a device keeps outside its database. `pending-key` is a first device's new root key
 * while the server hasn't confirmed it, and `pending-card` a Notfallkarte the app still has work
 * for: the student hasn't saved it, or the server hasn't heard so. The engine reads none of them.
 * Nothing writes `unseen-cards` any more, but a device may hold one, which sign-out clears.
 */
export const SecretName = Schema.Literals([
  "root-key",
  "device-seed",
  "pending-key",
  "unseen-cards",
  "pending-card",
  "pending-passkey",
]);

export type SecretName = typeof SecretName.Type;

/** The platform's store refused, such as the iOS keychain before the first unlock after a boot. */
export class SecretsUnavailable extends Schema.TaggedError<
  SecretsUnavailable,
  { readonly brand: unique symbol }
>()("DeviceSecrets.SecretsUnavailable", {
  secret: Schema.Literals([...SecretName.literals, "key-pin"]),
}) {}

/**
 * Named bytes that survive restarts and never leave the device: the keychain on iOS and Android,
 * IndexedDB under a non-extractable key on the web, and memory only on a public computer, so
 * sign-out forgets them.
 */
export class DeviceSecrets extends Context.Service<
  DeviceSecrets,
  {
    /** `None` when the device never stored the secret, which is not a failure. */
    readonly get: (
      name: SecretName,
    ) => Effect.Effect<Option.Option<Uint8Array>, SecretsUnavailable>;
    readonly set: (name: SecretName, value: Uint8Array) => Effect.Effect<void, SecretsUnavailable>;
    readonly remove: (name: SecretName) => Effect.Effect<void, SecretsUnavailable>;
  }
>()("@stu/sync/client/Ports/DeviceSecrets") {}

/**
 * The newest key record of the account that this device verified (`AccountKey.Pin`), kept apart
 * from `DeviceSecrets`: sign-out and a wipe keep it, so a server that makes the device unlock again
 * can't hand it an older generation or a fork. A public computer keeps it in memory only.
 */
export class KeyPin extends Context.Service<
  KeyPin,
  {
    readonly get: Effect.Effect<Option.Option<AccountKey.Pin>, SecretsUnavailable>;
    readonly set: (pin: AccountKey.Pin) => Effect.Effect<void, SecretsUnavailable>;
    /**
     * Only "Neu verbinden" removes it, once the device took the server's chain with a key that
     * verified from the student's Notfallkarte or passkey (`Rejoin`).
     */
    readonly remove: Effect.Effect<void, SecretsUnavailable>;
  }
>()("@stu/sync/client/Ports/KeyPin") {}

/** The signed-in account that the device database belongs to, and its bearer token. */
export class Session extends Context.Service<
  Session,
  {
    /** Fixed for the database's lifetime: signing in as someone else opens another database. */
    readonly accountId: string;
    /** `None` after sign-out or after the session ended, until the same account signs in again. */
    readonly token: Effect.Effect<Option.Option<Redacted.Redacted>>;
    /** The token now, then each change, so the engine resumes when the account signs in again. */
    readonly changes: Stream.Stream<Option.Option<Redacted.Redacted>>;
    /**
     * The engine calls this when the server says the session of `token` is gone: the ticket route
     * answered 401, or the socket closed with `CloseCode.sessionEnded`. A newer token the device
     * holds by then stays. Local data and the outbox stay.
     */
    readonly ended: (token: Redacted.Redacted) => Effect.Effect<void>;
  }
>()("@stu/sync/client/Ports/Session") {}

/** Opening a connection failed. */
export class ConnectFailed extends Schema.TaggedError<
  ConnectFailed,
  { readonly brand: unique symbol }
>()("Transport.ConnectFailed", {
  reason: Schema.Literals([
    // The ticket route answered 401. The engine calls `Session.ended` and waits for a token.
    "session-ended",
    // The server or the network didn't answer. The supervisor backs off and tries again.
    "unreachable",
  ]),
}) {}

/** An upload or a download didn't happen. */
export class TransferFailed extends Schema.TaggedError<
  TransferFailed,
  { readonly brand: unique symbol }
>()("Transport.TransferFailed", {
  reason: Schema.Literals([
    // The account's blobs fill its quota. Only deleting some changes that.
    "quota-full",
    // The account may store no blobs.
    "not-allowed",
    // The account isn't in the command's space any more.
    "not-member",
    // The server, its bucket or the network didn't take it. The device tries again later.
    "unreachable",
  ]),
}) {}

/** Blobs as they travel, by hash, beside the connection rather than on it. */
export interface BlobRemote {
  readonly upload: (
    hash: string,
    ct: Uint8Array,
    from: Connection.Upload,
  ) => Effect.Effect<void, TransferFailed>;
  /** `None` when no row the account reads names the blob, or the server has it no more. */
  readonly download: (hash: string) => Effect.Effect<Option.Option<Uint8Array>, TransferFailed>;
}

export interface Connected {
  /** Carries `Protocol.Rpcs` with `Protocol.serialization`. */
  readonly protocol: RpcClient.Protocol["Service"];
  /**
   * Completes with the close code when the connection ends. A `Connection.CloseCode` stops the
   * reconnects. 4403 never wipes the device by itself: it wipes only when a pull answers
   * `Sync.DeviceRevoked`.
   */
  readonly closed: Effect.Effect<number>;
  /** As the session that connected. */
  readonly blobs: BlobRemote;
}

/**
 * Opens one connection, which its scope closes. The engine's own layer fetches a ticket and opens
 * the WebSocket through `Server`, `Session`, `HttpClient` and `Socket.WebSocketConstructor`. The
 * simulation and the Sync Lab provide theirs, with faults injected.
 */
export class Transport extends Context.Service<
  Transport,
  {
    /** Connects as the session of `token`. */
    readonly connect: (
      token: Redacted.Redacted,
    ) => Effect.Effect<Connected, ConnectFailed, Scope.Scope>;
  }
>()("@stu/sync/client/Ports/Transport") {}

/** Where the server is: `EXPO_PUBLIC_API_URL` on native, the page's own origin on the web. */
export class Server extends Context.Service<Server, { readonly origin: URL }>()(
  "@stu/sync/client/Ports/Server",
) {}

export interface LifecycleState {
  /** The app is on screen (native) or its tab is visible (web). */
  readonly foreground: boolean;
  /** The platform reports a network, which is a hint: only a connection proves it. */
  readonly online: boolean;
}

/**
 * The app's state, which the connection supervisor follows: it pulls on foreground, resets its
 * backoff on a network change, and replaces the socket after a long background.
 */
export class Lifecycle extends Context.Service<
  Lifecycle,
  {
    /** The state now, then each change. */
    readonly changes: Stream.Stream<LifecycleState>;
  }
>()("@stu/sync/client/Ports/Lifecycle") {}
