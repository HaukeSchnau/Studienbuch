// Fails when a server migration this tree adds doesn't follow main's newest (MigrationOrder.ts), or
// removes or tightens what the release before may still use without a contract marker (Contract.ts).
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

import { Contract } from "./Contract.ts";
import { MainMigrations } from "./MainMigrations.ts";

const { folder } = MainMigrations;
const order = await Effect.runPromiseExit(MainMigrations.read);

if (Exit.isFailure(order)) {
  console.error(`check:migrations: couldn't read main's migrations from Gitea`);
  console.error(Cause.pretty(order.cause));
  process.exit(1);
}

const { newest, added, late, detached } = order.value;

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

const findings = Contract.findings(
  added.map((name) => ({ name, sql: MainMigrations.readSql(name) })),
);

const named = [
  ...new Set(findings.flatMap(({ contract }) => (contract === null ? [] : [contract]))),
];

const deployed = await Effect.runPromiseExit(MainMigrations.deployed(named));

if (Exit.isFailure(deployed)) {
  console.error(`check:migrations: couldn't read from Gitea which pull requests beta runs`);
  console.error(Cause.pretty(deployed.cause));
  process.exit(1);
}

const unsafe = Contract.unsafe(findings, deployed.value);

if (unsafe.length === 0) {
  console.log(
    `${folder}: what this tree adds keeps what the release before uses` +
      (findings.length === 0
        ? "."
        : `, or contracts after ${named.map((it) => `#${it}`).join(", ")}, which beta got.`),
  );
} else {
  console.error(
    [
      `${folder}: these statements remove or tighten what the release before may still use, and a`,
      "rollback deploys that release on this schema:",
      ...unsafe.flatMap(({ migration, statement, change, contract }) => [
        `  ${migration}: ${statement}`,
        `    It ${change}.`,
        ...(contract === null
          ? []
          : [`    Its marker names #${contract}, which beta hasn't deployed yet.`]),
      ]),
      "Expand now, contract a release later:",
      "  1. This pull request adds the new shape beside the old one, writes both and keeps reading",
      "     the old one. It drops and tightens nothing that already exists.",
      "  2. Later pull requests move reads to the new shape, then stop using the old one.",
      "  3. Once beta got the one that stopped, a pull request drops or tightens the old shape,",
      "     with a comment above the statement:",
      "       -- contract: #<the pull request that stopped> stopped using <what>",
      `See https://git.schnau.dev/schnau/Studienbuch/src/branch/main/${Contract.doc}.`,
    ].join("\n"),
  );
  process.exitCode = 1;
}
