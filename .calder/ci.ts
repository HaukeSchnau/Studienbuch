import {
  Action,
  Calder,
  CurrentRun,
  Files,
  Flake,
  Nix,
  On,
  PullRequest,
  Secret,
  Step,
  Task,
  cmd,
} from "@calder-ci/core";
import { Bun, Environments, Expo, Vitest } from "@calder-ci/std";
import { Effect, Option, Schema } from "effect";
import { flake } from "./flake.ts";

const shell = flake.devShells.ci;
/** Every check on main, and the reconcile of previews, run nightly. */
const nightly = "0 3 * * *";
/** The store builds' refresh has a schedule of its own, because a run on `nightly` reuses nothing. */
const nightlyRefresh = "30 5 * * *";
const install = Bun.install({ shell });
/** The dependencies for tasks on an x86_64 Linux agent, such as the tower or dev-hauke. */
const x86Install = Bun.install({ shell, platform: "x86_64-linux", name: "install-x86_64" });

/**
 * What every step of the native app evaluates its config with, the same for each (std's Expo). Store
 * builds talk to beta and offer its passkeys, which needs the App ID's Associated Domains capability.
 * The web export never sees this, so one web build serves every deployment.
 */
const betaHost = "beta.studienbuch.app";

const app = {
  dir: "apps/app",
  env: { EXPO_PUBLIC_API_URL: `https://${betaHost}`, STUDIENBUCH_ASSOCIATED_DOMAIN: betaHost },
};

/** `app.env` as shell assignments, for a command that evaluates the app config outside std's Expo. */
const appEnv = Object.entries(app.env)
  .map(([name, value]) => `${name}=${value}`)
  .join(" ");

/** The public repository, which pull-request jobs reach through Calder's egress allowlist. */
const gitea = "https://git.schnau.dev/schnau/Studienbuch";

/**
 * The checks that take seconds each, in one task: as eight tasks, each queued for an agent's slot for
 * minutes (agent-notes bottlenecks-1210, ci.md). They are the checks of `tools/check-changed` over the
 * whole repository (format, type-aware lint, knip, the atlas's paths, a typecheck of every project
 * that has a tsconfig.json), the new migrations and the native fingerprints, compared with the main
 * commit the tree left from, so a pull request shows a change to the native layer before merging
 * (`native-fingerprint`). Each runs even after another failed, and the log ends with the last lines of
 * each that failed, which the run's excerpt and the pull request's comment show.
 *
 * A migration that doesn't follow main's newest fails, naming `vp run migrations:rebase`, and so
 * does one that drops or tightens what the release before uses (docs/internals/migrations.md). It
 * reads main from Gitea, because a sibling may have merged after this branch's base, so the task
 * runs every time.
 */
