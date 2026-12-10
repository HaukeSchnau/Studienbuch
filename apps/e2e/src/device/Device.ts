/** A device's network and restarts. A device is one browser context; its pages are app starts. */
import { expect, type Page } from "playwright/test";

export * as Device from "./Device.ts";

/**
 * Takes the device offline, ends the app and starts it again without network, from the copy of the
 * release its service worker keeps. Answers the new start. A dev instance serves the app from Metro
 * without a service worker, so this fails there at once.
 */
export const restartOffline = async (page: Page): Promise<Page> => {
  await expect
    .poll(
      () =>
        page.evaluate(async () => (await navigator.serviceWorker.getRegistration()) !== undefined),
      {
        message: "no service worker: an offline start needs a release build, such as a preview",
        timeout: 10_000,
      },
    )
    .toBe(true);
  await page.evaluate(() => navigator.serviceWorker.ready);

  const context = page.context();
  await context.setOffline(true);
  await page.close();
  const started = await context.newPage();
  await started.goto("/app/");

  return started;
};
