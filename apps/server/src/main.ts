import * as BunHttpServer from "@effect/platform-bun/BunHttpServer";
import * as BunRuntime from "@effect/platform-bun/BunRuntime";
import * as BunServices from "@effect/platform-bun/BunServices";
import * as Cause from "effect/Cause";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as ClusterCron from "effect/cluster/ClusterCron";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Cron from "effect/Cron";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpEffect from "effect/http/HttpEffect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as References from "effect/References";
import * as Runtime from "effect/Runtime";
import * as Schema from "effect/Schema";
import * as NodeURL from "node:url";
import { Connection, Textless } from "@stu/sync";
import { SyncServer, Tables as SyncTables } from "@stu/sync/server";
import packageJson from "../package.json" with { type: "json" };
import { Deletion } from "./account/Deletion.ts";
import { AccountsCommand } from "./account/AccountsCommand.ts";
import { InactiveAccounts } from "./account/InactiveAccounts.ts";
import { Auth } from "./auth/Auth.ts";
import { Expiry } from "./auth/Expiry.ts";
import { SessionsCommand } from "./auth/SessionsCommand.ts";
import { DemoAccounts } from "./demo/DemoAccounts.ts";
import { Seed } from "./demo/Seed.ts";
import { Worktree } from "./dev/Worktree.ts";
import { Deployment } from "./infra/config/Deployment.ts";
import { SecretFiles } from "./infra/config/SecretFiles.ts";
import { Database } from "./infra/database/Database.ts";
import { Migrations } from "./infra/database/Migrations.ts";
import { Jobs } from "./infra/jobs/Jobs.ts";
import { Mail } from "./infra/mail/Mail.ts";
import { Telemetry } from "./infra/telemetry/Telemetry.ts";
import { ImportCommand } from "./import/ImportCommand.ts";
import { ImportJob } from "./import/ImportJob.ts";
import { RetentionSweep } from "./import/RetentionSweep.ts";
import { KeyStore } from "./keys/KeyStore.ts";
import { KeysCommand } from "./keys/KeysCommand.ts";
import { Health } from "./routes/Health.ts";
import { DevServers } from "./routes/DevServers.ts";
import { Rpc } from "./routes/Rpc.ts";
import { DeletionListJob } from "./restore/DeletionListJob.ts";
import { DeletionRepeat } from "./restore/DeletionRepeat.ts";
import { DeletionStore } from "./restore/DeletionStore.ts";
import { RestoreCommand } from "./restore/RestoreCommand.ts";
import { AccessCodes } from "./school/AccessCodes.ts";
import { AccessCommand } from "./school/AccessCommand.ts";
import { SchoolCommand } from "./school/SchoolCommand.ts";
import { WebBuilds } from "./routes/WebBuilds.ts";
import { WellKnown } from "./routes/WellKnown.ts";
import { BlobJob } from "./sync/BlobJob.ts";
import { CompactionJob } from "./sync/CompactionJob.ts";
import { Notebooks } from "./sync/Notebooks.ts";
import { Sync } from "./sync/Sync.ts";
import { Updates } from "./updates/Updates.ts";
import { UpdatesCommand } from "./updates/UpdatesCommand.ts";

// This file runs as `src/main.ts` in the workspace and as `server/main.mjs` in the release bundle,
// which keeps `migrations/`, `web/` and `app/` beside `server/` (hosting.md, section 2).
const besideServer = (name: string) =>
  NodeURL.fileURLToPath(new URL(`../${name}/`, import.meta.url));

const withDatabase = (database: typeof Database.layer) =>
  Layer.mergeAll(
    database,
    Migrations.layerRelease(besideServer("migrations")),
    Telemetry.layer,
  ).pipe(Layer.provideMerge(Deployment.layer));

const runtime = withDatabase(Database.commandLayer);

