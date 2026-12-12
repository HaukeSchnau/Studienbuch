/**
 * docs/product/scenarios/school-exit.md, through the `Dev` RPCs, on a school of the test's own: the
 * rows on ended codes, a refusal that names no exit, the window with its PDF row, and a deleted
 * account's device.
 */
import { expect, type Page } from "playwright/test";
import { Operator } from "../operator/Operator.ts";
import { RunSchool } from "../school/RunSchool.ts";
import { Student } from "../student/Student.ts";

/** Types `code` on "Willkommen!" and presses "Weiter". */
const redeem = async (page: Page, code: string) => {
  await page.goto("/app/");
  await page.getByRole("textbox", { name: "Zugangscode" }).fill(code);
  await page.getByRole("button", { name: "Weiter" }).click();
};

RunSchool.test(
  "once the exit is recorded the school's codes are refused as a revoked code is, a cancelled exit makes them work again, and on the deletion day the device shows Willkommen!",
  async ({ page: a, browser, baseURL, locale, timezoneId }) => {
    const school = await RunSchool.create();
    await Student.signUp(a, school.code, "Ben");

    await Operator.recordExit(school);

    await a.reload();
    await expect(a.getByRole("heading", { name: "Moin, Ben!" })).toBeVisible();
    await a.getByRole("link", { name: "Profil", exact: true }).click();
    await expect(a.getByRole("button", { name: /^Einträge sichern/ })).toBeVisible();

    const other = await browser.newContext({ baseURL, locale, timezoneId });
    const c = await other.newPage();
    await redeem(c, school.code);
    await expect(
      c.getByText(
        "Dieser Zugangscode passt nicht. Er ist unbekannt, abgelaufen oder schon eingelöst.",
      ),
    ).toBeVisible();

    await Operator.cancelExit(school);
    await redeem(c, school.code);
    await expect(c.getByRole("heading", { name: "Konto anlegen" })).toBeVisible();

    await Operator.recordExit(school);
    await Operator.deleteSchool(school);
    await expect(a.getByRole("heading", { name: "Willkommen!" })).toBeVisible();

    await other.close();
  },
);
