/// <reference types="node" />
// `vp run licenses` writes "Open-Source-Lizenzen" after a dependency changes, from what the builds
// ship (source maps, native modules, files app.config.ts embeds) rather than the dependency tree,
// which holds build tools too, and from licenses/native.json (docs/internals/licenses.md).

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { NativeLicenses } from "./licenses/NativeLicenses.ts";

const app = import.meta.dirname;
const root = NodePath.resolve(app, "../..");
const list = NodePath.join(app, "src/features/profile/Licenses.json");
const textsFile = NodePath.join(app, "src/features/profile/LicenseTexts.json");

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

const paths: Array<{ readonly path: string; readonly platform: NativeLicenses.Platform }> = [];

// The JavaScript of all three platforms. Expo names sources from the repository's root and puts
// each platform's bundles in a folder of its name.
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

const platformOf = (path: string) =>
  Schema.decodeUnknownSync(NativeLicenses.Platform)(
    NodePath.relative(out, path).split(NodePath.sep).at(-2),
  );

// The web build's wasm files, which Metro puts at their place in the repository, as in
// "assets/__node_modules/.pnpm/…/node_modules/@journeyapps/wa-sqlite/dist/mc-wa-sqlite.….wasm".
const wasm: Array<string> = [];

for (const entry of NodeFS.readdirSync(out, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;

  const file = NodePath.join(entry.parentPath, entry.name);

  if (entry.name.endsWith(".wasm")) wasm.push(NodePath.relative(out, file));

  if (!entry.name.endsWith(".map")) continue;

  const platform = platformOf(file);
  const map = JSON.parse(NodeFS.readFileSync(file, "utf8"));

  paths.push(...sourcesOf(map).map((source) => ({ path: NodePath.join(root, source), platform })));
}

NodeFS.rmSync(out, { recursive: true, force: true });

// Native code without JavaScript in the bundle, such as expo-system-ui.
const modules = await NativeLicenses.nativeModules();

paths.push(...modules);

// Files the config plugins copy into the native builds, such as the Nunito fonts.
const config = run("expo", ["config", "--json"]);

for (const [, path] of config.matchAll(/"([^"]*node_modules\/[^"]*)"/gu)) {
  if (path === undefined) continue;

  for (const platform of ["ios", "android"] as const) {
    paths.push({ path: NodePath.resolve(app, path), platform });
  }
}

const Manifest = Schema.Struct({
  name: Schema.String,
  version: Schema.String,
  license: Schema.optional(Schema.String),
  author: Schema.optional(Schema.Union([Schema.String, Schema.Struct({ name: Schema.String })])),
  repository: Schema.optional(Schema.Union([Schema.String, Schema.Struct({ url: Schema.String })])),
});

const readManifest = (dir: string) =>
  Schema.decodeUnknownSync(Schema.fromJsonString(Manifest))(
    NodeFS.readFileSync(NodePath.join(dir, "package.json"), "utf8"),
  );

// A package that compiles native code or wasm in must be reviewed first, so no library it carries
// goes unlisted. docs/internals/licenses.md says how to find what it compiles in.
const unreviewed = NativeLicenses.unreviewed([
  ...modules.map((each) => each.name),
  ...wasm.map((asset) => {
    const dir = asset.startsWith("assets/__node_modules/")
      ? packageDir(NodePath.join(root, asset.slice("assets/__".length)))
      : undefined;

    // A wasm file of our own, from public/ or a workspace package, is reviewed by its path.
    return dir === undefined ? asset : readManifest(dir).name;
  }),
]);

if (unreviewed.length > 0) {
  console.error(
    `Not in licenses/native.json's "reviewed": ${unreviewed.join(", ")}. Add what each compiles in, as docs/internals/licenses.md describes.`,
  );
  process.exit(1);
}

// LICENSE, LICENSE_FONT, NOTICE: a package can name several, and Apache's NOTICE ships too.
const licenseFile = /^(licen[sc]e|copying|notice)([._-][\w.-]*)?$/iu;

const textsOf = (dir: string) =>
  NodeFS.readdirSync(dir)
    .filter((name) => licenseFile.test(name))
    .sort()
    .map((name) => NodeFS.readFileSync(NodePath.join(dir, name), "utf8").trim());

interface Entry {
  readonly name: string;
  readonly version: string | null;
  readonly license: string | null;
  readonly author: string | null;
  readonly platforms: ReadonlyArray<NativeLicenses.Platform>;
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

const order = NativeLicenses.Platform.literals;

// pnpm installs a version once for each set of peer dependencies, so it can ship twice.
const byKey = new Map<string, Entry>();

for (const { path, platform } of paths) {
  const dir = packageDir(path);

  if (dir === undefined) continue;

  const manifest = readManifest(dir);
  const key = `${manifest.name}@${manifest.version}`;
  const known = byKey.get(key);

  if (known !== undefined) {
    if (!known.platforms.includes(platform)) {
      byKey.set(key, {
        ...known,
        platforms: order.filter((each) => each === platform || known.platforms.includes(each)),
      });
    }

    continue;
  }

  const texts = textsOf(dir);

  byKey.set(key, {
    name: manifest.name,
    version: manifest.version,
    license: manifest.license ?? null,
    author: manifest.author === undefined ? null : nameOf(manifest.author),
    platforms: [platform],
    texts,
    source:
      texts.length === 0 && manifest.repository !== undefined
        ? sourceOf(manifest.repository)
        : null,
  });
}

// A text's source pins its release, so the same list always gives the same texts.
const textFrom = async (source: string) => {
  if (!source.startsWith("https://")) {
    return NodeFS.readFileSync(NodePath.join(app, source), "utf8").trim();
  }

  const response = await fetch(source);

  if (!response.ok) {
    console.error(`${source} answered ${String(response.status)}`);
    process.exit(1);
  }

  return (await response.text()).trim();
};

const native: Array<Entry> = await Promise.all(
  NativeLicenses.list.libraries.map(async (each) => ({
    name: each.name,
    version: each.version,
    license: each.license,
    author: each.author,
    platforms: each.platforms,
    texts: await Promise.all(each.texts.map(textFrom)),
    source: null,
  })),
);

const sorted = [...byKey.values(), ...native].sort(
  (a, b) =>
    a.name.localeCompare(b.name, "en") || (a.version ?? "").localeCompare(b.version ?? "", "en"),
);

// Many packages share one text, such as MIT's with the same copyright line, so each is kept once.
const texts = [...new Set(sorted.flatMap((each) => each.texts))];

const packages = sorted.map((each) => ({
  ...each,
  texts: each.texts.map((text) => texts.indexOf(text)),
}));

// The texts outweigh the list several times over, so the web loads them only for a licence's page.
NodeFS.writeFileSync(list, JSON.stringify({ packages }));

NodeFS.writeFileSync(textsFile, JSON.stringify(texts));

run("vp", ["fmt", list, textsFile]);

console.log(`${String(packages.length)} packages, ${String(texts.length)} texts`);
