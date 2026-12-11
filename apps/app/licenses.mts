/// <reference types="node" />
// `vp run licenses` writes Licenses.json for "Open-Source-Lizenzen" after a dependency changes. It
// takes the packages the builds ship: the bundles' source maps, the natively linked modules and the
// files app.config.ts embeds, because the dependency tree also holds build tools that never ship.

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

const app = import.meta.dirname;
const root = NodePath.resolve(app, "../..");
const target = NodePath.join(app, "src/features/profile/Licenses.json");

/** Runs a command of the app's toolchain and returns its output. */
const run = (command: string, args: ReadonlyArray<string>) => {
  const result = NodeChildProcess.spawnSync(command, args, {
    cwd: app,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["ignore", "pipe", "inherit"],
  });

  if (result.status !== 0) {
    console.error(
      `${command} ${args.join(" ")} failed with ${String(result.status ?? result.signal)}`,
    );
    process.exit(1);
  }

  return result.stdout;
};

// "…/node_modules/.pnpm/x@1/node_modules/@scope/name/lib/a.js" is in "…/node_modules/@scope/name".
const packageDir = (path: string) => {
  const at = path.lastIndexOf("node_modules/");

  if (at === -1) return undefined;

  const parts = path.slice(at + "node_modules/".length).split("/");
  const length = parts[0]?.startsWith("@") ? 2 : 1;

  return NodePath.join(path.slice(0, at), "node_modules", ...parts.slice(0, length));
};

const paths: Array<string> = [];

// The JavaScript of all three platforms. Expo names sources from the repository's root.
const out = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "studienbuch-licenses-"));

run("expo", ["export", "--platform", "all", "--source-maps", "--output-dir", out]);

interface SourceMap {
  readonly sources?: ReadonlyArray<string>;
  readonly sections?: ReadonlyArray<{ readonly map: SourceMap }>;
}

const sourcesOf = (map: SourceMap): ReadonlyArray<string> => [
  ...(map.sources ?? []),
  ...(map.sections ?? []).flatMap((section) => sourcesOf(section.map)),
];

for (const entry of NodeFS.readdirSync(out, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || !entry.name.endsWith(".map")) continue;

  const map = JSON.parse(NodeFS.readFileSync(NodePath.join(entry.parentPath, entry.name), "utf8"));

  paths.push(...sourcesOf(map).map((source) => NodePath.join(root, source)));
}

NodeFS.rmSync(out, { recursive: true, force: true });

// Native code without JavaScript in the bundle, such as expo-system-ui: Expo's modules and React
// Native's, as each platform links them.
const ExpoModules = Schema.fromJsonString(
  Schema.Record(Schema.String, Schema.Struct({ path: Schema.String })),
);

const NativeModules = Schema.fromJsonString(
  Schema.Struct({
    dependencies: Schema.Record(Schema.String, Schema.Struct({ root: Schema.String })),
  }),
);

for (const platform of ["apple", "android"]) {
  const modules = Schema.decodeUnknownSync(ExpoModules)(
    run("expo-modules-autolinking", ["search", "--platform", platform, "--json"]),
  );

  paths.push(...Object.values(modules).map((each) => each.path));
}

for (const platform of ["ios", "android"]) {
  const native = Schema.decodeUnknownSync(NativeModules)(
    run("expo-modules-autolinking", ["react-native-config", "--platform", platform, "--json"]),
  );

  paths.push(...Object.values(native.dependencies).map((each) => each.root));
}

// Files the config plugins copy into the builds, such as the Nunito fonts.
const config = run("expo", ["config", "--json"]);

for (const [, path] of config.matchAll(/"([^"]*node_modules\/[^"]*)"/gu)) {
  if (path !== undefined) paths.push(NodePath.resolve(app, path));
}

// LICENSE, LICENSE_FONT, NOTICE: a package can name several, and Apache's NOTICE ships too.
const licenseFile = /^(licen[sc]e|copying|notice)([._-][\w.-]*)?$/iu;

const textsOf = (dir: string) =>
  NodeFS.readdirSync(dir)
    .filter((name) => licenseFile.test(name))
    .sort()
    .map((name) => NodeFS.readFileSync(NodePath.join(dir, name), "utf8").trim());

const Manifest = Schema.Struct({
  name: Schema.String,
  version: Schema.String,
  license: Schema.optional(Schema.String),
  author: Schema.optional(Schema.Union([Schema.String, Schema.Struct({ name: Schema.String })])),
  repository: Schema.optional(Schema.Union([Schema.String, Schema.Struct({ url: Schema.String })])),
});

const readManifest = Schema.decodeUnknownSync(Schema.fromJsonString(Manifest));

interface Entry {
  readonly name: string;
  readonly version: string;
  readonly license: string | null;
  readonly author: string | null;
  readonly texts: ReadonlyArray<string>;
  readonly source: string | null;
}

const nameOf = (field: string | { readonly name: string }) =>
  Predicate.isString(field) ? field : field.name;

// Where a package without its own licence file keeps it, such as a monorepo's root.
const sourceOf = (repository: string | { readonly url: string }) =>
  (Predicate.isString(repository) ? repository : repository.url)
    .replace(/^git\+/u, "")
    .replace(/^ssh:\/\/git@/u, "https://")
    .replace(/\.git$/u, "");

// pnpm installs a version once for each set of peer dependencies, so it can ship twice.
const byKey = new Map<string, Entry>();

for (const dir of new Set(paths.flatMap((path) => packageDir(path) ?? []))) {
  const manifest = readManifest(NodeFS.readFileSync(NodePath.join(dir, "package.json"), "utf8"));
  const key = `${manifest.name}@${manifest.version}`;

  if (byKey.has(key)) continue;

  const texts = textsOf(dir);

  byKey.set(key, {
    name: manifest.name,
    version: manifest.version,
    license: manifest.license ?? null,
    author: manifest.author === undefined ? null : nameOf(manifest.author),
    texts,
    source:
      texts.length === 0 && manifest.repository !== undefined
        ? sourceOf(manifest.repository)
        : null,
  });
}

const sorted = [...byKey.values()].sort(
  (a, b) => a.name.localeCompare(b.name, "en") || a.version.localeCompare(b.version, "en"),
);

// Many packages share one text, such as MIT's with the same copyright line, so each is kept once.
const texts = [...new Set(sorted.flatMap((each) => each.texts))];

const packages = sorted.map((each) => ({
  ...each,
  texts: each.texts.map((text) => texts.indexOf(text)),
}));

NodeFS.writeFileSync(target, `${JSON.stringify({ packages, texts }, null, 2)}\n`);

console.log(
  `${NodePath.relative(app, target)}: ${packages.length} packages, ${texts.length} texts`,
);
