/**
 * A Garage of its own for a test, with an empty bucket: the S3 server of the dev instance and of
 * `serverSmoke`. It needs `garage` on `PATH`, as the dev shell and CI's have it.
 */
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpServer from "effect/http/HttpServer";
import * as Layer from "effect/Layer";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schedule from "effect/Schedule";
// `NodeHttpServer.layer` takes the server it serves on, here only to learn a free port.
// oxlint-disable-next-line effecttsgo/node-builtin-import -- see above
import * as NodeHttp from "node:http";

export * as GarageTesting from "./GarageTesting.ts";

const accessKey = "GK31c2f218a2e44f485b94239e";
const secretKey = "b892c0665f0ada8a4755dae98baa3b133590e11dae3bcc1f9d769d67f16c3835";

/** A port nobody listens on, as it was a moment ago. */
const freePort = NodeHttpServer.layer(() => NodeHttp.createServer(), {
  host: "127.0.0.1",
  port: 0,
}).pipe(
  Layer.build,
  Effect.map((context) => {
    const { address } = Context.get(context, HttpServer.HttpServer);

    return address._tag === "UnixPathAddress" ? 0 : address.port;
  }),
  Effect.scoped,
);

/** Starts Garage for the scope and answers the `S3_*` variables that reach its bucket. */
export const start = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const http = yield* HttpClient.HttpClient;
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "stu-garage-" });
  const s3 = yield* freePort;
  const rpc = yield* freePort;

  yield* fs.writeFileString(
    `${directory}/garage.toml`,
    `metadata_dir = "${directory}/meta"
data_dir = "${directory}/data"
db_engine = "sqlite"
replication_factor = 1
rpc_bind_addr = "127.0.0.1:${rpc}"
rpc_secret = "${"0".repeat(64)}"
[s3_api]
s3_region = "garage"
api_bind_addr = "127.0.0.1:${s3}"
`,
  );

  yield* spawner.spawn(
    ChildProcess.make(
      "garage",
      ["-c", `${directory}/garage.toml`, "server", "--single-node", "--default-bucket"],
      {
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
        killSignal: "SIGKILL",
        extendEnv: true,
        env: {
          GARAGE_DEFAULT_ACCESS_KEY: accessKey,
          GARAGE_DEFAULT_SECRET_KEY: secretKey,
          GARAGE_DEFAULT_BUCKET: "test",
        },
      },
    ),
  );

  const endpoint = `http://127.0.0.1:${s3}`;

  // An unsigned request answers 403 once the bucket is there, and 404 or nothing before.
  yield* http.get(`${endpoint}/test`).pipe(
    Effect.filterOrFail(({ status }) => status === 403),
    Effect.retry(Schedule.spaced("50 millis").pipe(Schedule.upTo({ duration: "20 seconds" }))),
  );

  return {
    S3_ENDPOINT: endpoint,
    S3_REGION: "garage",
    S3_BUCKET: "test",
    S3_ACCESS_KEY_ID: accessKey,
    S3_SECRET_ACCESS_KEY: secretKey,
  };
}).pipe(Effect.provide(FetchHttpClient.layer), Effect.orDie);

/** Only `S3_*`, for `S3Bucket.layer`: the dev shell sets the dev instance's, which must not win. */
export const layer = Layer.unwrap(
  Effect.map(start, (env) => ConfigProvider.layer(ConfigProvider.fromEnv({ env }))),
);
