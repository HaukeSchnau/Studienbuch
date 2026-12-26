/**
 * docs/product/scenarios/use-one-tab-per-device.md, all but "A reload is no second tab", which
 * `TabOwner.browser.test.ts` checks.
 */
import { expect, type Page, test } from "playwright/test";

const elsewhere = (page: Page) =>
  page.getByText("Studienbuch ist in einem anderen Tab geöffnet.", { exact: true });

const app = (page: Page) => page.getByRole("textbox", { name: "Zugangscode" });

test("Studienbuch moves to a second tab, and back once that one is closed", async ({
  page,
  context,
}) => {
  await page.goto("/app/");
  await expect(app(page)).toBeVisible();

  const second = await context.newPage();
  await second.goto("/app/");
  await expect(elsewhere(second)).toBeVisible();

  await second.getByRole("button", { name: "Hier verwenden", exact: true }).click();
  await expect(app(second)).toBeVisible();
  await expect(elsewhere(page)).toBeVisible();

  await second.close();
  await page.reload();
  await expect(app(page)).toBeVisible();
});
