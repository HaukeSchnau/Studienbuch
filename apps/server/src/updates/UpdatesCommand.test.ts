import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, layer } from "@effect/vitest";
import type { System } from "@stu/api/System";
import { Postgres18 } from "@stu/sync/testing";
import * as PgDrizzle from "drizzle-orm/effect-postgres";
import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestConsole from "effect/testing/TestConsole";
import { Deployment } from "../infra/config/Deployment.ts";
import { Database } from "../infra/database/Database.ts";
import { DatabaseTesting } from "../infra/database/DatabaseTesting.ts";
import { UpdatesCommand } from "./UpdatesCommand.ts";

const database = Layer.effect(Database.Drizzle)(PgDrizzle.makeWithDefaults()).pipe(
  Layer.provideMerge(DatabaseTesting.prepared),
  Layer.provideMerge(NodeServices.layer),
);

/** `console updates <args>` on a server of `environment` running `revision`. */
const cli = (environment: System.Environment, revision: string, args: ReadonlyArray<string>) =>
  Command.runWith(Command.make("console").pipe(Command.withSubcommands([UpdatesCommand.command])), {
    version: "test",
  })(["updates", ...args]).pipe(
    Effect.provideService(Deployment.Current, { revision, environment }),
  );

describe.skipIf(Postgres18.socket === null)("UpdatesCommand on PostgreSQL 18", () => {
  layer(database)((it) => {
    it.effect(
      "says beta's phones get the update until it rolls back, and a server without one so",
      () =>
        Effect.gen(function* () {
          yield* cli("beta", "beta-1", ["status"]);
          yield* cli("beta", "beta-1", ["roll-back"]);
          yield* cli("beta", "beta-1", ["resume"]);
          yield* cli("development", "dev-1", ["status"]);
          yield* cli("preview", "pr-1", ["roll-back"]);

          expect(yield* TestConsole.logLines).toEqual([
            "beta-1: phones get this release's update.",
            "beta-1: rolled back. Phones get the rollback directive and run their binary's bundle.",
            "beta-1: phones get this release's update.",
            "dev-1: this server serves no over-the-air update. Phones run their binary's bundle.",
            "pr-1: this server serves no over-the-air update. Phones run their binary's bundle.",
          ]);
        }),
    );
  });
});
