/**
 * Vitest's global setup that starts a throwaway PostgreSQL 18 on a Unix socket for one test run,
 * which tests reach through `Postgres18`. It needs `postgres`, `initdb` and `pg_ctl` 18 on `PATH`,
 * as devenv's shell has them. Without them those tests skip and say so, except in CI, where the
 * run fails.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeEvents from "node:events";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeStreamConsumers from "node:stream/consumers";
import type { TestProject } from "vite-plus/test/node";

// An ICU default collation, as on a cluster created with a system locale, so a query that relies
// on the default collation sorts differently from SQLite and fails here.
const initdb =
  "-U postgres --auth=trust --encoding=UTF8 --locale-provider=icu --icu-locale=en --locale=C.UTF-8";

// Every statement goes to the log with its parameters, so the simulation's leak scan reads what
// the server sent even when it succeeded.
const log = "-c log_statement=all";

// A commit at `synchronous_commit=on` waits for a standby that never comes, as on a disk that
// never answers. Only a session that asks for it does: the default waits for the disk alone.
const commits = "-c synchronous_standby_names=nobody -c synchronous_commit=local";

// Starts the server in the directory `$1`, says so, and waits for the end of its input. The run holds
// the other end, which the system closes however the run dies, so neither server nor directory outlives
// it. What stops the run may reach this shell as well, and it still has to clean up then.
const keeper = `
trap '' HUP INT TERM PIPE
start() {
  initdb -D "$1/data" ${initdb} &&
    pg_ctl -D "$1/data" -w -l "$1/log" -o "-k $1 -c listen_addresses= ${log} ${commits}" start
}
if start "$1" </dev/null >&2; then
  echo started
  exec >&2
  read -r _
  pg_ctl -D "$1/data" -m immediate stop
fi
rm -rf "$1"
`;

export async function setup(project: TestProject) {
  const skip = (why: string) => {
    if (process.env["CI"] !== undefined) {
      const message = `${why}, and CI runs the tests that need a real server.`;
      // Vitest 5 fails printing an error thrown here, so the reason goes out first.
      console.error(message);
      // Vitest fails a run from its global setup only by throwing.
      // oxlint-disable-next-line schnau/no-throwing-errors -- see above
      throw new Error(message);
    }

    console.warn(`${why}, so the tests that need a real server skip.`);
    project.provide("postgres18", null);
  };

  const version = NodeChildProcess.spawnSync("postgres", ["--version"], { encoding: "utf8" });

  if (version.status !== 0 || !/\(PostgreSQL\) 18\./.test(version.stdout)) {
    skip("PostgreSQL 18 is not on PATH");

    return;
  }

  const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "stu-pg18-"));

  // In a session of its own, so that a signal to the run's whole group can't end it first.
  const server = NodeChildProcess.spawn("sh", ["-c", keeper, "sh", directory], { detached: true });
  const ended = NodeEvents.once(server, "exit");
  // Read from the start: a full pipe would stop whoever writes to it.
  const complaints = NodeStreamConsumers.text(server.stderr);

  if ((await NodeStreamConsumers.text(server.stdout)) === "") {
    skip(`PostgreSQL 18 didn't start:\n${await complaints}`);

    return;
  }

  project.provide("postgres18", directory);

  return async () => {
    server.stdin.end();
    await ended;
  };
}
