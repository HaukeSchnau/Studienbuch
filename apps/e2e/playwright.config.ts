import { defineConfig, devices } from "playwright/test";
import { RunSchool } from "./src/school/RunSchool.ts";

export default defineConfig({
  testDir: "src/scenarios",
  testMatch: "*.e2e.ts",
  // One browser at a time: CI runs beside the orchestrators on srv-2, and dev-hauke is shared.
  workers: 1,
  fullyParallel: false,
  forbidOnly: process.env["CI"] !== undefined,
  // No retries: a scenario that passes only on a second try is a failure to look at.
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  outputDir: "test-results",
  use: {
    baseURL: RunSchool.origin,
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
    trace: "retain-on-failure",
  },
  // Chromium only: the dev shell's headless shell, which the Playwright in the catalog matches.
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