const quickChecks = Task.make("quick-checks", {
  shell,
  setup: install,
  reuse: "never",
  run: cmd`bash -c ${[
    "set -uo pipefail",
    "logs=$(mktemp -d)",
    "failed=()",
    "check() {",
    "  local name=$1 start=$SECONDS",
    "  shift",
    '  echo "=== $name"',
    '  "$@" 2>&1 | tee "$logs/$name"',
    "  local status=${PIPESTATUS[0]}",
    '  if [ "$status" -eq 0 ]; then echo "=== $name passed in $((SECONDS - start)) s"; else echo "=== $name failed with $status"; failed+=("$name"); fi',
    "}",
    "typecheck() {",
    "  local status=0",
    '  for config in apps/*/tsconfig.json packages/*/tsconfig.json tools/*/tsconfig.json; do tsrs --noEmit -p "$config" || status=1; done',
    "  return $status",
    "}",
    // As std's runtime-ios and runtime-android compute it for the store builds (Expo.runtimeVersion),
    // for a platform in a tree, kept as `<name>-<platform>.json` for compare-fingerprints.
    "fingerprints=$(mktemp -d)",
    `runtime() { (cd "$2/${app.dir}" && ${appEnv} node_modules/.bin/expo-updates runtimeversion:resolve --platform "$1") >"$fingerprints/$3-$1.json" && node -e 'const { runtimeVersion } = JSON.parse(require("fs").readFileSync(process.argv[2], "utf8")); if (typeof runtimeVersion !== "string") { console.error("the app has no " + process.argv[1] + " runtime version: set runtimeVersion in its Expo config"); process.exit(1) } console.log(runtimeVersion)' "$1" "$fingerprints/$3-$1.json"; }`,
    // The fingerprints of the main commit this tree left from, in a fresh install of that commit. The
    // checkout is shallow, so the history comes from Gitea, commits only (about 1 MB). A commit Gitea
    // lacks compares with main's head.
    "main_fingerprints() {",
    "  local history main head base how tree store install",
    "  history=$(mktemp -d) head=$(git rev-parse HEAD)",
    `  git clone -q --bare --filter=tree:0 --single-branch --branch main --no-tags ${gitea}.git "$history" || return`,
    '  main=$(git -C "$history" rev-parse main)',
    '  if git -C "$history" fetch -q --filter=tree:0 origin "$head" && base=$(git -C "$history" merge-base "$head" main); then how=merge-base; else base=$main how=main; fi',
    '  echo "comparing with $base ($how)"',
    '  if [ "$base" = "$head" ]; then',
    '    cp "$fingerprints/head-ios.json" "$fingerprints/base-ios.json" && cp "$fingerprints/head-android.json" "$fingerprints/base-android.json" || return',
    "  else",
    "    tree=$(mktemp -d)",
    `    node --input-type=module -e 'import { Readable } from "node:stream"; const response = await fetch(process.argv[1]); if (!response.ok) { console.error("Gitea answered " + response.status); process.exit(1) } Readable.fromWeb(response.body).pipe(process.stdout)' "${gitea}/archive/$base.tar.gz" | tar -xz -C "$tree" --strip-components=1 || return`,
    // A base from before the move to Bun has no bun.lock and installs with the pnpm it pins.
    '    if [ -f "$tree/bun.lock" ]; then install=(bun install); else install=(bun x "$(node -p \'require(process.argv[1]).packageManager\' "$tree/package.json")" install); fi',
    '    (cd "$tree" && "${install[@]}" --frozen-lockfile --ignore-scripts) || return',
    '    runtime ios "$tree" base && runtime android "$tree" base || return',
    "  fi",
    '  echo "$base $how" >"$fingerprints/base"',
    "}",
    "compare() {",
    '  main_fingerprints || echo "no comparison with main"',
    '  node tools/compare-fingerprints/compare-fingerprints.ts "$fingerprints" native-fingerprint.json',
    "}",
    "rm -f native-fingerprint.json",
    "check fmt vp fmt --check",
    "check lint vp lint",
    "check knip knip",
    "check atlas vp run check:atlas",
    "check typecheck typecheck",
    "check migrations vp run check:migrations",
    "check runtime-ios runtime ios . head",
    "check runtime-android runtime android . head",
    "check native-fingerprint compare",
    '[ "${#failed[@]}" -eq 0 ] && exit 0',
    // The run's excerpt is the log's last 40 lines.
    "lines=$((30 / ${#failed[@]}))",
    'for name in "${failed[@]}"; do echo "=== $name failed:"; tail -n "$lines" "$logs/$name"; done',
    'echo "failed: ${failed[*]}"',
    "exit 1",
  ].join("\n")}`,
  value: {
    path: "native-fingerprint.json",
    schema: Schema.Struct({ markdown: Schema.String }),
  },
}).pipe(Step.timeout("15 minutes"));

/**
 * Says on the pull request whether it changes the native fingerprint, and so whether installed apps
 * stop getting over-the-air updates once it merges (ADR 0041). It says so on every run, so a later
 * push that brings the fingerprints back replaces the notice. It never fails: a native change is often
 * right, and the merger decides when the store build it needs goes out. While quick-checks fails, it
 * says nothing, and the last run's note stays.
 */
const nativeFingerprint = Action.make(
  "native-fingerprint",
  { needs: { result: quickChecks } },
  function* ({ result }) {
    yield* Effect.log(result.markdown);
    const pullRequest = yield* Effect.serviceOption(PullRequest);

    if (Option.isSome(pullRequest)) yield* pullRequest.value.comment(result.markdown);
  },
);

/**
 * The tests that need PostgreSQL start a throwaway PostgreSQL 18 of their own (`Postgres18.setup.ts`
 * in packages/sync) and skip without one. In CI they fail instead.
 */
const postgres18Check = `postgres --version | grep -q '(PostgreSQL) 18\\.' || { echo "The dev shell has no PostgreSQL 18" >&2; exit 1; }`;
const postgres18 = ["bash", "-c", postgres18Check];
const postgresSetup = "packages/sync/src/testing/Postgres18.setup.ts";

/** What every test's comparisons run through, which each vite.config.ts names. */
const comparisons = "tools/test-comparisons/Comparisons.setup.ts";

/**
 * The sync simulation every night: 500 random workloads on each database from the night's seed,
 * where a pull request runs 10 from a fixed one. A failure prints its replay token and the shrunk
 * workload's trace, and the log's first line names the night's seed.
 */
const simulationSoak = Task.make("simulation-soak", {
  shell,
  setup: install,
  run: cmd`bash -c ${[
    "set -euo pipefail",
    postgres18Check,
    "cd packages/sync",
    "export SIMULATION_RUNS=500 SIMULATION_SEED=$(date -u +%Y%m%d)",
    'echo "SIMULATION_RUNS=$SIMULATION_RUNS SIMULATION_SEED=$SIMULATION_SEED"',
    "exec vp test run src/simulation/Simulation.test.ts",
  ].join("\n")}`,
});

const garageTests = [
  "src/infra/blobs/S3Bucket.test.ts",
  "src/restore/DeletionStore.test.ts",
  "src/sync/BlobRoutes.test.ts",
];

