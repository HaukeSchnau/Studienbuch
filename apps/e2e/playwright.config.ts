import { defineConfig, devices, type PlaywrightTestConfig } from "playwright/test";
import { Waits } from "./src/device/Waits.ts";
import { RunSchool } from "./src/school/RunSchool.ts";

// CI's sandbox reaches the preview only through Calder's egress proxy, which it names in HTTPS_PROXY.
const proxy = process.env["HTTPS_PROXY"];

const use = {
  baseURL: RunSchool.origin,
  locale: "de-DE",
  timezoneId: "Europe/Berlin",
  // A failed scenario keeps its trace and the screens it ended on; CI keeps them as the e2e step's
  // `traces` output. No video: the trace's screencast already shows the run.
  trace: "retain-on-failure",
  screenshot: "only-on-failure",
} satisfies PlaywrightTestConfig["use"];

export default defineConfig({
  testDir: "src/scenarios",
  testMatch: "*.e2e.ts",
  globalSetup: "./src/server/AppServed.setup.ts",
  // One browser at a time: CI's agents and dev-hauke are shared.
  workers: 1,
  fullyParallel: false,
  forbidOnly: Waits.ci,
  // No retries: a scenario that passes only on a second try is a failure to look at.
  retries: 0,
  timeout: Waits.scenario,
  globalTimeout: Waits.suite,
  expect: { timeout: Waits.step },
  reporter: [["list"]],
  outputDir: "test-results",
  use: proxy === undefined ? use : { ...use, proxy: { server: proxy } },
  // Chromium only: the dev shell's headless shell, which the Playwright in the catalog matches.
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
