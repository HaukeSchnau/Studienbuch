/**
 * docs/product/scenarios/diagnose-names-local-storage-offline.md: `STORAGE_NAMED_OFFLINE` and
 * `NO_FALSE_FAILURE`.
 */
import { expect } from "playwright/test";
import { RunSchool } from "../school/RunSchool.ts";
import { Student } from "../student/Student.ts";

// Without a service worker every file comes from the network, as on a first start before the
// worker kept the release, or on a dev instance.
RunSchool.test.use({ serviceWorkers: "block" });

RunSchool.test(
  "Diagnose names the local database after the network is gone",
  async ({ page, school }) => {
    await Student.signUp(page, school.code, "Lena");
    await page.context().setOffline(true);

    await page.getByText("Profil", { exact: true }).last().click();
    await page.getByText("Diagnose", { exact: true }).click();

    await expect(page.getByText(/SQLite \d+\.\d+\.\d+ im Browser/u)).toBeVisible();
    await expect(page.getByText("Nicht verfügbar")).toHaveCount(0);
  },
);
