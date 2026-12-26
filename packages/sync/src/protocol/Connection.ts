/**
 * How a device reaches `Protocol.Rpcs`. Right before each connect it posts its bearer token to the
 * ticket route and opens the WebSocket with the ticket in the URL, because a browser can't set
 * headers on an upgrade, and one tab may hold devices of several accounts.
 */
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { Ids } from "./Ids.ts";

export * as Connection from "./Connection.ts";

/** `POST` with `Authorization: Bearer <session token>`. Without a valid session it answers 401. */
export const ticketPath = "/api/sync/ticket";

/** A ticket opens one connection, within 30 seconds of its issue. */
export const Ticket = Schema.Struct({ ticket: Schema.String });

/**
 * A blob by its hash, 503 without a bucket. `PUT`, with `Upload` in the query, stores it: 204, or
 * 400 for other bytes, 403 outside the space, 413 past `SealedBlob.maxSealed`, 423 from an account
 * that may store none, 507 past the quota. `GET` answers its account and the members of a space whose
 * live row names it, and 404 to everyone else.
 */
export const blobPath = "/api/blobs/:hash";

export const blobUrl = (origin: URL, hash: string): URL =>
  new URL(blobPath.replace(":hash", hash), origin);

/** The space of the command that brings the blob, and when the user made it. */
export const Upload = Schema.Struct({ space: Ids.Id, at: Schema.DateTimeUtcFromString });

export type Upload = typeof Upload.Type;

export const uploadUrl = (origin: URL, hash: string, { space, at }: Upload): URL => {
  const url = blobUrl(origin, hash);

  url.searchParams.set("space", space);
  url.searchParams.set("at", DateTime.formatIso(at));

  return url;
};

/** The WebSocket, with the ticket in the query parameter `ticket`. An unknown ticket gets 401. */
export const socketPath = "/api/sync";

/**
 * The largest WebSocket message either side sends. A device batches its push under it, and the
 * server closes a connection that sends a larger one with 1009.
 */
export const maxMessageBytes = 16 * 1024 * 1024;

/** The socket's URL on a server origin, `wss:` for an `https:` origin. */
export const socketUrl = (origin: URL, ticket: string): URL => {
  const url = new URL(socketPath, origin);

  url.protocol = origin.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("ticket", ticket);

  return url;
};

/**
 * The codes the server closes a connection with, after the matching error when a call was in
 * flight. A device reconnects with backoff after any other close. Old clients rely on these
 * numbers, so they never change.
 */
export const CloseCode = {
  /**
   * The session was revoked or has ended. The device keeps its data and its outbox, stops
   * reconnecting and asks for sign-in.
   */
  sessionEnded: 4401,
  /**
   * Another device removed this one. The device connects once more and pulls, and wipes its data
   * and keys only when that pull answers `Sync.DeviceRevoked`, so a close alone never wipes it.
   */
  deviceRevoked: 4403,
  /** The client's contract is too old (`Sync.UpdateRequired`). The device waits for an update. */
  updateRequired: 4426,
} as const;
