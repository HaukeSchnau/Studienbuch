// The server's and the device's migrations on main and in this tree. Main comes from the public
// repository, not from this branch's base, because a sibling may have merged since. Calder's
// pull-request jobs reach any public host.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";
import * as Schema from "effect/Schema";
import server from "../../apps/server/drizzle.config.ts";

import { MigrationOrder } from "./MigrationOrder.ts";

export const root = NodePath.resolve(import.meta.dirname, "../..");
export const serverFolder = NodePath.join("apps/server", server.out ?? "migrations");

// `out` of apps/app/drizzle.config.ts. Node warns when it imports that file: Metro's config makes
// apps/app a CommonJS package.
export const deviceFolder = "apps/app/src/infra/sqlite/migrations";

const repository = "https://knot.schnau.dev/schnau.dev/studienbuch";
const repositoryDid = "did:plc:657465f6mbsntwsspjfbazwy";

const SnapshotJson = Schema.Struct({ id: Schema.String, prevIds: Schema.Array(Schema.String) });
const decodeSnapshotFile = Schema.decodeSync(Schema.fromJsonString(SnapshotJson));

const execFile = NodeUtil.promisify(NodeChildProcess.execFile);

const git = (...args: ReadonlyArray<string>) =>
  Effect.tryPromise((signal) => execFile("git", args, { signal })).pipe(
    Effect.map(({ stdout }) => stdout.trim()),
  );

/** A clone of main with its migration folders checked out. It goes with the process. */
const main = Effect.runSync(
  Effect.cached(
    Effect.gen(function* () {
      const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "main-migrations-"));
      process.once("exit", () => NodeFS.rmSync(dir, { recursive: true, force: true }));

      const branch = ["--no-tags", "--single-branch", "--branch", "main"];
      yield* git("clone", "--quiet", "--no-checkout", ...branch, repository, dir);

      yield* git("-C", dir, "checkout", "--quiet", "main", "--", serverFolder, deviceFolder);

      return dir;
    }).pipe(Effect.timeout("60 seconds")),
  ),
);

/** The highest number from before the move to Tangled, which holds a record without commits for each. */
const lastOnGitea = 513;

const Ticket = Schema.Union([
  Schema.Struct({
    value: Schema.Struct({ state: Schema.String, targetBranch: Schema.optionalKey(Schema.String) }),
  }),
  Schema.Struct({ error: Schema.Literal("RecordNotFound") }),
]);

const Commits = Schema.Union([
  Schema.Struct({ commits: Schema.Array(Schema.Unknown) }),
  Schema.Struct({ error: Schema.Literal("RefNotFound") }),
]);

const Rounds = Schema.Struct({
  items: Schema.Array(
    Schema.Struct({ value: Schema.Struct({ head: Schema.Struct({ oid: Schema.String }) }) }),
  ),
});

const Pipelines = Schema.Struct({
  pipelines: Schema.Array(
    Schema.Struct({
      commit: Schema.String,
      workflows: Schema.Array(Schema.Struct({ id: Schema.String, status: Schema.String })),
    }),
  ),
});

const query = <S extends Schema.Top>(
  host: string,
  method: string,
  urlParams: Record<string, string | ReadonlyArray<string>>,
  schema: S,
) =>
  HttpClient.get(`https://${host}/xrpc/${method}`, { urlParams }).pipe(
    Effect.flatMap(HttpIncomingMessage.schemaBodyJson(schema)),
  );

/**
 * The newest of main's last 50 commits that Calder deployed to beta. Beta itself can't be asked: from
 * srv-2's CI workers it resolves to a private address, which their egress refuses.
 */
const betaRevision = Effect.fn("MainMigrations.betaRevision")(function* (dir: string) {
  const log = yield* git("-C", dir, "log", "--first-parent", "-50", "--format=%H", "main");
  const commits = log.split("\n");

  const { pipelines } = yield* query(
    "calder.schnau.dev",
    "org.tangled.ci.queryPipelines",
    { repo: repositoryDid, triggers: "org.tangled.event.push", commits },
    Pipelines,
  );

  const beta = new Set(
    pipelines.flatMap(({ commit, workflows }) =>
      workflows.some(({ id, status }) => id === "deploy-beta" && status === "success")
        ? [commit]
        : [],
    ),
  );

  const newest = commits.find((commit) => beta.has(commit));

  if (newest !== undefined) return newest;

  return yield* Effect.die(new Error("None of main's last 50 commits is deployed to beta"));
});

/** Whether `commit` merged into `revision`, or is it. */
const contains = (dir: string, revision: string, commit: string) =>
  Effect.map(git("-C", dir, "rev-list", "-1", commit, `^${revision}`), (left) => left === "");

