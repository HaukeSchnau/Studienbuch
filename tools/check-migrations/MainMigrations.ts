// The server's and the device's migrations on main and in this tree. Main comes from Gitea, not
// from this branch's base, because a sibling may have merged since. Calder's pull-request jobs reach the public
// repository through the egress allowlist (infra `modules/features/calder/nixos.nix`).
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";
import * as Schema from "effect/Schema";
import server from "../../apps/server/drizzle.config.ts";

import { MigrationOrder } from "./MigrationOrder.ts";

export const root = NodePath.resolve(import.meta.dirname, "../..");
export const serverFolder = NodePath.join("apps/server", server.out ?? "migrations");

// `out` of apps/app/drizzle.config.ts. Node warns when it imports that file: Metro's config makes
// apps/app a CommonJS package.
export const deviceFolder = "apps/app/src/infra/sqlite/migrations";

const repository = "https://git.schnau.dev/api/v1/repos/schnau/Studienbuch";

const SnapshotJson = Schema.Struct({ id: Schema.String, prevIds: Schema.Array(Schema.String) });
const decodeSnapshotFile = Schema.decodeSync(Schema.fromJsonString(SnapshotJson));

const decodeEntries = HttpIncomingMessage.schemaBodyJson(
  Schema.Array(Schema.Struct({ name: Schema.String, type: Schema.String })),
);

const get = (path: string) =>
  HttpClient.get(`${repository}/${path}`).pipe(Effect.flatMap(HttpClientResponse.filterStatusOk));

const PullRequest = Schema.Struct({
  merged: Schema.Boolean,
  base: Schema.Struct({ ref: Schema.String }),
  merge_commit_sha: Schema.NullOr(Schema.String),
});

const Commits = Schema.Array(Schema.Struct({ sha: Schema.String }));
const Status = Schema.Struct({ context: Schema.String, status: Schema.String });
const CombinedStatus = Schema.Struct({ statuses: Schema.Array(Status) });
const Comparison = Schema.Struct({ total_commits: Schema.Finite });

const decoded = <S extends Schema.Top>(path: string, schema: S) =>
  get(path).pipe(Effect.flatMap(HttpIncomingMessage.schemaBodyJson(schema)));

// Calder marks each commit it deployed to beta with this status. Beta itself can't be asked: from
// srv-2's CI workers it resolves to a private address, which their egress refuses.
const deployedToBeta = ({ statuses }: typeof CombinedStatus.Type) =>
  statuses.some(({ context, status }) => context === "calder/deploy-beta" && status === "success");

/** The newest of main's last 50 commits that Calder deployed to beta. */
const betaRevision = Effect.gen(function* () {
  const commits = yield* decoded(`commits?sha=main&limit=50&stat=false&files=false`, Commits);

  for (const { sha } of commits) {
    if (deployedToBeta(yield* decoded(`commits/${sha}/status?limit=100`, CombinedStatus))) {
      return sha;
    }
  }

  return yield* Effect.die(new Error("None of main's last 50 commits is deployed to beta"));
});

/** Whether `commit` merged into `revision`, or is it. */
const contains = (revision: string, commit: string) =>
  decoded(`compare/${revision}...${commit}`, Comparison).pipe(
    Effect.map(({ total_commits }) => total_commits === 0),
  );

/**
 * The pull requests of `numbers` that merged into main in a release beta got. Prod joins here once
 * it exists, since a rollback there lands on its own release before.
 */
export const deployed = Effect.fn("MainMigrations.deployed")(
  function* (numbers: ReadonlyArray<number>) {
    if (numbers.length === 0) return new Set<number>();
    const revision = yield* betaRevision;

    const shipped = yield* Effect.forEach(
      numbers,
      Effect.fnUntraced(function* (number) {
        const response = yield* HttpClient.get(`${repository}/pulls/${number}`);

        if (response.status === 404) return [];

        const pull = yield* HttpClientResponse.filterStatusOk(response).pipe(
          Effect.flatMap(HttpIncomingMessage.schemaBodyJson(PullRequest)),
        );

        const commit = pull.merge_commit_sha;

        if (!pull.merged || pull.base.ref !== "main" || commit === null) return [];

        return (yield* contains(revision, commit)) ? [number] : [];
      }),
      { concurrency: "unbounded" },
    );

    return new Set(shipped.flat());
  },
  Effect.timeout("60 seconds"),
  Effect.provide(FetchHttpClient.layer),
);

