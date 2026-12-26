import * as NodeServices from "@effect/platform-node/NodeServices";
import * as PgClient from "@effect/sql-pg/PgClient";
import { describe, expect, layer } from "@effect/vitest";
import { Notebook, Studienbuch } from "@stu/core";
import { CryptoSuite, SealedBlob } from "@stu/e2ee";
import { Connection } from "@stu/sync";
import { Listener, Ports, Spaces, SyncServer } from "@stu/sync/server";
import { Postgres18 } from "@stu/sync/testing";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { Deletion } from "../account/Deletion.ts";
import { GarageTesting } from "../infra/blobs/GarageTesting.ts";
import { S3Bucket } from "../infra/blobs/S3Bucket.ts";
import { DatabaseTesting } from "../infra/database/DatabaseTesting.ts";
import { HttpServerTesting } from "../infra/http/HttpServerTesting.ts";
import { TelemetryTesting } from "../infra/telemetry/TelemetryTesting.ts";
import { SchoolTesting } from "../school/SchoolTesting.ts";
import { PhotoAccounts } from "./PhotoAccounts.ts";
import { Sync } from "./Sync.ts";

/** Whoever sends the account's id as its bearer token. */
const sessions = Layer.succeed(
  Ports.SessionResolver,
  Ports.SessionResolver.of({
    resolve: (headers) =>
      Effect.succeed(
        Option.map(Headers.get(headers, "authorization"), (value) => ({
          accountId: value.replace(/^Bearer /u, ""),
          sessionId: "session",
          expiresAt: DateTime.makeUnsafe("2100-01-01T00:00:00Z"),
        })),
      ),
    revoked: Stream.never,
  }),
);

/** The routes as `serve` runs them, on the HTTP adapter of the runtime, over Garage and Postgres. */
const server = HttpRouter.serve(SyncServer.routes, { disableListenLog: true }).pipe(
  Layer.provideMerge(SyncServer.layer(Studienbuch.schema)),
  Layer.provide(
    Layer.mergeAll(
      Listener.layer(PgClient.PgClient, (notification) => notification.payload),
      sessions,
      Sync.accountKeys,
      Deletion.accounts,
      S3Bucket.layer.pipe(Layer.provide(GarageTesting.layer)),
      PhotoAccounts.layer.pipe(
        Layer.provide(
          ConfigProvider.layer(ConfigProvider.fromEnv({ env: { PHOTO_ACCOUNTS: "ada" } })),
        ),
      ),
    ),
  ),
  Layer.provideMerge(CryptoSuite.layer),
  Layer.provideMerge(HttpServerTesting.layer),
  Layer.provideMerge(DatabaseTesting.serving),
  Layer.provideMerge(DatabaseTesting.prepared),
  Layer.provideMerge(NodeServices.layer),
  Layer.provideMerge(TelemetryTesting.layer),
);

const send = (request: HttpClientRequest.HttpClientRequest) =>
  HttpClient.HttpClient.use((client) =>
    client.execute(HttpClientRequest.bearerToken(request, "ada")),
  ).pipe(Effect.withTracerEnabled(false));

describe.skipIf(Postgres18.socket === null)("The blob routes", () => {
  layer(server, { excludeTestServices: true })((it) => {
    it.effect("carry a photo through the bucket and leave no trace of who fetched which", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const spaces = yield* Spaces.Service;
        const telemetry = yield* TelemetryTesting.Captured;
        yield* SchoolTesting.account("ada");
        yield* spaces.create("ada-notebook", Notebook.Space);
        yield* spaces.addMember("ada-notebook", "ada", "owner");

        const content = Uint8Array.from({ length: 900_000 }, (_, index) => index & 0xff);
        const { hash, key, ct } = yield* SealedBlob.seal(content).pipe(Effect.orDie);
        const path = Connection.blobPath.replace(":hash", hash);

        const put = HttpClientRequest.bodyUint8Array(
          HttpClientRequest.put(`${path}?space=ada-notebook&at=2026-12-24T07:45:00.000Z`),
          ct,
        );

        expect((yield* send(put)).status).toBe(204);
        yield* sql`
          insert into sync_row (space_id, tbl, id, version, envelope, ct)
          values ('ada-notebook', '', 'entry', 1,
            jsonb_build_object('blobs', jsonb_build_array(${hash}::text)), '\\x00')
        `;

        const answer = yield* send(HttpClientRequest.get(path));
        const received = new Uint8Array(yield* answer.arrayBuffer);
        expect(yield* SealedBlob.open(key, received)).toEqual(content);
        expect(answer.headers["cache-control"]).toBe("no-store");

        yield* telemetry.served;
        expect(telemetry.lines.length).toBeGreaterThan(0);
        expect(
          telemetry.lines.filter((line) => line.includes(hash) || line.includes("07:45")),
        ).toEqual([]);
      }),
    );

    it.effect("stop a body past the largest blob, whether or not it says its length", () =>
      Effect.gen(function* () {
        const path = `${Connection.blobPath.replace(":hash", "0".repeat(64))}?space=ada-notebook&at=2026-12-24T07:45:00.000Z`;

        const endless = HttpClientRequest.bodyStream(
          HttpClientRequest.put(path),
          Stream.fromIterable(Array.from({ length: 200 }, () => new Uint8Array(65_536))),
        );

        const long = HttpClientRequest.bodyUint8Array(
          HttpClientRequest.put(path),
          new Uint8Array(SealedBlob.maxSealed + 1),
        );

        expect([(yield* send(endless)).status, (yield* send(long)).status]).toEqual([413, 413]);
      }),
    );
  });
});