/**
 * The Node test suites, grouped as the test steps group them, with the clock 60 days ahead, every
 * night: a test that reads the real clock fails here two months before it fails every pull request,
 * as ImportRun.test.ts would have from 01.02.2027 (clock sweep, 11.12.). libfaketime moves the clock
 * of `node` processes only: under a clock ahead of the real one, PostgreSQL's `lock_timeout` never
 * fires. The browser tests stay out, because Chromium fails under libfaketime even 10 minutes off,
 * and so do the tests on a real Garage, which doesn't start under libfaketime and otherwise dates its
 * objects by the real clock. By name, so that a new test isn't left out by accident.
 * The log ends with the failing tests, which the run's excerpt shows and the failing step's alert links to.
 */
const testClockAhead = Task.make("test-clock-ahead", {
  shell,
  setup: install,
  reuse: "never",
  run: cmd`bash -c ${[
    "set -uo pipefail",
    postgres18Check,
    'export LD_PRELOAD="$LIBFAKETIME" FAKETIME=+60d FAKETIME_ONLY_CMDS=node FAKETIME_DONT_FAKE_MONOTONIC=1',
    `node -e 'console.log("Node runs at " + new Date().toISOString())'`,
    "logs=$(mktemp -d)",
    "failed=()",
    "suite() {",
    "  local name=$1 dir=$2 start=$SECONDS",
    "  shift 2",
    '  echo "=== $name"',
    '  (cd "$dir" && vp test run "$@") 2>&1 | tee "$logs/$name"',
    '  if [ "${PIPESTATUS[0]}" -eq 0 ]; then echo "=== $name passed in $((SECONDS - start)) s"; else failed+=("$name"); fi',
    "}",
    "suite test . --project root",
    "suite test-app apps/app --project node",
    `suite test-server apps/server ${garageTests.map((file) => `--exclude ${file}`).join(" ")}`,
    "suite test-app-server apps/e2e",
    "suite test-sync packages/sync",
    '[ "${#failed[@]}" -eq 0 ] && exit 0',
    // The run's excerpt is the log's last 40 lines. A suite that failed without a failed test, such
    // as one whose setup failed, shows its last lines instead. Vitest colours its output in CI.
    'for name in "${failed[@]}"; do echo "=== $name failed:"; sed "s/\\x1b\\[[0-9;]*m//g" "$logs/$name" | grep -E "^ FAIL " || tail -n 10 "$logs/$name"; done',
    "exit 1",
  ].join("\n")}`,
}).pipe(Step.timeout("30 minutes"));

/** A package's tests, grouped as check:changed groups them: by the nearest vite.config.ts. */
const tests = [
  // Packages without a config of their own run under the root's. Calder refuses a negation that
  // removes no test file, so a package with its own config gets its line once it has tests.
  Vitest.files({
    name: "test",
    shell,
    setup: install,
    tests: [
      "**/*.test.ts",
      "!apps/app/**",
      "!apps/server/**",
      "!apps/e2e/**",
      "!packages/sync/**",
      "!deploy/**",
      "!tools/oxlint/fixtures/**",
    ],
    inputs: Files.of("vite.config.ts", comparisons),
    vitest: ["vp", "test"],
  }),
  // Both app steps take every test file in the app and its vite.config.ts picks the project that runs
  // each, so a new test file needs no line here. app.config.test.ts loads the app config through Expo
  // and lists the route files from disk, and sw.test.ts reads public/sw.js, which Calder's import graph
  // doesn't see.
  Vitest.files({
    name: "test-app",
    shell,
    setup: install,
    dir: "apps/app",
    tests: ["**/*.test.ts", "!**/*.browser.test.ts"],
    // The licence check reads native.json from disk and asks autolinking about the installed packages.
    inputs: Files.union(
      Files.of(
        "apps/app/vite.config.ts",
        comparisons,
        "apps/app/licenses/native.json",
        "apps/app/public/sw.js",
        "bun.lock",
      ),
      Files.imports("apps/app/app.config.ts"),
      Files.glob("apps/app/src/app/**"),
    ),
    vitest: ["vp", "test"],
  }),
  // The app's browser project, in the CI shell's headless Chromium and Firefox. Its Vite config
  // swaps our imports of `x.ts` for `x.web.ts` and loads the SQLite worker by a URL, two edges
  // Calder's import graph doesn't follow, so every web file and the worker count for every test.
  Vitest.files({
    name: "test-app-browser",
    shell,
    setup: install,
    dir: "apps/app",
    tests: ["**/*.browser.test.ts", "**/*.browser.test.tsx"],
    inputs: Files.union(
      Files.of("apps/app/vite.config.ts", comparisons),
      Files.imports([
        "apps/app/src/**/*.web.ts",
        "apps/app/src/**/*.web.tsx",
        "apps/app/src/infra/sqlite/opfs.worker.ts",
        "packages/*/src/**/*.web.ts",
        "packages/*/src/**/*.web.tsx",
      ]),
    ),
    vitest: ["vp", "test"],
  }),
  Vitest.files({
    name: "test-server",
    shell,
    setup: install,
    dir: "apps/server",
    tests: ["src/**/*.test.ts"],
    inputs: Files.of("apps/server/vite.config.ts", comparisons, postgresSetup),
    before: postgres18,
    vitest: ["vp", "test"],
  }),
  // The app's key steps and engine against the server's own code, which neither may import.
  Vitest.files({
    name: "test-app-server",
    shell,
    setup: install,
    dir: "apps/e2e",
    tests: ["src/**/*.test.ts"],
    inputs: Files.of("apps/e2e/vite.config.ts", comparisons, postgresSetup),
    before: postgres18,
    vitest: ["vp", "test"],
  }),
  // The tests that serve through HttpServerTesting, again on Bun, the release's runtime: its HTTP
  // adapter hands a route another request than Node's. The other server tests don't meet an adapter.
  Vitest.files({
    name: "test-server-bun",
    shell,
    setup: install,
    dir: "apps/server",
    tests: [
      "src/account/Deletion.test.ts",
      "src/account/InactiveAccounts.test.ts",
      "src/auth/Auth.test.ts",
      "src/demo/PersonaSignIn.test.ts",
      "src/infra/telemetry/Telemetry.test.ts",
      "src/infra/webuntis/LiveWebUntis.test.ts",
      "src/main.test.ts",
      "src/routes/WebBuilds.test.ts",
      "src/routes/WellKnown.test.ts",
      "src/sync/BlobRoutes.test.ts",
      "src/updates/Updates.test.ts",
    ],
    inputs: Files.of("apps/server/vite.config.ts", comparisons, postgresSetup),
    before: postgres18,
    vitest: ["bun", "--bun", "vp", "test"],
  }),
  Vitest.files({
    name: "test-sync",
    shell,
    setup: install,
    dir: "packages/sync",
    tests: ["src/**/*.test.ts"],
    inputs: Files.of(
      "packages/sync/vite.config.ts",
      comparisons,
      postgresSetup,
      "packages/sync/src/testing/FileFetch.setup.ts",
    ),
    before: postgres18,
    vitest: ["vp", "test"],
  }),
];

