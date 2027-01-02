import { assert, describe, it } from "@effect/vitest";
import { Schema } from "effect";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

// What moves the runtime version an over-the-air update must match: the native fingerprint, resolved
// as CI resolves it for the store builds (.calder/ci.ts), in copies of this app that differ in one
// change each. The copies share this app's node_modules, and the fingerprint hashes paths relative
// to the app, so a copy's runtime version differs from this app's but not from another copy's.

const root = import.meta.dirname;
const execFile = NodeUtil.promisify(NodeChildProcess.execFile);
const notCopied = new Set(["node_modules", "build", ".expo", "ios", "android"]);

// A store build's env (`app.env` in .calder/ci.ts), with an invented server.
const storeBuild = [
  "EXPO_PUBLIC_API_URL=https://studienbuch.test",
  "STUDIENBUCH_ASSOCIATED_DOMAIN=studienbuch.test",
];

const decodeResolved = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ runtimeVersion: Schema.String })),
);

const { version } = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ version: Schema.String })),
)(NodeFS.readFileSync(NodePath.join(root, "package.json"), "utf8"));

interface Change {
  readonly files?: (app: string) => void;
  readonly env?: ReadonlyArray<string>;
}

const edit = (app: string, file: string, from: string, to: string) => {
  const path = NodePath.join(app, file);
  const text = NodeFS.readFileSync(path, "utf8");

  assert.include(text, from, file);
  NodeFS.writeFileSync(path, text.replace(from, to));
};

const append = (app: string, file: string) =>
  NodeFS.appendFileSync(NodePath.join(app, file), "\n// changed\n");

/** Both runtime versions of a copy of this app with `change` made. */
const runtimes = async (change: Change) => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "fingerprint-"));
  const app = NodePath.join(dir, "app");

  const resolve = async (platform: "ios" | "android") => {
    // `env` adds to the environment the test runs in, as a store build's env adds to its shell's.
    const { stdout } = await execFile(
      "env",
      [
        ...storeBuild,
        ...(change.env ?? []),
        NodePath.join(app, "node_modules/.bin/expo-updates"),
        "runtimeversion:resolve",
        "--platform",
        platform,
      ],
      { cwd: app },
    );

    return decodeResolved(stdout).runtimeVersion;
  };

  try {
    NodeFS.cpSync(root, app, {
      recursive: true,
      filter: (source) =>
        !notCopied.has(NodePath.relative(root, source).split(NodePath.sep)[0] ?? ""),
    });
    NodeFS.symlinkSync(NodePath.join(root, "node_modules"), NodePath.join(app, "node_modules"));
    change.files?.(app);

    const [ios, android] = await Promise.all([resolve("ios"), resolve("android")]);

    return { ios, android };
  } finally {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
};

const native = {
  "the splash colour in app.config.ts": {
    files: (app) => edit(app, "app.config.ts", '"#6DB868"', '"#000000"'),
  },
  "a config plugin": { files: (app) => append(app, "src/infra/passkeys/plugin.ts") },
  "the update certificate": { files: (app) => append(app, "updates/certificate.pem") },
  "a native module's code": {
    files: (app) => {
      append(app, "modules/app-cover/ios/AppCoverModule.swift");
      append(app, "modules/app-cover/android/build.gradle");
    },
  },
} satisfies Record<string, Change>;

// Resolved while the file loads, so no test waits on a resolve of its own, and one copy after the other.
// Every resolve starts a tree of Node processes, and all of them at once took the cores from the files
// that run beside this one, whose tests then ran past their limit.
const unchanged = await runtimes({});
const production = await runtimes({ env: ["STUDIENBUCH_CHANNEL=production"] });

const released = await runtimes({
  files: (app) =>
    edit(
      app,
      "package.json",
      `"version": "${version}"`,
      `"version": "${Number(version.split(".")[0]) + 1}.0.0"`,
    ),
  env: ["IOS_BUILD_NUMBER=202701130800", "ANDROID_VERSION_CODE=29960000"],
});

const changed: Array<Awaited<ReturnType<typeof runtimes>>> = [];

for (const change of Object.values(native)) changed.push(await runtimes(change));

describe("the native fingerprint", () => {
  it("stays when the version and the build numbers move, as after every store release", () => {
    assert.deepStrictEqual(released, unchanged);
  });

  it("is another one in production, so no build there takes beta's updates", () => {
    assert.notStrictEqual(production.ios, unchanged.ios);
    assert.notStrictEqual(production.android, unchanged.android);
  });

  it.each(Object.keys(native).map((name, index) => ({ name, after: changed[index] })))(
    "moves on both platforms with $name",
    ({ after }) => {
      assert.isDefined(after);
      assert.notStrictEqual(after.ios, unchanged.ios);
      assert.notStrictEqual(after.android, unchanged.android);
    },
  );
});
