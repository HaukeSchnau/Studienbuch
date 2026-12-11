/// <reference types="node" />
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import * as Schema from "effect/Schema";

// The libraries compiled into the builds beside the npm packages, such as SQLCipher and OpenSSL,
// from native.json. docs/internals/licenses.md says how each was found and when to look again.

export * as NativeLicenses from "./NativeLicenses.ts";

const app = NodePath.resolve(import.meta.dirname, "..");
const root = NodePath.resolve(app, "../..");

export const Platform = Schema.Literals(["ios", "android", "web"]);

export type Platform = typeof Platform.Type;

const Library = Schema.Struct({
  name: Schema.String,
  version: Schema.NullOr(Schema.String),
  license: Schema.String,
  author: Schema.NullOr(Schema.String),
  platforms: Schema.NonEmptyArray(Platform),
  /** How the library was found, so the next look finds it the same way. */
  from: Schema.String,
  /** Each text's source: an https URL pinned to the release, or a path from apps/app. */
  texts: Schema.NonEmptyArray(Schema.String),
});

const List = Schema.Struct({
  /** The packages with native code or wasm whose compiled-in libraries `libraries` lists. */
  reviewed: Schema.Array(Schema.String),
  libraries: Schema.Array(Library),
});

export const list = Schema.decodeUnknownSync(Schema.fromJsonString(List))(
  NodeFS.readFileSync(NodePath.join(app, "licenses/native.json"), "utf8"),
);

/** The packages among `names` that bring native code or wasm nobody has looked into yet. */
export const unreviewed = (names: Iterable<string>) =>
  [...new Set(names)].filter((name) => !list.reviewed.includes(name)).sort();

/** What to do about the packages `unreviewed` found. */
export const unreviewedMessage = (names: ReadonlyArray<string>) =>
  `Not in licenses/native.json's "reviewed": ${names.join(", ")}. Add what each compiles in, as docs/internals/licenses.md describes.`;

// "…/node_modules/.pnpm/x@1/node_modules/@scope/name/lib/a.js" is in "…/node_modules/@scope/name".
export const packageDir = (path: string) => {
  const at = path.lastIndexOf("node_modules/");

  if (at === -1) return undefined;

  const parts = path.slice(at + "node_modules/".length).split("/");
  const length = parts[0]?.startsWith("@") ? 2 : 1;

  return NodePath.join(path.slice(0, at), "node_modules", ...parts.slice(0, length));
};

// "…/packages/sqlite-wasm/a.wasm" is in the workspace package "…/packages/sqlite-wasm".
const workspaceDir = (path: string) => {
  const [parent, name] = NodePath.relative(root, path).split(NodePath.sep);

  return parent === "packages" && name !== undefined
    ? NodePath.join(root, parent, name)
    : undefined;
};

const Named = Schema.fromJsonString(Schema.Struct({ name: Schema.String }));

/**
 * Who brings each wasm file of a web export: its package, which Metro names in the asset's path
 * ("assets/__node_modules/.pnpm/…/node_modules/@journeyapps/wa-sqlite/dist/…", or
 * "assets/__packages/sqlite-wasm/…" for a workspace package), or for a file of the app's own, such
 * as one in public/, its path in the export.
 */
export const wasmOwners = (exported: string) =>
  NodeFS.readdirSync(exported, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".wasm"))
    .map((entry) => {
      const asset = NodePath.relative(exported, NodePath.join(entry.parentPath, entry.name));

      const source = asset.startsWith("assets/__")
        ? NodePath.join(root, asset.slice("assets/__".length))
        : undefined;

      const dir = source === undefined ? undefined : (packageDir(source) ?? workspaceDir(source));

      return dir === undefined
        ? asset
        : Schema.decodeUnknownSync(Named)(
            NodeFS.readFileSync(NodePath.join(dir, "package.json"), "utf8"),
          ).name;
    });

const ExpoModules = Schema.fromJsonString(
  Schema.Record(Schema.String, Schema.Struct({ path: Schema.String })),
);

const ReactNativeModules = Schema.fromJsonString(
  Schema.Struct({
    dependencies: Schema.Record(Schema.String, Schema.Struct({ root: Schema.String })),
  }),
);

const execFile = NodeUtil.promisify(NodeChildProcess.execFile);

const autolinking = async (args: ReadonlyArray<string>) =>
  (
    await execFile(NodePath.join(app, "node_modules/.bin/expo-modules-autolinking"), args, {
      cwd: app,
      maxBuffer: 64 * 1024 * 1024,
    })
  ).stdout;

/** The packages each native build links, Expo's modules and React Native's, with their folders. */
export const nativeModules = async () =>
  (
    await Promise.all(
      (["ios", "android"] as const).flatMap((platform) => [
        autolinking([
          "search",
          "--platform",
          platform === "ios" ? "apple" : platform,
          "--json",
        ]).then((json) =>
          Object.entries(Schema.decodeUnknownSync(ExpoModules)(json)).map(([name, each]) => ({
            name,
            path: each.path,
            platform,
          })),
        ),
        autolinking(["react-native-config", "--platform", platform, "--json"]).then((json) =>
          Object.entries(Schema.decodeUnknownSync(ReactNativeModules)(json).dependencies).map(
            ([name, each]) => ({ name, path: each.root, platform }),
          ),
        ),
      ]),
    )
  ).flat();