// The bundle is architecture-independent JS, so it builds once on an x86_64 builder (the tower),
// while srv-2 runs it on Bun for its own system, aarch64 (hosting.md section 2).
const bundle = Nix.build(Flake.attr("packages.x86_64-linux.bundle"), { name: "bundle" });
const bun = Nix.build(Flake.attr("packages.aarch64-linux.bun"), { name: "bun" });

// The checks run on srv-2's system, with srv-2's Bun and the bundle that ships, so serverSmoke is the
// pairing a deploy runs. closureGuard reads only the bundle's files, so one system's run covers both.
const serverSmoke = Nix.build(Flake.attr("checks.aarch64-linux.serverSmoke"), {
  name: "serverSmoke",
});
const flakeChecks = [
  Nix.build(Flake.attr("checks.aarch64-linux.closureGuard"), { name: "closureGuard" }),
  serverSmoke,
  // That packages/sqlite-wasm is what nix/sqlite-wasm.nix builds, on an x86_64 builder like the bundle.
  Nix.build(Flake.attr("checks.x86_64-linux.sqliteWasm"), { name: "sqliteWasm" }),
];

// The Alchemy stack in deploy/, with a lockfile of its own.
const deployInstall = Bun.install({ shell, dir: "deploy", name: "deploy-install" });
const deployChecks = [
  Task.make("typecheck-deploy", {
    shell,
    setup: deployInstall,
    inputs: Files.of("deploy"),
    run: cmd`tsrs --noEmit -p deploy`,
  }),
  Vitest.files({
    name: "test-deploy",
    shell,
    setup: deployInstall,
    dir: "deploy",
    tests: ["**/*.test.ts"],
  }),
];

/**
 * The E2E scenarios of apps/e2e against the bundle that ships, on a server and a PostgreSQL of the
 * step's own, so no pull request merges untested because the previews are full. They run wherever a
 * pull request's checks do: in its runs, in `calder check` and in merge trains. A bundle that already
 * passed keeps its result until the scenarios or what they import change.
 *
 * Its limit sits above apps/e2e's for all scenarios together in CI (`Waits.suite`, 25 minutes), so a
 * slow run ends with Playwright's report rather than being stopped mid-scenario.
 */
const e2e = Task.make("e2e", {
  shell,
  // A task with outputs runs only on agents of its own platform (Calder's `portable`), so it names
  // x86_64 to stay off srv-2.
  platform: "x86_64-linux",
  setup: x86Install,
  inputs: Files.union(
    Files.of("apps/e2e", "nix/start-bucket.sh", "nix/start-release.sh"),
    Files.imports(["apps/e2e/playwright.config.ts", "apps/e2e/src/**/*.ts"]),
  ),
  // Each failed scenario's trace, error context and screenshots, and the server's log, at the step's
  // `traces` link. A passing run leaves nothing in it.
  outputs: { traces: "apps/e2e/test-results" },
  run: cmd`apps/e2e/test-release.sh ${bundle}`,
}).pipe(Step.timeout("30 minutes"));

