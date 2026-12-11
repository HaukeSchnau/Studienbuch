// Fails when a server migration this tree adds doesn't follow main's newest (MigrationOrder.ts).
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

import { MainMigrations } from "./MainMigrations.ts";

const { folder } = MainMigrations;
const order = await Effect.runPromiseExit(MainMigrations.read);

if (Exit.isFailure(order)) {
  console.error(`check:migrations: couldn't read main's migrations from Gitea`);
  console.error(Cause.pretty(order.cause));
  process.exit(1);
}

const { newest, late, detached } = order.value;

if (late.length === 0 && detached === null) {
  console.log(`${folder}: what this tree adds follows main's newest, ${newest?.name ?? "none"}.`);
} else {
  console.error(
    [
      `${folder}: what this tree adds doesn't follow main's newest, ${newest?.name}:`,
      ...late.map(
        (name) =>
          `  ${name} sorts before it, so beta would apply it out of order and couldn't roll back.`,
      ),
      ...(detached === null
        ? []
        : [
            `  ${detached.name} wasn't generated on top of ${detached.parent}, so drizzle-kit's`,
            "  snapshot chain forks.",
          ]),
      "Renaming the folder fixes only the order. Regenerate this tree's migrations on top of main's:",
      "  jj git fetch && jj rebase -d main@origin   (or merge main@origin)",
      "  vp run migrations:rebase",
      "The script drops this tree's migrations, runs drizzle-kit generate, and checks that the SQL",
      "stayed the same. This pull request's preview then starts over with an empty database.",
    ].join("\n"),
  );
  process.exitCode = 1;
}
