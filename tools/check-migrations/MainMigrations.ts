// The server's migrations on main and in this tree. Main comes from Gitea, not from this branch's
// base, because a sibling may have merged since. Calder's pull-request jobs reach the public
// repository through the egress allowlist (infra `modules/features/calder/nixos.nix`).
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";
import * as Schema from "effect/Schema";
import drizzle from "../../apps/server/drizzle.config.ts";

import { MigrationOrder } from "./MigrationOrder.ts";

export const root = NodePath.resolve(import.meta.dirname, "../..");
export const folder = NodePath.join("apps/server", drizzle.out ?? "migrations");

const repository = "https://git.schnau.dev/api/v1/repos/schnau/Studienbuch";

const SnapshotJson = Schema.Struct({ id: Schema.String, prevIds: Schema.Array(Schema.String) });
const decodeSnapshotFile = Schema.decodeSync(Schema.fromJsonString(SnapshotJson));

const decodeEntries = HttpIncomingMessage.schemaBodyJson(
  Schema.Array(Schema.Struct({ name: Schema.String, type: Schema.String })),
);

const get = (path: string) =>
  HttpClient.get(`${repository}/${path}`).pipe(Effect.flatMap(HttpClientResponse.filterStatusOk));

/** The migration folders on main, and the name and snapshot id of the newest. */
const readMain = Effect.gen(function* () {
  const entries = yield* get(`contents/${folder}?ref=main`).pipe(Effect.flatMap(decodeEntries));
  const names = entries.flatMap(({ name, type }) => (type === "dir" ? [name] : []));
  const name = names.toSorted().at(-1);

  if (name === undefined) return { names, newest: null };

  const { id } = yield* get(`raw/${folder}/${name}/snapshot.json?ref=main`).pipe(
    Effect.flatMap(HttpIncomingMessage.schemaBodyJson(SnapshotJson)),
  );

  return { names, newest: { name, id } };
}).pipe(Effect.timeout("30 seconds"), Effect.provide(FetchHttpClient.layer));

const path = (name: string, file: string) => NodePath.join(root, folder, name, file);

/** This tree's migration folders. */
export const readLocal = () =>
  NodeFS.readdirSync(NodePath.join(root, folder)).filter((name) =>
    NodeFS.existsSync(path(name, "migration.sql")),
  );

export const readSql = (name: string) => NodeFS.readFileSync(path(name, "migration.sql"), "utf8");

const readSnapshot = (name: string): MigrationOrder.Snapshot => ({
  name,
  ...decodeSnapshotFile(NodeFS.readFileSync(path(name, "snapshot.json"), "utf8")),
});

/** Main's newest, this tree's migrations, those it adds to main's, and whether they follow it. */
export const read = Effect.map(readMain, ({ names, newest }) => {
  const onMain = new Set(names);
  const local = readLocal();
  const added = local.filter((name) => !onMain.has(name)).toSorted();

  return { newest, local, added, ...MigrationOrder.follow(added.map(readSnapshot), newest) };
});

export * as MainMigrations from "./MainMigrations.ts";