const checks = [
  quickChecks,
  ...[...tests, ...deployChecks].map(Step.timeout("15 minutes")),
  ...flakeChecks,
];

/**
 * The import's gate (m2-import-corpus.md, section 6, "CI"): `import:eval` on the synthetic school
 * (M2.11), generated from the committed calibration, against its numbers in baseline.json. It
 * needs no secret, so every run measures it (D112). Exit code 3 says numbers differ: the step
 * passes its result on, and the gate comments it and fails.
 */
const importEvalSynthetic = Task.make("import-eval-synthetic", {
  shell,
  setup: install,
  inputs: Files.union(
    Files.imports(["apps/server/src/import/evaluation/main.ts"]),
    Files.of(
      "apps/server/package.json",
      "apps/server/src/import/synthetic/calibration.json",
      "apps/server/src/import/evaluation/baseline.json",
    ),
  ),
  run: cmd`bash -c ${[
    "set -euo pipefail",
    'result="$PWD/import-eval.json"',
    'rm -f "$result"',
    "cd apps/server",
    "status=0",
    'vp run import:eval --corpus synthetic --against baseline --comment "$result" || status=$?',
    '[ "$status" -eq 0 ] || [ "$status" -eq 3 ]',
  ].join("\n")}`,
  value: {
    path: "import-eval.json",
    schema: Schema.Struct({ markdown: Schema.String, differences: Schema.Number }),
  },
}).pipe(Step.timeout("30 minutes"));

class BaselineDiffers extends Calder.Failure<BaselineDiffers>("studienbuch")("BaselineDiffers", {
  count: Schema.Number,
}) {
  override get message() {
    const numbers = this.count === 1 ? "1 number differs" : `${this.count} numbers differ`;

    return `${numbers} from baseline.json: fix the import, or update baseline.json in this commit with the reason`;
  }
}

/** Comments the gate's numbers on a pull request, and fails when any differs from the baseline. */
const importEvalSyntheticGate = Action.make(
  "import-eval-synthetic-gate",
  { needs: { result: importEvalSynthetic } },
  function* ({ result }) {
    const pullRequest = yield* Effect.serviceOption(PullRequest);

    if (Option.isSome(pullRequest)) yield* pullRequest.value.comment(result.markdown);

    if (result.differences > 0) return yield* new BaselineDiffers({ count: result.differences });
  },
);

/**
 * Evaluates every output of the flake for every system and builds none, on pull requests that change what
 * defines them. A run on main plans the TestFlight build with the Mac's shell, which no pull request
 * needs: a tool that nixpkgs lacks on macOS stopped every run on main while planning (26.12., Garage).
 * Nix's error ends with advice, so the log ends with the output and the package it names.
 */
const flakeEvaluates = Task.make("flake-evaluates", {
  shell,
  inputs: Files.of("flake.nix", "flake.lock", "nix", ".calder"),
  run: cmd`bash -c ${[
    "set -euo pipefail",
    "log=$(mktemp)",
    `trap 'rm -f "$log"' EXIT`,
    'nix flake check --all-systems --no-build 2>&1 | tee "$log" || {',
    `  echo "The flake doesn't evaluate for every system, so a run on main would stop:"`,
    `  grep -E "while checking the derivation|error: ." "$log"`,
    "  exit 1",
    "}",
  ].join("\n")}`,
}).pipe(Step.timeout("15 minutes"));

// The native app: its TestFlight and Play internal builds, and its over-the-air updates.

/** The native layer's fingerprint on each platform (apps/app/fingerprint.config.js). */
const runtimeIos = Expo.runtimeVersion("ios", { ...app, shell, setup: install });
const runtimeAndroid = Expo.runtimeVersion("android", { ...app, shell, setup: install });

/** Urbs UG's App Store Connect key: the project's secret, and its identifiers. */
const appStoreConnect = {
  key: "app-store-connect",
  keyId: "85N8Y9CZC4",
  issuerId: "e4b59e5f-0f40-4b1b-996e-b7a01664676a",
};

/**
 * What the native bundles are made of: every file the routes and the app config import, the npm packages
 * and Metro's config. The import graph follows no platform suffix, so the `.native.tsx` files are named.
 */
const appFiles = Files.union(
  Files.imports([
    "apps/app/index.ts",
    "apps/app/app.config.ts",
    "apps/app/src/app/**",
    "apps/app/src/**/*.native.tsx",
  ]),
  Files.of("bun.lock", "patches", "apps/app/metro.config.js", "apps/app/metro.transformer.js"),
);

/**
 * Bundles the phones' JavaScript for both platforms, on pull requests that change what goes into it. Only
 * a native bundle runs the worklets plugin and takes the `.native.tsx` files, so what breaks there passes
 * every other check (26.12.: a spread in `useRise.ts`), and `ota-export` would first fail on main. Metro's
 * error names the file. `ota-export` can't run here instead: it is keyed by the whole repository.
 */