/**
 * Of `names`, main's migrations in `folder` this tree lacks, those `head` never had: they merged
 * after this branch left main. Gitea doesn't know a local revision; then the answer is `null`.
 */
export const landedSince = Effect.fn("MainMigrations.landedSince")(
  function* (folder: string, head: string, names: ReadonlyArray<string>) {
    if (names.length === 0) return new Set<string>();
    const known = yield* HttpClient.get(`${repository}/git/commits/${head}`);

    if (known.status === 404) return null;
    yield* HttpClientResponse.filterStatusOk(known);

    const since = yield* Effect.forEach(
      names,
      Effect.fnUntraced(function* (name) {
        const [added] = yield* decoded(
          `commits?sha=main&path=${folder}/${name}/migration.sql&limit=1&stat=false&files=false`,
          Commits,
        );

        return added === undefined || (yield* contains(head, added.sha)) ? [] : [name];
      }),
      { concurrency: 4 },
    );

    return new Set(since.flat());
  },
  Effect.timeout("60 seconds"),
  Effect.provide(FetchHttpClient.layer),
);

/** The migration folders on main. */
const mainNames = (folder: string) =>
  get(`contents/${folder}?ref=main`).pipe(
    Effect.flatMap(decodeEntries),
    Effect.map((entries) => entries.flatMap(({ name, type }) => (type === "dir" ? [name] : []))),
  );

/** The migration folders on main, and the name and snapshot id of the newest. */
const readMain = Effect.fn("MainMigrations.readMain")(
  function* (folder: string) {
    const names = yield* mainNames(folder);
    const name = names.toSorted().at(-1);

    if (name === undefined) return { names, newest: null };

    const { id } = yield* get(`raw/${folder}/${name}/snapshot.json?ref=main`).pipe(
      Effect.flatMap(HttpIncomingMessage.schemaBodyJson(SnapshotJson)),
    );

    return { names, newest: { name, id } };
  },
  Effect.timeout("30 seconds"),
  Effect.provide(FetchHttpClient.layer),
);

/** Each migration on main by name, with its SQL. */
export const mainSql = (folder: string) =>
  mainNames(folder).pipe(
    Effect.flatMap((names) =>
      Effect.forEach(
        names,
        (name) =>
          get(`raw/${folder}/${name}/migration.sql?ref=main`).pipe(
            Effect.flatMap((response) => response.text),
            Effect.map((sql) => [name, sql] as const),
          ),
        { concurrency: 8 },
      ),
    ),
    Effect.map((entries) => new Map(entries)),
    Effect.timeout("60 seconds"),
    Effect.provide(FetchHttpClient.layer),
  );

const path = (folder: string, name: string, file: string) =>
  NodePath.join(root, folder, name, file);

/** This tree's migration folders. */
export const readLocal = (folder: string) =>
  NodeFS.readdirSync(NodePath.join(root, folder)).filter((name) =>
    NodeFS.existsSync(path(folder, name, "migration.sql")),
  );

export const readSql = (folder: string, name: string) =>
  NodeFS.readFileSync(path(folder, name, "migration.sql"), "utf8");

const readSnapshot = (folder: string, name: string): MigrationOrder.Snapshot => ({
  name,
  ...decodeSnapshotFile(NodeFS.readFileSync(path(folder, name, "snapshot.json"), "utf8")),
});

/** Main's newest, this tree's migrations, those it adds to main's, and whether they follow it. */
export const read = (folder: string) =>
  Effect.map(readMain(folder), ({ names, newest }) => {
    const onMain = new Set(names);
    const local = readLocal(folder);
    const added = local.filter((name) => !onMain.has(name)).toSorted();

    return {
      newest,
      local,
      added,
      ...MigrationOrder.follow(
        added.map((name) => readSnapshot(folder, name)),
        newest,
      ),
    };
  });

export * as MainMigrations from "./MainMigrations.ts";