// devenv runs Vite and Metro beside the server and names them, and a release serves their builds.
const webBuilds = Config.all({
  web: Config.String("STUDIENBUCH_DEV_WEB_URL"),
  app: Config.String("STUDIENBUCH_DEV_APP_URL"),
}).pipe(
  Config.option,
  Effect.map(
    Option.match({
      onNone: () => WebBuilds.layer({ web: besideServer("web"), app: besideServer("app") }),
      onSome: DevServers.layer,
    }),
  ),
  Layer.unwrap,
);

// iOS's URL cache keeps every answer that doesn't forbid it, with the request's body and
// Authorization header: passwords, mail codes and tokens. So no answer that names no lifetime of its
// own is kept: the whole API, its errors and unknown paths among them. The web builds name theirs.
const noStore = HttpRouter.middleware(
  (app) =>
    HttpEffect.withPreResponseHandler(app, (_, response) =>
      Effect.succeed(
        response.headers["cache-control"] === undefined
          ? HttpServerResponse.setHeader(response, "cache-control", "no-store")
          : response,
      ),
    ),
  { global: true },
);

const http = (updates: Option.Option<string>) =>
  HttpRouter.serve(
    Layer.mergeAll(
      Health.layer,
      Rpc.layer,
      Sync.layer,
      webBuilds,
      Auth.route,
      WellKnown.layer,
      Updates.layer(updates),
      noStore,
      Worktree.layer,
    ),
  ).pipe(
    Layer.provide(Auth.layer({ keys: KeyStore.authSteps }).pipe(Layer.provide(Mail.layer))),
    Layer.provide(
      BunHttpServer.layerConfig({
        hostname: Config.String("HOST"),
        port: Config.Port("PORT"),
        // Bun closes a connection after 10 s without a byte, a request that is still running
        // included; Node's server set no such limit. 255 s is the most Bun allows.
        idleTimeout: Config.succeed(255),
        // On SIGTERM the server stops accepting connections and lets running requests finish.
        gracefulShutdownTimeout: Config.succeed(Duration.seconds(10)),
        websocket: Config.succeed({ maxPayloadLength: Connection.maxMessageBytes }),
      }),
    ),
  );

// Every full hour, sign-ups nobody can finish, auth's expired sessions and codes and keys' seal
// fetches older than 12 months go, as the privacy notice promises. The next run deletes whatever a
// failed one left.
const expiry = ClusterCron.make({
  name: "expiry",
  cron: Cron.parseUnsafe("0 * * * *"),
  execute: Effect.flatMap(DateTime.now, (now) =>
    Effect.andThen(Expiry.sweep(now), KeyStore.sweepFetches(now)),
  ).pipe(Effect.andThen(Jobs.recordRun("expiry"))),
});

const serve = Effect.fn("Server.serve")(
  function* (updates: Option.Option<string>) {
    yield* Migrations.requireHead(yield* Migrations.Release);
    yield* RestoreCommand.requireOpen;

    return yield* Layer.launch(
      Layer.mergeAll(
        SyncServer.closeFirst.pipe(Layer.provide(http(updates))),
        Jobs.layer({
          import: ImportJob.layer,
          retention: RetentionSweep.layer,
          compaction: CompactionJob.layer,
          // The same layers as Auth's, so a deletion ends sessions for the resolver serving them.
          expiry: expiry.pipe(Layer.provide(Deletion.ended)),
          "inactive-accounts": InactiveAccounts.layer.pipe(
            Layer.provide([Mail.layer, Deletion.ended]),
          ),
          admissions: AccessCodes.layer,
          blobs: BlobJob.layer,
          deletions: DeletionListJob.layer,
        }),
      ),
    );
  },
  Effect.provide(withDatabase(Database.layer)),
);

const prepare = Effect.gen(function* () {
  const applied = yield* Migrations.prepare(yield* Migrations.Release);
  yield* Effect.logInfo(applied.length === 0 ? "The schema is at head" : "Applied migrations").pipe(
    Effect.annotateLogs({ applied }),
  );
  yield* DeletionRepeat.start.pipe(Effect.provide(DeletionStore.layer));
  yield* RestoreCommand.requireOpen;
  yield* Seed.whenEnabled.pipe(Effect.provide(DemoAccounts.seeding));
}).pipe(Effect.provide(runtime));