const nativeBundles = Task.make("native-bundles", {
  shell,
  // Where hermesc runs.
  platform: "x86_64-linux",
  setup: x86Install,
  env: app.env,
  inputs: appFiles,
  run: cmd`bash -c ${[
    "set -euo pipefail",
    "out=$(mktemp -d)",
    `trap 'rm -rf "$out"' EXIT`,
    `cd ${app.dir}`,
    'node_modules/.bin/expo export --platform ios --platform android --output-dir "$out"',
  ].join("\n")}`,
}).pipe(Step.timeout("15 minutes"));

/**
 * The TestFlight and Play internal builds, once `ready` says beta runs this commit, so a tester's build
 * never meets an older server. Each is keyed by its platform's native fingerprint, `app.env`, its command
 * and the dev shell: a push that changes only JavaScript takes the last upload's result, and phones get
 * the JavaScript over the air (ADR 0041). Any other key, a revert's included, builds and uploads.
 *
 * A `refresh` is also keyed by `appFiles`, so it uploads when the app changed since the last refresh.
 * Should the update path break, testers get what they missed with the next one. It has steps of its own:
 * a store build takes only its own step's newest result, so under the push's names its key would make the
 * next push build again.
 *
 * A busy night may skip the refresh, on purpose: it waits until the run of main's head ends, and the next
 * push to main cancels it unless it builds already. The next night tries again. Only TestFlight's 90 days
 * need an upload, and any native change or the manual trigger below makes one.
 */
const storeBuilds = (ready: Step.Any, options: { readonly refresh?: true } = {}) => {
  const suffix = options.refresh ? "-refresh" : "";

  const store = {
    ...app,
    shell,
    packageManager: "bun",
    after: [ready],
    ...(options.refresh ? { inputs: appFiles } : {}),
  } as const;

  return [
    Expo.testflight({
      ...store,
      name: `testflight${suffix}`,
      runtime: runtimeIos,
      appId: "6751515035",
      appStoreConnect,
    }).pipe(Step.timeout("90 minutes")),
    // On dev-hauke, whose agent takes it as too large for the tower's (Calder #234, fleet #331); both
    // hosts' default-branch jobs have the Android SDK, a JDK and gplay.
    Expo.playInternal({
      ...store,
      name: `play${suffix}`,
      runtime: runtimeAndroid,
      keystore: "play-upload-keystore",
      password: "play-upload-password",
      serviceAccount: "play-service-account",
      // A Play build takes about 18 minutes on dev-hauke (16 to 40 on the tower), longer than main stays
      // still on a busy day, so a superseded run's build uploads and the newest waiting run builds next
      // (11.12.: stopping them left Play without an upload from 13:21 to 16:00).
      finishesWhenSuperseded: true,
      // Play requires `changesNotSentForReview: true` while the live "IGS Lilienthal" record has a
      // rejected change, and refuses it otherwise. Before setting it again, read the record's Publishing
      // overview and ask Hauke (D106).
    }).pipe(Step.timeout("90 minutes")),
  ];
};

/**
 * Whether beta runs this commit, for the refresh, which no deploy precedes. Beta deploys only what passed
 * main's checks, so while main's head is red the refresh is skipped, naming the revision beta runs.
 */
