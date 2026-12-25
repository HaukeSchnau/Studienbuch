/** A device's network and restarts. A device is one browser context; its pages are app starts. */
import { expect, type Page } from "playwright/test";
import { RunSchool } from "../school/RunSchool.ts";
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
 * Waits until "Geräte und Schlüssel", opened from Profil, says this device opens the notebook: a
 * renewal elsewhere seals only to the devices whose key the server holds. Leaves the device on that
 * screen, with the app still loaded.
 */
export const keyHeld = async (page: Page) => {
  await page.getByRole("link", { name: "Profil", exact: true }).click();
  await page.getByRole("button", { name: /^Geräte und Schlüssel/ }).click();
  await keyListed(page);
};

/** "Geräte und Schlüssel" on `page` lists this device with its key, which a device without one lacks. */
export const keyListed = (page: Page) =>
  expect(page.getByText("Dieses Gerät · öffnet dein Notizbuch", { exact: true })).toBeVisible();

/** "Entfernen" on each other device in "Geräte und Schlüssel", and the review step's last button. */
export const removeButtons = (page: Page) =>
  page.getByRole("button", { name: /^(Chrome|Firefox|Safari|Anderes Gerät).* entfernen$/ });

/**
 * Loses every key this app start sends (`Keys.addWrapper`) on the way, as a dropped connection
 * would, while the rest of its network works. A restart ends it. Answers how many it lost so far.
 */
export const loseKeySends = async (page: Page) => {
  let lost = 0;

  await page.route("**/api/rpc**", (route) => {
    if (!(route.request().postData() ?? "").includes('"tag":"Keys.addWrapper"')) {
      return route.fallback();
    }

    lost += 1;

    return route.abort("internetdisconnected");
  });

  return () => lost;
};

/**
 * Answers every `call` as a server does that gave up on a lock, while the rest reach it, until the
 * test runs what this answers.
 */
export const busy = async (page: Page, call: string) => {
  let waits = true;

  await page.route("**/api/rpc**", (route) => {
    const request = route.request().postData() ?? "";

    if (!waits || !request.includes(`"tag":"${call}"`)) return route.fallback();
    const id = /"id":(?<id>"?\d+"?)/u.exec(request)?.groups?.id ?? "0";

    return route.fulfill({
      contentType: "application/x-ndjson",
      body: `{"_tag":"Exit","requestId":${id},"exit":{"_tag":"Failure","cause":[{"_tag":"Fail","error":{"_tag":"Busy.TryAgain"}}]}}\n`,
    });
  });

  return () => {
    waits = false;
  };
};

/** Ends the app and starts it again at `path`, as a reload or a link would. Answers the new start. */
export const restart = async (page: Page, path: string): Promise<Page> => {
  const context = page.context();
  await page.close();
  const started = await context.newPage();
  await started.goto(path);

  return started;
};

/** Ends the app and starts it again without network. Answers the new start. */
export const restartOffline = async (page: Page): Promise<Page> => {
  await goOffline(page);

  return restart(page, "/app/");
};

/**
 * The session `page`'s device signs in with, from the first request it sends after a restart.
 * The device seals its token, so only its requests show it.
 */
export const session = async (page: Page) => {
  const sent = page.waitForRequest(
    async (request) => (await request.headerValue("authorization"))?.startsWith("Bearer ") === true,
  );

  await page.reload();
  const header = (await (await sent).headerValue("authorization")) ?? "";

  return header.slice("Bearer ".length);
};

/**
 * Waits until the server no longer has the key renewal of `page`'s account due, which a lock or a
 * removal made due and the device renews after its sign-in. No screen says so.
 */
export const keyRenewed = async (page: Page) => {
  const token = await session(page);
  const due = () => RunSchool.call(token, (client) => client["Keys.state"]());

  await expect.poll(async () => (await due()).renewal).toBe(false);
};
