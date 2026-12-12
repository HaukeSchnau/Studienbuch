/** A device's network and restarts. A device is one browser context; its pages are app starts. */
import { expect, type Page } from "playwright/test";
import { Waits } from "./Waits.ts";

export * as Device from "./Device.ts";

/**
 * Takes the device offline once its service worker is active, which means it has kept the release
 * for an offline start. A dev instance serves the app from Metro without one, so this fails there.
 */
export const goOffline = async (page: Page) => {
  await expect
    .poll(
      () =>
        page.evaluate(
          async () =>
            (await navigator.serviceWorker.getRegistration())?.active?.state === "activated",
        ),
      {
        message:
          "no active service worker: an offline start needs a release build, such as a preview",
        timeout: Waits.keepRelease,
      },
    )
    .toBe(true);
  await page.context().setOffline(true);
};

/**
 * Waits until "Notizbuch-Schlüssel", opened from Profil, lists "Dieses Gerät": a renewal elsewhere
 * seals only to the devices the server lists. A page load would end the tabs, which send this
 * device's key again after a lost try. Leaves the device on that screen.
 */
export const keyHeld = async (page: Page) => {
  await page.getByRole("link", { name: "Profil", exact: true }).click();
  await page.getByRole("button", { name: /^Notizbuch-Schlüssel/ }).click();
  await expect(page.getByText("Dieses Gerät", { exact: true })).toBeVisible();
};

/** Ends the app and starts it again without network. Answers the new start. */
export const restartOffline = async (page: Page): Promise<Page> => {
  await goOffline(page);
  const context = page.context();
  await page.close();
  const started = await context.newPage();
  await started.goto("/app/");

  return started;
};