const betaCurrent = Task.make("beta-current", {
  shell,
  reuse: "never",
  skipCode: 75,
  run: cmd`bash -c ${[
    "set -euo pipefail",
    `revision=$(node -e 'fetch(process.argv[1]).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status + " from " + r.url)))).then((b) => { if (typeof b.revision !== "string") throw new Error("no revision in " + JSON.stringify(b)); console.log(b.revision) })' https://${betaHost}/api/health/ready)`,
    '[ "$revision" = "$CALDER_REVISION" ] || { echo "beta runs $revision, not $CALDER_REVISION"; exit 75; }',
  ].join("\n")}`,
});

const refreshedStoreBuilds = storeBuilds(betaCurrent, { refresh: true });

/**
 * The app students get: against studienbuch.app, and on iOS under the old app's record and bundle id
 * (apps/app/app.config.ts). Its fingerprint is its own, so no beta build or update proves or reaches it.
 */
const production = { appId: "6449227364", package: "dev.schnau.studienbuch" } as const;

const productionApp = {
  dir: app.dir,
  env: {
    EXPO_PUBLIC_API_URL: "https://studienbuch.app",
    EXPO_PUBLIC_APP_STORE_ID: production.appId,
    STUDIENBUCH_ASSOCIATED_DOMAIN: "studienbuch.app",
    STUDIENBUCH_CHANNEL: "production",
  },
};

/**
 * An internal TestFlight build of the production app, which proves its signing, its keychain groups and
 * the update over the old app before anything is submitted. Nothing submits or releases from here: that
 * comes with the `release` branch, which only Hauke's go moves.
 */
const testflightProduction = Expo.testflight({
  ...productionApp,
  shell,
  packageManager: "bun",
  after: [betaCurrent],
  inputs: appFiles,
  name: "testflight-production",
  runtime: Expo.runtimeVersion("ios", {
    ...productionApp,
    shell,
    setup: install,
    name: "runtime-ios-production",
  }),
  appId: production.appId,
  appStoreConnect,
  group: "Release",
  bundleId: "de.haukeschnau.classMate",
  entitlements: {
    "com.apple.developer.associated-domains": ["webcredentials:studienbuch.app"],
    "com.apple.security.application-groups": ["group.dev.schnau.studienbuch"],
    "keychain-access-groups": [
      "2243J9RD68.de.haukeschnau.classMate",
      "2243J9RD68.dev.schnau.studienbuch.shared",
    ],
  },
}).pipe(Step.timeout("90 minutes"));

/** What a stop's trigger must say. Without all of it no rule matches, and the trigger is refused. */
const stopInputs = {
  /** The build to stop: App Store Connect's build number, or Play's versionCode. */
  build: Schema.String.check(Schema.isPattern(/^[1-9][0-9]*$/)),
};

const stopBuild = Action.make("stop-build", {}, function* () {
  const { event } = yield* CurrentRun;
  const inputs = event._tag === "Manual" ? event.inputs : {};

  return (yield* Schema.decodeUnknownEffect(Schema.Struct(stopInputs))(inputs).pipe(Effect.orDie))
    .build;
});

const pauseAppStore = Expo.appStorePause({
  shell,
  appId: production.appId,
  build: stopBuild,
  appStoreConnect,
}).pipe(Step.timeout("15 minutes"));

const haltPlay = Expo.playHalt({
  shell,
  package: production.package,
  versionCode: stopBuild,
  track: "production",
  serviceAccount: "play-service-account",
}).pipe(Step.timeout("15 minutes"));

/**
 * Beta's over-the-air updates (ADR 0041): the native export on the tower, where hermesc runs, with the
 * store builds' env, signed for the runtime versions those builds embed. Only pushes to main get the
 * key (a `defaultBranchSecret` in fleet), and only beta's deploy gets the result, so no branch can
 * sign and no preview serves an update. Each run signs anew, so its update is newer than every
 * earlier one, a revert included.
 */
const otaExport = Expo.exportUpdate({ ...app, shell, setup: x86Install });

const signUpdates = Task.make("sign-updates", {
  shell,
  setup: install,
  env: app.env,
  secrets: { UPDATES_SIGNING_KEY_FILE: Secret.file("updates-signing-key") },
  reuse: "never",
  outputs: { updates: ".calder-updates" },
  run: cmd`bash -c ${[
    "set -euo pipefail",
    'out="$PWD/.calder-updates" config=$(mktemp)',
    'rm -rf "$out"',
    `(cd ${app.dir} && node_modules/.bin/expo config --json --type public) >"$config"`,
    "cd apps/server",
    'bun src/updates/main.ts sign --export "$1" --out "$out" --runtime-ios "$2" --runtime-android "$3" --expo-config "$config" --certificate ../app/updates/certificate.pem',
  ].join("\n")} sign-updates ${otaExport.outputs.update} ${runtimeIos} ${runtimeAndroid}`,
});

const stack = {
  shell,
  dir: "deploy",
  setup: deployInstall,
  env: "cloudflare",
  secrets: { FLEET_TOKEN_FILE: "placement-token" },
  outputs: {
    name: "Studienbuch",
    schema: Schema.Struct({ url: Schema.String, readiness: Schema.String }),
  },
};

/**
 * The stack as previews deploy and as their stages go. A preview runs its pull request's own code, so its
 * token opens srv-2's grant for previews and nothing of beta's (fleet `hosts/srv-2/services.nix`), and its
 * env file only the previews' own state store (deploy/platform/state.ts).
 */
const previewStack = {
  ...stack,
  env: "preview-state",
  secrets: {
    FLEET_TOKEN_FILE: "preview-placement-token",
    // The previews' own photo store, which a preview's end empties below its prefix.
    PREVIEW_PHOTOS_ACCESS_KEY_ID_FILE: "preview-photos-access-key-id",
    PREVIEW_PHOTOS_SECRET_ACCESS_KEY_FILE: "preview-photos-secret-access-key",
  },
};

const artifacts = { CALDER_BUNDLE: bundle, CALDER_BUN: bun };
const readiness = (outputs: { readonly readiness: string }) => outputs.readiness;

/**
 * Destroys the preview stage of every closed pull request, as `destroy-preview` does on the close.
 * Calder can miss a close (F54), and the stage then holds one of the six preview slots
 * (`Environments.noRoomFor`). Remove it once Calder retries and catches up every closing.
 */
const reconcilePreviews = Task.make("reconcile-previews", {
  shell,
  setup: deployInstall,
  secrets: {
    ...Object.fromEntries(
      Object.entries(previewStack.secrets).map(([env, name]) => [env, Secret.file(name)]),
    ),
    ALCHEMY_ENV_FILE: Secret.file(previewStack.env),
  },
  // One at a time, with a fence newer than the closed pull request's last deploy.
  lease: "reconcile-previews",
  reuse: "never",
  run: cmd`bash -c ${[
    "set -euo pipefail",
    "cd deploy",
    "export DO_NOT_TRACK=1",
    // All of it, since `state list Studienbuch` fails while no preview runs and the store has no such stack.
    'listing=$(node_modules/.bin/alchemy state list --recursive --env-file "$ALCHEMY_ENV_FILE")',
    // A stage that fails keeps its state, and the step fails once every other stage had its turn.
    "failed=0",
    `for stage in $(sed -n 's|^Studienbuch/\\(pr-[1-9][0-9]*\\)/.*|\\1|p' <<<"$listing" | sort -u); do`,
    `  if ! state=$(node --input-type=module -e 'const response = await fetch("https://git.schnau.dev/api/v1/repos/schnau/Studienbuch/pulls/" + process.argv[1]); if (!response.ok) { console.error("Gitea answered " + response.status); process.exit(1); } console.log((await response.json()).state);' "\${stage#pr-}"); then`,
    '    echo "$stage: no state for pull request ${stage#pr-}, keeping its stage" >&2',
    "    failed=1",
    '  elif [ "$state" = closed ]; then',
    '    echo "$stage: pull request ${stage#pr-} is closed, destroying its stage"',
    // The command std's Alchemy.destroy runs when a pull request closes.
    '    node_modules/.bin/alchemy destroy --stage "$stage" --yes --env-file "$ALCHEMY_ENV_FILE" || failed=1',
    "  else",
    '    echo "$stage: pull request ${stage#pr-} is $state, keeping its stage"',
    "  fi",
    "done",
    'exit "$failed"',
  ].join("\n")}`,
});

export default Environments.project({
  stack,
  checks,
  artifacts,
  readiness,
  // A plan of beta runs the pull request's own code with beta's token, so no pull request gets one.
  planDeploys: false,
  environments: {
    beta: {
      on: { push: "main" },
      after: checks,
      artifacts: { CALDER_UPDATES: signUpdates.outputs.updates },
      then: storeBuilds,
    },
  },
  nightly,
  rules: [
    // A preview waits for none of the checks but the one that runs what it deploys (ADR 0007). The
    // stack exits with the skip code (`noPreviewCode` in deploy/alchemy.run.ts) when six previews run
    // or the pull request changes nothing a preview deploys, and the run passes without it (ADR 0033).
    ...Environments.preview(
      { stack: previewStack, artifacts, readiness },
      {
        // Calder's comment on the pull request, where whoever tests meets it. Previews hold demo data only.
        url: (_pr, outputs) =>
          `${outputs.url}\n\nTesting photos: only drawn sheets or pictures without people, and nothing real from a school.`,
        gate: [serverSmoke],
        skipCode: 75,
      },
    ),
    On.pullRequest([
      e2e,
      importEvalSynthetic,
      importEvalSyntheticGate,
      nativeFingerprint,
      nativeBundles,
      flakeEvaluates,
    ]),
    On.schedule(nightly, { reuse: "none" }, [simulationSoak, testClockAhead]),
    On.manual({ inputs: { nightly: Schema.Literal("clock-ahead") } }, [testClockAhead]),
    On.schedule(nightlyRefresh, { reuse: "all" }, refreshedStoreBuilds),
    // Builds whether or not anything changed, such as when a TestFlight build expires after 90 days:
    // calder trigger studienbuch --inputs '{"store":"refresh"}'
    On.manual({ inputs: { store: Schema.Literal("refresh") } }, refreshedStoreBuilds),
    // Uploads to the App Store record students have. Only after Hauke's go for this very build:
    // calder trigger studienbuch --inputs '{"store":"production","app":"6449227364"}'
    On.manual(
      {
        inputs: { store: Schema.Literal("production"), app: Schema.Literal(production.appId) },
      },
      [testflightProduction],
    ),
    // Stop a rollout to students. Hauke approved both in advance (24.12.2026): the agent on the platform
    // thread may start one when a stop condition of the release fires, and tells Hauke at once. Anyone
    // else asks first. Going on afterwards is a new release and needs Hauke's go. The trigger names the
    // app and the one build it stops; a stop leaves every other build alone and fails if one still rolls out.
    // calder trigger studienbuch --inputs '{"stop":"ios","app":"6449227364","build":"<build number>"}'
    On.manual(
      {
        inputs: {
          stop: Schema.Literal("ios"),
          app: Schema.Literal(production.appId),
          ...stopInputs,
        },
      },
      [pauseAppStore],
    ),
    // calder trigger studienbuch --inputs '{"stop":"android","app":"dev.schnau.studienbuch","build":"<versionCode>"}'
    On.manual(
      {
        inputs: {
          stop: Schema.Literal("android"),
          app: Schema.Literal(production.package),
          ...stopInputs,
        },
      },
      [haltPlay],
    ),
    On.push("main", [importEvalSynthetic, importEvalSyntheticGate]),
    On.schedule(nightly, [reconcilePreviews]),
    On.manual({ inputs: { reconcile: Schema.Literal("previews") } }, [reconcilePreviews]),
  ],
});
