import { defineConfig } from "vite-plus";

// Tests that run the app's own key steps and engine against the server's own code, which neither
// `apps/app` nor `apps/server` may import from the other. The browser scenarios are Playwright's
// (`playwright.config.ts`).
export default defineConfig({
  plugins: [
    // The device's migrations import their SQL as text, as the app's Metro transformer reads it.
    {
      name: "text-files",
      transform: (code, id) =>
        id.endsWith(".sql") ? { code: `export default ${JSON.stringify(code)};`, map: null } : null,
    },
  ],
  test: {
    include: ["src/**/*.test.ts"],
    globalSetup: ["@stu/sync/testing/postgres18.setup"],
    setupFiles: ["../../tools/test-comparisons/Comparisons.setup.ts"],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
