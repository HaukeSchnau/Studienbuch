import { effectNative } from "@effect/tsgo/oxlint-presets";
import { Preset } from "@schnau/oxlint";
import { defineConfig } from "vite-plus";
import { defaultExclude } from "vite-plus/test/config";

import { enabled as studienbuch } from "./tools/oxlint/studienbuch/index.ts";
import { reactCode, sources, withFixtures } from "./tools/oxlint/studienbuch/scope.ts";

const errors = (rules: ReadonlyArray<string>) =>
  Object.fromEntries(rules.map((rule): [string, "error"] => [rule, "error"]));

const platformNeutral =
  "packages/core and packages/domain-ui run on every platform and take their data from the caller.";

const effectNativeRules = Object.keys(effectNative.rules ?? {});

// React callbacks are not Effects, so UI code keeps only the variants that apply inside Effect
// code, plus the two rules about error and schema classes.
const effectNativeRulesForUi = effectNativeRules.filter(
  (rule) =>
    rule.endsWith("-in-effect") ||
    rule === "effecttsgo/extends-native-error" ||
    rule === "effecttsgo/instance-of-schema",
);

const temporal = {
  name: "Temporal",
  message:
    "Hermes has no Temporal. Import the functional API from temporal-polyfill/fns (ADR 0001).",
};

// The code Metro bundles for phones: the app and the packages it imports.
const deviceCode = withFixtures("apps/app/**", "packages/**");

