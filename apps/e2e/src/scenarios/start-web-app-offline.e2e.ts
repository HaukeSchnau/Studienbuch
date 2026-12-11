/**
 * docs/product/scenarios/start-web-app-offline.md, "Offline start after a failed install" and
 * "Screens without a service worker".
 */
import { expect, test } from "playwright/test";
import { Device } from "../device/Device.ts";
import { RunSchool } from "../school/RunSchool.ts";
import { Student } from "../student/Student.ts";

// The worker's first install loses one file, the next online start installs it again, and the start
// after that has no network.
test("the app starts offline after its first install failed", async ({ page, context }) => {
  let blocked = 0;

  // Only the worker's own downloads, so the page itself loads in full.
  await context.route("**/app/_expo/static/js/web/*.js", (route) => {
    if (route.request().serviceWorker() === null || blocked > 0) return route.continue();

    blocked += 1;

    return route.abort("internetdisconnected");
  });

  await page.goto("/app/");
  await expect(page.getByRole("textbox", { name: "Zugangscode" })).toBeVisible();
  await expect.poll(() => blocked).toBe(1);
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const registration = await navigator.serviceWorker.getRegistration();

        return registration?.active?.state ?? registration?.installing?.state ?? "none";
      }),
    )
    .toBe("none");

  await page.reload();
  const relaunched = await Device.restartOffline(page);

  await expect(relaunched.getByRole("textbox", { name: "Zugangscode" })).toBeVisible();
});

// Firefox's private windows have no service worker, and some school browsers block it. The tab has
// shown only the sign-up and the Übersicht when the network goes.
RunSchool.test(
  "a browser without a service worker opens every screen offline",
  async ({ browser, baseURL, locale, timezoneId, school }) => {
    const context = await browser.newContext({
      baseURL,
      locale,
      timezoneId,
      serviceWorkers: "block",
    });

    const page = await context.newPage();
    await Student.signUp(page, school.code, "Ida");
    await context.setOffline(true);

    for (const [tab, heading] of [
      ["Meine Woche", "Meine Woche"],
      ["Noten", "Noten"],
      ["Profil", "Deine Angaben"],
    ] as const) {
      await page.getByRole("link", { name: tab, exact: true }).click();
      await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
    }

    await page.getByRole("button", { name: /^Diagnose/ }).click();
    await expect(page.getByRole("heading", { name: "Diagnose", exact: true })).toBeVisible();

    await context.close();
  },
);