/**
 * The pull requests of `numbers` that merged into main in a release beta got. Prod joins here once
 * it exists, since a rollback there lands on its own release before.
 */
export const deployed = Effect.fn("MainMigrations.deployed")(
  function* (numbers: ReadonlyArray<number>) {
    const shipped = yield* Effect.forEach(
      numbers,
      Effect.fnUntraced(function* (number) {
        const ticket = yield* query(
          "knot.schnau.dev",
          "com.atproto.repo.getRecord",
          { repo: repositoryDid, collection: "org.tangled.track.ticket", rkey: String(number) },
          Ticket,
        );

        if ("error" in ticket || ticket.value.state !== "completed") return [];

        // Beta got everything that merged before the move.
        if (number <= lastOnGitea) return [number];

        if (ticket.value.targetBranch !== "main") return [];

        const { items } = yield* query(
          "bobbin.schnau.dev",
          "org.tangled.temp.review.listPatches",
          { ticket: `at://${repositoryDid}/org.tangled.track.ticket/${number}`, limit: "1" },
          Rounds,
        );

        const [round] = items;

        if (round === undefined) return yield* Effect.die(new Error(`#${number} has no commits`));

        const dir = yield* main;
        const revision = yield* betaRevision(dir);

        // Not the merge: Calder also merges in trains and by fast-forward, which name no number.
        return (yield* contains(dir, revision, round.value.head.oid)) ? [number] : [];
      }),
      { concurrency: 4 },
    );

    return new Set(shipped.flat());
  },
  Effect.timeout("90 seconds"),
  Effect.provide(FetchHttpClient.layer),
);

/**
 * Of `names`, main's migrations in `folder` this tree lacks, those `head` never had: they merged
 * after this branch left main. The knot doesn't know a local revision; then the answer is `null`.
 */
export const landedSince = Effect.fn("MainMigrations.landedSince")(
  function* (folder: string, head: string, names: ReadonlyArray<string>) {
    if (names.length === 0) return new Set<string>();
    const dir = yield* main;

    const known = yield* query(
      "knot.schnau.dev",
      "org.tangled.git.listCommits",
      { repo: repositoryDid, ref: head, limit: "1" },
      Commits,
    );

    if ("error" in known) return null;
    yield* git("-C", dir, "fetch", "--quiet", "--no-tags", "origin", head);

    const since = yield* Effect.forEach(
      names,
      Effect.fnUntraced(function* (name) {
        const file = `${folder}/${name}/migration.sql`;
        const added = yield* git("-C", dir, "log", "-1", "--format=%H", "main", "--", file);

        return added === "" || (yield* contains(dir, head, added)) ? [] : [name];
      }),
      { concurrency: 4 },
    );

    return new Set(since.flat());
  },
  Effect.timeout("90 seconds"),
  Effect.provide(FetchHttpClient.layer),
);

const readFolder = (tree: string, folder: string) =>
  NodeFS.readdirSync(NodePath.join(tree, folder)).filter((name) =>
    NodeFS.existsSync(NodePath.join(tree, folder, name, "migration.sql")),
  );

/** Each migration on main by name, with its SQL. */
export const mainSql = (folder: string) =>
  Effect.map(
    main,
    (dir) =>
      new Map(
        readFolder(dir, folder).map((name) => [
          name,
          NodeFS.readFileSync(NodePath.join(dir, folder, name, "migration.sql"), "utf8"),
        ]),
      ),
  );

/** This tree's migration folders. */
export const readLocal = (folder: string) => readFolder(root, folder);

export const readSql = (folder: string, name: string) =>
  NodeFS.readFileSync(NodePath.join(root, folder, name, "migration.sql"), "utf8");

const readSnapshot = (tree: string, folder: string, name: string): MigrationOrder.Snapshot => ({
  name,
  ...decodeSnapshotFile(
    NodeFS.readFileSync(NodePath.join(tree, folder, name, "snapshot.json"), "utf8"),
  ),
});

/** Main's newest, this tree's migrations, those it adds to main's, and whether they follow it. */
export const read = (folder: string) =>
  Effect.map(main, (dir) => {
    const names = readFolder(dir, folder);
    const last = names.toSorted().at(-1);
    const newest = last === undefined ? null : readSnapshot(dir, folder, last);
    const onMain = new Set(names);
    const local = readLocal(folder);
    const added = local.filter((name) => !onMain.has(name)).toSorted();

    return {
      newest,
      local,
      added,
      ...MigrationOrder.follow(
        added.map((name) => readSnapshot(root, folder, name)),
        newest,
      ),
    };
  });

export * as MainMigrations from "./MainMigrations.ts";
