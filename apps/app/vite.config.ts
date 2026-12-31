import * as NodeModule from "node:module";
import { playwright } from "vite-plus/test/browser-playwright";
import { defineConfig, type Plugin } from "vite-plus";
import type { BrowserCommand } from "vite-plus/test/node";

// Logic tests run in Node. Code that needs a browser's own APIs (IndexedDB, WebCrypto keys, OPFS)
// or renders components runs as `*.browser.test.ts(x)` through Playwright, with the browsers from
// nixpkgs' `playwright-driver.browsers` in PLAYWRIGHT_BROWSERS_PATH.

// What Metro does for the web build and Vite doesn't: our imports of `x.ts` get `x.web.ts` where
// one exists (metro.config.js), a wasm import is the file's URL, SQL migrations are text modules
// (metro.transformer.js), and the SQLite worker's URL is relative to the page, where Vite wants it
// relative to the module and loaded as a module worker.
const ownTypeScript = /^\.{1,2}\/.*\.tsx?$/u;

const webAlias = { "react-native": "react-native-web" };
const webExtensions = [".web.ts", ".web.tsx", ".web.js", ".ts", ".tsx", ".mjs", ".js", ".json"];

/** `reduceMotion` in src/infra/testing asks for it: only Playwright can set a page's media features. */
const emulateReducedMotion: BrowserCommand<[reduce: boolean]> = ({ page }, reduce) =>
  page.emulateMedia({ reducedMotion: reduce ? "reduce" : "no-preference" });

const metroForTheWeb: Plugin = {
  name: "studienbuch:metro-for-the-web",
  enforce: "pre",
  async resolveId(source, importer) {
    // Metro hands the worker the wasm file's URL, as Vite does for `?url`.
    if (source.endsWith(".wasm"))
      return this.resolve(`${source}?url`, importer, { skipSelf: true });

    if (importer === undefined || importer.includes("/node_modules/")) return null;

    if (!ownTypeScript.test(source)) return null;

    return this.resolve(source.replace(/\.(tsx?)$/u, ".web.$1"), importer, { skipSelf: true });
  },
  transform(code, id) {
    if (id.endsWith(".sql")) return { code: `export default ${JSON.stringify(code)};`, map: null };

    if (!id.endsWith("/infra/sqlite/database.web.ts")) return null;

    const metro = 'new Worker(new URL("./opfs.worker", window.location.href), {';

    if (!code.includes(metro))
      this.error(`database.web.ts no longer starts its worker with ${metro}`);

    return {
      code: code.replace(
        metro,
        'new Worker(new URL("./opfs.worker.ts", import.meta.url), { type: "module",',
      ),
      map: null,
    };
  },
};

// Metro's dev client opens `/hot` and `/message` on the server of the page. Vitest's never answers
// them, and Firefox keeps an unanswered connection until it exits, six at most per page. After about
// six test files that load `expo`, Vitest's own WebSocket got none and it gave up after 60 s.
const withoutMetrosClient: Plugin = {
  name: "studienbuch:without-metros-client",
  load: {
    filter: { id: /\/expo\/build\/async-require\/setup\.js$/u },
    handler: () => "",
  },
};

// Throws when Expo moves that module, because the filter would then match nothing.
NodeModule.createRequire(import.meta.url).resolve("expo/build/async-require/setup");

const firefox = playwright({
  launchOptions: {
    // Vitest turns this on for `importMapMocks`, and with it Firefox now and then crashes a page that
    // is still loading (`!ModuleIsLinked(module)`). It can go back on once Firefox fixes that
    // assertion, or if we ever need those mocks.
    firefoxUserPrefs: { "dom.multiple_import_maps.enabled": false },
    // Firefox commits its OPFS bookkeeping to disk, three syncs each time, whenever a file handle is
    // made, opened or closed. A busy CI host answers its jobs' syncs last, and tests that open many
    // databases ran past their timeout. A test's profile outlives no power cut, so nothing is synced.
    env: { ...process.env, LD_PRELOAD: process.env.LIBEATMYDATA },
  },
});

