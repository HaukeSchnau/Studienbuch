import type * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import type { TabOwner } from "../device/TabOwner.ts";
import type { Keychain } from "../keychain/Keychain.ts";

// The databases a device keeps, whichever SQLite build holds them (ADR 0013). `database.ts` opens
// and deletes them on iOS and Android, `database.web.ts` in a browser.

export * as Databases from "./Databases.ts";

/** Where one database of a device lives. */
export interface Location {
  /** `Device.Options.name`. In a browser, each device has its own OPFS directory and owner lock. */
  readonly device: string;
  /** `Names.database` for an account's database, or a fixed name such as `diagnostics`. */
  readonly name: string;
  /** Kept in memory only, so it is gone once its scope closes. */
  readonly memory: boolean;
}

/**
 * Whether this device keeps databases across restarts: a phone always, a browser when it offers
 * OPFS. Safari's private windows don't, and their databases live in memory.
 */
export type Keeps = Effect.Effect<boolean>;

/** Opens a database as `SqlClient` for the layer's lifetime. */
export type Open = (
  location: Location,
) => Layer.Layer<
  SqlClient.SqlClient,
  SqlError.SqlError | Keychain.Unavailable | TabOwner.InUse,
  Keychain.Store
>;

/** Whether this device keeps a database at `location`, without making one: its key is there. */
export type Holds = (
  location: Location,
) => Effect.Effect<boolean, Keychain.Unavailable, Keychain.Store>;

/** The platform refused to delete a database's files. */
export class RemoveFailed extends Schema.TaggedError<
  RemoveFailed,
  { readonly brand: unique symbol }
>()("Databases.RemoveFailed", { cause: Schema.Defect() }) {}

/**
 * Deletes a database and its key. Close it first: an open database can't be deleted. Deleting one
 * that doesn't exist succeeds.
 */
export type Remove = (
  location: Location,
) => Effect.Effect<void, RemoveFailed | Keychain.Unavailable, Keychain.Store>;

/**
 * Deletes what M0 builds kept, before databases had owners: one `studienbuch.db` and its key on a
 * phone, `device-*` directories in a browser's OPFS. They held only a start counter. What can't go
 * now (a browser tab of an M0 build still holding its directory) goes at a later start.
 */
export type RemoveLeftovers = Effect.Effect<void, never, Keychain.Store>;
