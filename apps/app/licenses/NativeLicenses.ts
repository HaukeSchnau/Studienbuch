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