// Playwright's Firefox pages share one window focus, so with several open a press can vanish before it
// reaches its page, or a hover ends early. The screens' tests (`.tsx`) therefore open one page at a
// time. The data tests (`.ts`) press nothing and run side by side. No test runs again on a failure.
const firefoxInstances = [
  {
    browser: "firefox" as const,
    name: "browser (firefox)",
    provider: firefox,
    include: ["src/**/*.browser.test.tsx"],
    fileParallelism: false,
  },
  {
    browser: "firefox" as const,
    name: "browser (firefox, data)",
    provider: firefox,
    include: ["src/**/*.browser.test.ts"],
  },
];

export default defineConfig({
  test: {
    // Firefox serves every page's storage from its parent process, where pages queue: at 12 pages
    // a file's first test took 9 to 13 s and hit the timeout on a loaded host, at 4 at most 8 s.
    // Every project gets the same cap, because Vitest refuses projects that differ in it.
    maxWorkers: 4,
    projects: [
      {
        extends: true,
        test: {
          name: "node",
          // As the root's vite.config.ts, for a busy build machine.
          testTimeout: process.env.CI === "true" ? 20_000 : 5_000,
          setupFiles: ["../../tools/test-comparisons/Comparisons.setup.ts"],
          include: [
            "src/**/*.test.ts",
            "modules/**/*.test.ts",
            "licenses/**/*.test.ts",
            "app.config.test.ts",
            "fingerprint.test.ts",
            "sw.test.ts",
          ],
          exclude: ["src/**/*.browser.test.ts"],
        },
      },
      {
        extends: true,
        plugins: [metroForTheWeb],
        resolve: { alias: webAlias, extensions: webExtensions },
        define: { "process.env.EXPO_OS": JSON.stringify("web"), __DEV__: "true" },
        // Pre-bundling expo-router and its React Native libraries needs what Metro gives them: the
        // `.web` files, the development build and `global`. expo-modules-core also re-exports names
        // from files that only declare types, which Metro never checks.
        optimizeDeps: {
          // A cache from an earlier run lacks the imports added since. Vite would find those mid-run
          // and reload the page under a running test, so every run scans and bundles afresh.
          force: true,
          // The SQLite worker imports these. Vite would find them only when a test starts the
          // worker, then reload the page under that test.
          include: [
            "@journeyapps/wa-sqlite",
            "@stu/sqlite-wasm/mc-wa-sqlite.mjs",
            // PowerSync's own build, which opfs.worker.browser.test.ts compares against.
            "@journeyapps/wa-sqlite/dist/mc-wa-sqlite.mjs",
            "@journeyapps/wa-sqlite/src/examples/AccessHandlePoolVFS.js",
          ],
          rolldownOptions: {
            plugins: [withoutMetrosClient],
            resolve: { alias: webAlias, extensions: webExtensions },
            transform: {
              define: {
                "process.env.NODE_ENV": JSON.stringify("development"),
                global: "globalThis",
              },
            },
            shimMissingExports: true,
          },
        },
        test: {
          name: "browser",
          include: ["src/**/*.browser.test.{ts,tsx}"],
          setupFiles: [
            "../../tools/test-comparisons/Comparisons.setup.ts",
            "./src/infra/testing/leaves-no-account.ts",
          ],
          browser: {
            enabled: true,
            headless: true,
            commands: { emulateReducedMotion },
            provider: playwright(),
            // CI (Calder sets `CI=true`) runs them in Chromium and Firefox, other machines in Chromium
            // only: each browser adds workers, and agents share a host. `CI=true` adds Firefox locally.
            instances:
              process.env.CI === "true"
                ? [{ browser: "chromium" }, ...firefoxInstances]
                : [{ browser: "chromium" }],
            screenshotFailures: false,
          },
        },
      },
    ],
  },
});