export default defineConfig({
  fmt: {
    ignorePatterns: [
      // One self-contained page of 250 KB with its fonts inlined. Reformatting it would bury every
      // edit in a diff of the whole file.
      "docs/architecture/atlas.html",
      // TanStack Router writes it with Prettier's defaults whenever Vite starts, and checking it in
      // as written keeps a running dev instance from changing it.
      "apps/web/src/routeTree.gen.ts",
      // Emscripten's output, checked in byte for byte as nix/sqlite-wasm.nix builds it.
      "packages/sqlite-wasm/mc-wa-sqlite.mjs",
    ],
    sortPackageJson: {},
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "root",
          // On a busy build machine a test of 0.15 s has run past Vitest's 5 s. Locally the default
          // stays, so a hang shows quickly. The app's Node tests do the same (apps/app/vite.config.ts).
          testTimeout: process.env.CI === "true" ? 20_000 : 5_000,
          setupFiles: ["./tools/test-comparisons/Comparisons.setup.ts"],
          exclude: [
            ...defaultExclude,
            // The lint fixtures include test files that exist to fail the lint, not to run.
            "tools/oxlint/fixtures/**",
            // Browser tests run in each package's browser project (apps/app/vite.config.ts).
            "**/*.browser.test.{ts,tsx}",
            // The Alchemy stack's tests run on its own install's vitest (`test-deploy` in CI).
            "deploy/**",
            // The app's tests run under its own config, from apps/app (`test-app` in CI).
            "apps/app/**",
            // These run in their own projects below, with the throwaway PostgreSQL 18 they need.
            "apps/server/**",
            "apps/e2e/**",
            "packages/sync/**",
          ],
        },
      },
      "apps/server",
      "apps/e2e",
      "packages/sync",
    ],
  },
  lint: {
    extends: [
      Preset.base({
        ownPackages: ["@stu/"],
        defaultExports: [
          // oxlint loads a plugin from its default export.
          "tools/oxlint/studienbuch/index.ts",
          // drizzle-kit writes these for expo-sqlite's migrator, which reads the default export.
          "**/migrations/migrations.{js,d.ts}",
          // The declaration of a text module such as `cases.jsonl`, whose loaders export the text.
          "**/*.d.*.ts",
          // Playwright loads its global setup from the default export.
          "apps/e2e/src/server/AppServed.setup.ts",
          // The declaration of Emscripten's module, whose factory is its default export.
          "packages/sqlite-wasm/mc-wa-sqlite.d.mts",
        ],
        configModules: [
          // Expo inlines `process.env.EXPO_PUBLIC_*` and `EXPO_BASE_URL` at build time, and only
          // where the code names the variable.
          "apps/app/src/infra/api/ServerOrigin.ts",
          "apps/app/src/infra/offline/ServiceWorker.ts",
          "apps/app/src/infra/updates/BuildInfo.ts",
          // Code outside Effect: Vitest's global setup, and a script that hands the environment on.
          "packages/sync/src/testing/Postgres18.setup.ts",
          "tools/check-changed/check-changed.ts",
        ],
      }),
      // The lint plugin, the other tools' scripts and the configs are plain TypeScript.
      Preset.effect({ files: [...sources, "tools/check-migrations/**"] }),
      Preset.react({
        files: reactCode,
        tests: ["{apps/app,apps/web,packages/ui,packages/domain-ui}/**/*.test.{ts,tsx}"],
        atoms: true,
      }),
      Preset.expo({ files: deviceCode }),
    ],
    ignorePatterns: [
      ...Preset.ignorePatterns,
      // The Alchemy stack is its own package, with dependencies the workspace doesn't install.
      "deploy",
      // Generated by TanStack Router.
      "**/routeTree.gen.ts",
      // Emscripten's output (nix/sqlite-wasm.nix).
      "packages/sqlite-wasm/mc-wa-sqlite.mjs",
    ],
    jsPlugins: [{ name: "studienbuch", specifier: "./tools/oxlint/studienbuch/index.ts" }],
    rules: {
      ...errors(effectNativeRulesForUi),

      "eslint/no-restricted-globals": ["error", temporal],
      "import/no-cycle": "error",
      "unicorn/error-message": "error",

      // Each rule in tools/oxlint/studienbuch/rules/ says where it runs.
      ...studienbuch.rules,

      // `studienbuch/import-boundaries` and `studienbuch/test-only-imports` resolve only relative
      // imports to repository paths, and apps/app/metro.config.js finds a platform file such as
      // `x.web.ts` only from a relative import. `#/` imports need both taught first. 1000 findings.
      // https://oxc.rs/docs/guide/usage/linter/rules/import/no-relative-parent-imports.html
      "import/no-relative-parent-imports": "off",

      // SqlSchema decodes each row where `sql<Row>` only asserts its type. Moving there needs a
      // schema per query that matches what PostgreSQL and SQLite return, and puts SchemaError in
      // every query's error channel, so it is a migration of its own. 249 findings, 105 in tests.
      // https://github.com/Effect-TS/tsgo/blob/main/docs/rules/sql-tagged-row-type-to-sql-schema.md
      "effecttsgo/sql-tagged-row-type-to-sql-schema": "off",
    },
    overrides: [
      {
        // Effect code outside React gets the outside-Effect variants as well.
        files: withFixtures("apps/server/**", "packages/{core,sync,e2ee,api}/**"),
        rules: errors(effectNativeRules),
      },
      {
        // Native Array, String, Object and number code is correct and readable. Rewriting it into
        // Effect's modules catches no bug, so only effect-native's other rules apply.
        files: withFixtures("apps/server/**", "packages/{core,sync,e2ee,api}/**"),
        rules: {
          // https://github.com/Effect-TS/tsgo/blob/main/docs/rules/prefer-effect-array.md
          "effecttsgo/prefer-effect-array": "off",
          // https://github.com/Effect-TS/tsgo/blob/main/docs/rules/prefer-effect-string.md
          "effecttsgo/prefer-effect-string": "off",
          // https://github.com/Effect-TS/tsgo/blob/main/docs/rules/prefer-effect-record.md
          "effecttsgo/prefer-effect-record": "off",
          // https://github.com/Effect-TS/tsgo/blob/main/docs/rules/prefer-effect-number.md
          "effecttsgo/prefer-effect-number": "off",
          // Plain functions use JSON on purpose: CanonicalJson defines the sync contract's bytes, and
          // map keys and conformance cases are JSON text. `global-json-in-effect` covers Effect code.
          // https://github.com/Effect-TS/tsgo/blob/main/docs/rules/global-json.md
          "effecttsgo/global-json": "off",
        },
      },
      {
        // Vitest runs global setup and bench files as plain Node code outside Effect, the way React
        // calls a callback, so they keep only the variants that apply inside Effect code.
        // https://github.com/Effect-TS/tsgo/blob/main/docs/README.md
        files: ["**/*.{setup,bench}.ts"],
        rules: Object.fromEntries(
          effectNativeRules
            .filter((rule) => !effectNativeRulesForUi.includes(rule))
            .map((rule): [string, "off"] => [rule, "off"]),
        ),
      },
      ...studienbuch.overrides,
      {
        // packages/core and packages/domain-ui typecheck with the DOM lib for the e2ee and sync code
        // core imports. Core runs in mutators and domain-ui renders on every platform, so their own
        // code opens no connection. `studienbuch/no-global-process-runtime` keeps them, and
        // packages/e2ee, off the page, the device and the browser's storage.
        files: withFixtures("packages/core/**", "packages/domain-ui/**"),
        rules: {
          "eslint/no-restricted-globals": [
            "error",
            temporal,
            ...["fetch", "XMLHttpRequest", "WebSocket", "EventSource"].map((name) => ({
              name,
              message: platformNeutral,
            })),
          ],
        },
      },
      {
        files: withFixtures("packages/e2ee/**"),
        rules: {
          "eslint/no-restricted-globals": [
            "error",
            temporal,
            ...["fetch", "WebSocket", "XMLHttpRequest", "EventSource"].map((name) => ({
              name,
              message: "packages/e2ee opens no connection.",
            })),
          ],
        },
      },
    ],
  },
});
