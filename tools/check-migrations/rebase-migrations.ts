// Regenerates the server migrations this tree adds on top of main's newest, and checks that the SQL
// stayed the same. Run it after bringing main in, when check:migrations fails. drizzle-kit writes no
// comments, so the old migration.sql, comments and contract markers included, replaces its output.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

import { MainMigrations } from "./MainMigrations.ts";
import { MigrationSql } from "./MigrationSql.ts";

const { serverFolder: folder, root } = MainMigrations;

const statements = (name: string) =>
  MigrationSql.chunks(MainMigrations.readSql(folder, name)).flatMap(({ code }) =>
    code === "" ? [] : [code],
  );

const order = await Effect.runPromiseExit(MainMigrations.read(folder));

if (Exit.isFailure(order)) {
  console.error(`migrations:rebase: couldn't read main's migrations from Gitea`);
  console.error(Cause.pretty(order.cause));
  process.exit(1);
}

const { newest, local, added, late, detached } = order.value;

if (newest !== null && !local.includes(newest.name)) {
  console.error(`This tree lacks main's newest migration, ${newest.name}. Bring main in first:`);
  console.error("  jj git fetch && jj rebase -d main@origin   (or merge main@origin)");
  process.exit(1);
}

// A rename would reset this pull request's preview for nothing.
if (late.length === 0 && detached === null) {
  console.log(`${folder}: what this tree adds already follows main's newest.`);
  process.exit(0);
}

const before = added.flatMap(statements);

// drizzle-kit ends some files with a newline, and joins statements with a breakpoint.
const sql = added
  .map((it) => MainMigrations.readSql(folder, it).trimEnd())
  .join("--> statement-breakpoint\n");

const name = added.map((it) => it.replace(/^\d{14}_/u, "")).join("_");
const at = (dir: string, it: string) => NodePath.join(dir, it);
const migrations = NodePath.join(root, folder);

// Beside the tree, on its file system, and ignored by version control.
const backup = NodePath.join(root, "node_modules/.cache/migrations-rebase");

NodeFS.rmSync(backup, { recursive: true, force: true });

NodeFS.mkdirSync(backup, { recursive: true });

for (const it of added) NodeFS.renameSync(at(migrations, it), at(backup, it));

const server = NodePath.join(root, "apps/server");

const generate = NodeChildProcess.spawnSync(
  NodePath.join(server, "node_modules/.bin/drizzle-kit"),
  ["generate", "--name", name],
  { cwd: server, stdio: "inherit" },
);

const created = MainMigrations.readLocal(folder).filter((it) => !local.includes(it));
const [after] = created;

/** Puts this tree's migrations back as they were, and fails with the lines given. */
function restore(lines: ReadonlyArray<string>): never {
  for (const it of created) NodeFS.rmSync(at(migrations, it), { recursive: true });

  for (const it of added) NodeFS.renameSync(at(backup, it), at(migrations, it));
  console.error([...lines, `${folder}: put ${added.join(", ")} back unchanged.`].join("\n"));
  process.exit(1);
}

if (generate.status !== 0 || after === undefined || created.length > 1) {
  restore([
    generate.status === 0
      ? `drizzle-kit generate made ${created.length} migrations instead of one.`
      : "drizzle-kit generate failed.",
  ]);
}

const now = statements(after);

if (now.join("\n") !== before.join("\n")) {
  const [old, current] = [new Set(before), new Set(now)];

  restore([
    `Regenerated, the SQL differs. Either main's newer migrations change the same tables, or the`,
    "schema changed since the old migration was generated:",
    ...old
      .difference(current)
      .values()
      .map((it) => `- ${it}`),
    ...current
      .difference(old)
      .values()
      .map((it) => `+ ${it}`),
    "If the new SQL is right, delete the old folders and run this in apps/server:",
    `  vp run db:generate --name ${name}`,
  ]);
}

NodeFS.writeFileSync(NodePath.join(migrations, after, "migration.sql"), sql);

// drizzle-kit's snapshot.json fails the format check as written.
const format = NodeChildProcess.spawnSync(
  NodePath.join(root, "node_modules/.bin/vp"),
  ["fmt", NodePath.join(migrations, after)],
  { cwd: root, stdio: "inherit" },
);

if (format.status !== 0) restore(["vp fmt failed on the regenerated migration."]);

NodeFS.rmSync(backup, { recursive: true });

console.log(`${folder}: ${added.join(", ")} became ${after}, with the same SQL.`);
