/**
 * Why the server refused a command. It still counts as processed, its effect leaves the device,
 * and the device that sent it shows "Nicht übernommen" with one sentence per tag. A reason is the
 * mutator's own error, a `Tx.*` error from running it again, or one of the engine's below.
 */
import * as Schema from "effect/Schema";
import { Ids } from "./Ids.ts";

export * as Refusal from "./Refusal.ts";

/**
 * The author isn't the connection's account, or not a member of the space, as when a modified app
 * writes into another student's notebook.
 */
export class NotMember extends Schema.TaggedError<NotMember, { readonly brand: unique symbol }>()(
  "Sync.NotMember",
  { space: Ids.Id },
) {}

/** The author's role in the space may not write there. */
export class NotAllowed extends Schema.TaggedError<NotAllowed, { readonly brand: unique symbol }>()(
  "Sync.NotAllowed",
  { space: Ids.Id },
) {}

/** A confirmation froze the row. */
export class Locked extends Schema.TaggedError<Locked, { readonly brand: unique symbol }>()(
  "Sync.Locked",
  { space: Ids.Id, id: Ids.Id },
) {}

/** A sealed write's envelope names a format or suite the server doesn't know, or its signature fails. */
export class BadEnvelope extends Schema.TaggedError<
  BadEnvelope,
  { readonly brand: unique symbol }
>()("Sync.BadEnvelope", { space: Ids.Id, id: Ids.Id }) {}

/** A sealed row's ciphertext is larger than `Command.maxSealedBytes`. */
export class TooLarge extends Schema.TaggedError<TooLarge, { readonly brand: unique symbol }>()(
  "Sync.TooLarge",
  { space: Ids.Id, id: Ids.Id },
) {}

/** No `Mutate` mutator of that name exists on the server, or it was retired. */
export class UnknownMutator extends Schema.TaggedError<
  UnknownMutator,
  { readonly brand: unique symbol }
>()("Sync.UnknownMutator", { mutator: Ids.Name }) {}

/** The arguments don't decode with the mutator's codec for that version. */
export class InvalidArgs extends Schema.TaggedError<
  InvalidArgs,
  { readonly brand: unique symbol }
>()("Sync.InvalidArgs", { mutator: Ids.Name, version: Schema.Int }) {}

export const Engine = Schema.Union([
  NotMember,
  NotAllowed,
  Locked,
  BadEnvelope,
  TooLarge,
  UnknownMutator,
  InvalidArgs,
]);

export type Engine = typeof Engine.Type;

/**
 * A sealed command the device refuses itself, because a row it writes is on the server in a form
 * this build can't open: a newer format, or a key epoch the device holds no key for yet. A write
 * would replace content the device never read. The server never sends it.
 */
export class Unreadable extends Schema.TaggedError<Unreadable, { readonly brand: unique symbol }>()(
  "SyncClient.Unreadable",
  { space: Ids.Id, id: Ids.Id },
) {}

/**
 * A sealed row of `table` under the id of a live row of `heldBy` in its space, which the device
 * refuses itself: the server keeps a space's encrypted rows under one set of ids, blind to their
 * tables, and would replace that row. It is a mutator's bug, such as a single-row table under the
 * notebook's id, which its profile holds. Give such a table a fixed id of its own.
 */
export class IdTaken extends Schema.TaggedError<IdTaken, { readonly brand: unique symbol }>()(
  "SyncClient.IdTaken",
  { space: Ids.Id, id: Ids.Id, table: Ids.Name, heldBy: Ids.Name },
) {}

/**
 * A command the server ran or refused at least 89 days ago, as far as the device can tell, whose
 * record the server has forgotten. Its rows don't hold the command's effect: another device may
 * have changed them since, or the server refused it, so the device doesn't send it again.
 */
export class OutcomeUnknown extends Schema.TaggedError<
  OutcomeUnknown,
  { readonly brand: unique symbol }
>()("SyncClient.OutcomeUnknown", {}) {}

/** The account's stored blobs fill its quota, so the server took no upload of the command's blob. */
export class BlobQuotaFull extends Schema.TaggedError<
  BlobQuotaFull,
  { readonly brand: unique symbol }
>()("SyncClient.BlobQuotaFull", {}) {}

/** The account may store no blobs, so the server took no upload of the command's blob. */
export class BlobNotAllowed extends Schema.TaggedError<
  BlobNotAllowed,
  { readonly brand: unique symbol }
>()("SyncClient.BlobNotAllowed", {}) {}

/**
 * The server lacks a blob the command's row names, and the device doesn't hold it either, which
 * only a bug causes: the device keeps a blob it made until its command is settled for good.
 */
export class BlobLost extends Schema.TaggedError<BlobLost, { readonly brand: unique symbol }>()(
  "SyncClient.BlobLost",
  {},
) {}

/** The refusals a device gives a command itself. The server never sends them. */
export const Device = Schema.Union([
  Unreadable,
  IdTaken,
  OutcomeUnknown,
  BlobQuotaFull,
  BlobNotAllowed,
  BlobLost,
]);

export type Device = typeof Device.Type;

/**
 * Any refusal as it travels: its tag and its encoded fields. A device decodes the tags it knows
 * and shows a general sentence for a tag from a newer server.
 */
export const Reason = Schema.StructWithRest(Schema.Struct({ _tag: Schema.String }), [
  Schema.Record(Schema.String, Schema.Json),
]);

export type Reason = typeof Reason.Type;