class InvariantBroken extends Schema.TaggedError<
  InvariantBroken,
  { readonly brand: unique symbol }
>()("Verify.InvariantBroken", {
  invariant: Schema.String,
}) {}

const verify = Effect.gen(function* () {
  yield* Migrations.verify(yield* Migrations.Release);
  const db = yield* Database.Drizzle;

  if ((yield* db.$count(SyncTables.syncEpoch)) !== 1) {
    return yield* InvariantBroken.make({ invariant: "sync_epoch holds exactly one row" });
  }

  if ((yield* Notebooks.mismatched).length > 0) {
    return yield* InvariantBroken.make({
      invariant: "each notebook's space and row name one school",
    });
  }

  yield* Effect.logInfo("The schema is at head and the invariants hold");
}).pipe(Effect.provide(runtime));

const encodeReadiness = Schema.encodeEffect(
  Schema.fromJsonString(Schema.toCodecJson(Health.Readiness), { space: 2 }),
);

const status = Effect.gen(function* () {
  const report = yield* Health.readiness;
  const json = yield* encodeReadiness(report);

  yield* Console.log(json);
}).pipe(Effect.provide(runtime));

const cli = Command.make("studienbuch-server", {}, () => serve(Option.none())).pipe(
  Command.withDescription("Serves Studienbuch. Without a command, it runs `serve`."),
  Command.withSubcommands([
    Command.make(
      "serve",
      {
        updates: Flag.Directory("updates", { mustExist: true }).pipe(
          Flag.withDescription("The release's signed over-the-air updates (ADR 0041), beta's only"),
          Flag.optional,
        ),
      },
      ({ updates }) => serve(updates),
    ).pipe(Command.withDescription("HTTP, RPC, the web builds and the jobs role")),
    Command.make("prepare", {}, () => prepare).pipe(
      Command.withDescription(
        "Applies pending migrations; the host runs it before switching traffic",
      ),
    ),
    Command.make("console").pipe(
      Command.withDescription("Operator commands"),
      Command.withSubcommands([
        Command.make("status", {}, () => status).pipe(
          Command.withDescription("Prints what /api/health/ready reports"),
        ),
        AccessCommand.command.pipe(Command.provide(runtime)),
        AccountsCommand.command.pipe(Command.provide(runtime)),
        ImportCommand.command.pipe(Command.provide(runtime)),
        KeysCommand.command.pipe(Command.provide(runtime)),
        RestoreCommand.command.pipe(Command.provide(runtime)),
        SchoolCommand.command.pipe(Command.provide(runtime)),
        SessionsCommand.command.pipe(Command.provide(runtime)),
        UpdatesCommand.command.pipe(Command.provide(runtime)),
        Seed.command.pipe(Command.provide(Layer.merge(runtime, DemoAccounts.seeding))),
      ]),
    ),
    Command.make("verify", {}, () => verify).pipe(
      Command.withDescription("Fails unless the schema is at head and the invariants hold"),
    ),
  ]),
);

// The host stops `serve` with SIGTERM, so an interruption alone is a clean exit.
const teardown: Runtime.Teardown = (exit, onExit) =>
  Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)
    ? onExit(0)
    : Runtime.defaultTeardown(exit, onExit);

// `runMain` would log a failure itself, outside every layer and so with its causes' messages.
const reported = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.tapCause(effect, (cause) =>
    Cause.hasInterruptsOnly(cause) || !cause.pipe(Cause.squash, Runtime.getErrorReported)
      ? Effect.void
      : cause.pipe(Textless.withoutText, Effect.logError),
  );

Command.run(cli, { version: packageJson.version }).pipe(
  reported,
  // Standard output is a command's answer, such as the archive `school exit export` writes, so
  // every log line goes to standard error. The journal takes both.
  Effect.provideService(References.LogToStderr, true),
  Effect.provide(SecretFiles.layer.pipe(Layer.provideMerge(BunServices.layer))),
  BunRuntime.runMain({ teardown, disableErrorReporting: true }),
);
