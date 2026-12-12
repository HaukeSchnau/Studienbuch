/**
 * `console updates`: an operator rolls the running release's over-the-air update back, so phones
 * run their binary's own bundle again, and resumes it. The runbook is
 * docs/operations/over-the-air-updates.md.
 */
import * as Command from "effect/cli/Command";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import { Deployment } from "../infra/config/Deployment.ts";
import { Updates } from "./Updates.ts";

export * as UpdatesCommand from "./UpdatesCommand.ts";

const status = Effect.gen(function* () {
  const { revision, environment } = yield* Deployment.Current;

  // The console never sees `serve --updates`. Only beta's deploy gets the signed updates
  // (.calder/ci.ts), so every other server answers phones "no update".
  if (environment !== "beta") {
    return yield* Console.log(
      `${revision}: this server serves no over-the-air update. Phones run their binary's bundle.`,
    );
  }

  yield* Console.log(
    (yield* Updates.isRolledBack(revision))
      ? `${revision}: rolled back. Phones get the rollback directive and run their binary's bundle.`
      : `${revision}: phones get this release's update.`,
  );
});

const rollBack = Effect.gen(function* () {
  yield* Updates.rollBack((yield* Deployment.Current).revision);
  yield* status;
});

const resume = Effect.gen(function* () {
  yield* Updates.resume((yield* Deployment.Current).revision);
  yield* status;
});

export const command = Command.make("updates").pipe(
  Command.withDescription("The running release's over-the-air update"),
  Command.withSubcommands([
    Command.make("status", {}, () => status).pipe(
      Command.withDescription("Says whether phones get this release's update or the rollback"),
    ),
    Command.make("roll-back", {}, () => rollBack).pipe(
      Command.withDescription(
        "Tells phones to drop this release's update at their next check and run their binary's bundle again. The next release ends it",
      ),
    ),
    Command.make("resume", {}, () => resume).pipe(
      Command.withDescription(
        "Serves this release's update again. Phones that already rolled back wait for the next release",
      ),
    ),
  ]),
);
