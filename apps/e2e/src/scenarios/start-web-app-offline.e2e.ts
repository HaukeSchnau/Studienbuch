/**
 * docs/product/scenarios/start-web-app-offline.md, "Offline start after a failed install":
 * the worker's first install loses one file, the next online start installs it again, and the start
 * after that has no network.
 */
import { expect, test } from "playwright/test";
import { Device } from "../device/Device.ts";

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
