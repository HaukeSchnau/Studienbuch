/**
 * What the server engine needs from `apps/server`. Besides this it takes Effect's `SqlClient` on
 * PostgreSQL 18 and `CryptoSuite` from `@stu/e2ee`, for the signatures it checks.
 */
import type { AccountKey } from "@stu/e2ee";
import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import type * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as SqlError from "effect/sql/SqlError";
import type * as Stream from "effect/Stream";

export * as Ports from "./Ports.ts";

export interface ResolvedSession {
  readonly accountId: string;
  readonly sessionId: string;
  readonly expiresAt: DateTime.Utc;
}

/**
 * Better Auth's sessions, as the ticket route and every connection see them. A connection lives
 * as long as its session: the server closes it with `CloseCode.sessionEnded` once the session is
 * revoked or has ended.
 */
export class SessionResolver extends Context.Service<
  SessionResolver,
  {
    /**
     * The session behind a request's bearer token, or `None` without a valid one. Answers or dies
     * within 10 s, so a session store that hangs ends a check instead of stopping it.
     */
    readonly resolve: (headers: Headers.Headers) => Effect.Effect<Option.Option<ResolvedSession>>;
    /** The ids of sessions as they are revoked, such as at sign-out on another device. */
    readonly revoked: Stream.Stream<string>;
  }
>()("@stu/sync/server/Ports/SessionResolver") {}

/**
 * The accounts `apps/server` keeps. Deleting an account locks it, so every command, whose first
 * statement registers or bumps its client, holds the account first: a deletion under way waits for
 * the command and then deletes what it wrote, and a command after the deletion finds it gone.
 */
export class Accounts extends Context.Service<
  Accounts,
  {
    /** Holds the account for share until the transaction ends. False once it's gone. */
    readonly hold: (accountId: string) => Effect.Effect<boolean, SqlError.SqlError>;
  }
>()("@stu/sync/server/Ports/Accounts") {}

/**
 * The account key records `apps/server` keeps, which a `Seal` checks its key boxes' and history
 * links' signatures against.
 */
export class AccountKeys extends Context.Service<
  AccountKeys,
  {
    /**
     * The account's newest key record, or `None` before a device published one. A `Seal` reads it
     * after locking its spaces and holds it for share until commit: a renewal that locks it later
     * waits, and one that commits while the read is under way goes unseen.
     */
    readonly newest: (
      accountId: string,
    ) => Effect.Effect<Option.Option<AccountKey.Record>, SqlError.SqlError>;
    /**
     * Whether a removal made the account's root key due for renewal. Its `Seal` commands wait
     * (`Retry`) until a device renews the key, so nothing more is sealed under the old one.
     */
    readonly renewing: (accountId: string) => Effect.Effect<boolean, SqlError.SqlError>;
  }
>()("@stu/sync/server/Ports/AccountKeys") {}

/** The bucket didn't answer, or answered with a failure. The caller tries again later. */
export class BucketUnavailable extends Schema.TaggedError<
  BucketUnavailable,
  { readonly brand: unique symbol }
>()("BlobStore.BucketUnavailable", {}) {}

/** An object of the bucket, by its blob's hash. */
export interface StoredBlob {
  readonly hash: string;
  readonly bytes: number;
  /** When its last upload stored it, by the bucket's clock, which a restore doesn't take back. */
  readonly storedAt: DateTime.Utc;
}

/**
 * The bucket that holds the blobs' ciphertexts, by hash. Every call answers or fails within 10 s,
 * because some run while a transaction holds locks (`Blobs`).
 */
export interface Bucket {
  readonly put: (hash: string, ct: Uint8Array) => Effect.Effect<void, BucketUnavailable>;
  readonly get: (hash: string) => Effect.Effect<Option.Option<Uint8Array>, BucketUnavailable>;
  readonly holds: (hash: string) => Effect.Effect<boolean, BucketUnavailable>;
  /** Deleting an object that is gone succeeds. */
  readonly remove: (hash: string) => Effect.Effect<void, BucketUnavailable>;
  readonly list: Stream.Stream<StoredBlob, BucketUnavailable>;
}

/**
 * `None` on a server without a bucket: its blob routes answer 503, but for an upload of an account
 * that may store none (`BlobQuota`), and nothing else changes.
 */
export class BlobStore extends Context.Service<BlobStore, Option.Option<Bucket>>()(
  "@stu/sync/server/Ports/BlobStore",
) {}

/**
 * How much each account may store in the bucket. One with 0 uploads nothing: its device hears that
 * for good (`Blobs.NotAllowed`) and still downloads every photo its rows name.
 */
export class BlobQuota extends Context.Service<
  BlobQuota,
  { readonly bytesOf: (accountId: string) => number }
>()("@stu/sync/server/Ports/BlobQuota") {}
