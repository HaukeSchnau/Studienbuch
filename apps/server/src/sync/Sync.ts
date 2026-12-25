/**
 * The sync engine in the server process: Studienbuch's definition over the server's Postgres,
 * pokes through a `LISTEN` connection of their own, and the routes at `/api/sync`. Its sessions
 * come from `Auth.layer`, the `Ports.SessionResolver` over Better Auth, its key records from the
 * key store, its hold on an account from the account's deletion, and its blobs from the bucket.
 */
import * as PgClient from "@effect/sql-pg/PgClient";
import { Studienbuch } from "@stu/core";
import { CryptoSuite } from "@stu/e2ee";
import { Listener, Ports, SyncServer } from "@stu/sync/server";
import { System } from "@stu/api/System";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { Deletion } from "../account/Deletion.ts";
import { S3Bucket } from "../infra/blobs/S3Bucket.ts";
import { Deployment } from "../infra/config/Deployment.ts";
import { KeyStore } from "../keys/KeyStore.ts";
import { PhotoAccounts } from "./PhotoAccounts.ts";

export * as Sync from "./Sync.ts";

/** Only development and preview servers show the Sync Lab what they hold. */
const inspection = Layer.unwrap(
  Effect.map(Deployment.Current, ({ environment }) =>
    SyncServer.inspection(System.isDevelopmentOrPreview(environment)),
  ),
);

/** The key records a `Seal`'s signatures are checked against, from the key store. */
export const accountKeys = Layer.effect(
  Ports.AccountKeys,
  Effect.map(SqlClient.SqlClient, (sql) =>
    Ports.AccountKeys.of({
      newest: (account) =>
        KeyStore.newest(account).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
      renewing: (account) =>
        KeyStore.renewalDue(account).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
    }),
  ),
);

export const layer = Layer.merge(SyncServer.routes, inspection).pipe(
  Layer.provideMerge(SyncServer.layer(Studienbuch.schema)),
  Layer.provide(
    Layer.mergeAll(
      Listener.layer(PgClient.PgClient, (notification) => notification.payload),
      accountKeys,
      Deletion.accounts,
      S3Bucket.layer,
      PhotoAccounts.layer,
      CryptoSuite.layer,
    ),
  ),
);
