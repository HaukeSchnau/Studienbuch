/**
 * docs/product/scenarios/school-exit.md, through the `Dev` RPCs, on a school of the test's own: the
 * rows on ended codes, a refusal that names no exit, the window with its PDF row, and the last step
 * of a device that was offline while its account went, and of one that never learned of the exit.
 */
import { expect, type Page } from "playwright/test";
import { Device } from "../device/Device.ts";
import { Homework } from "../homework/Homework.ts";
import { Operator } from "../operator/Operator.ts";
import { RunSchool } from "../school/RunSchool.ts";
import { Student } from "../student/Student.ts";

/** Types `code` on "Moin!" and presses "Weiter". */
const redeem = async (page: Page, code: string) => {
  await page.goto("/app/");
  await page.getByRole("textbox", { name: "Zugangscode" }).fill(code);
  await page.getByRole("button", { name: "Weiter" }).click();
};

const entry = {
  course: "Deutsch",
  title: "Vor dem Ende",
  description: "Steht in der Datei",
};

const lastStep = (page: Page) =>
  page.getByRole("heading", { name: "Studienbuch ist an deiner Schule beendet." });

RunSchool.test(
  "once the exit is recorded the school's codes are refused as a revoked code is, a cancelled exit makes them work again, and a device offline on the deletion day saves its entries before it wipes itself",
  async ({ page: a, browser, baseURL, locale, timezoneId }) => {
    const school = await RunSchool.create();
    const card = await Student.signUp(a, school.code, "Ben");
    await Homework.add(a, entry);

    // Ben's tablet stays in a drawer from before the school gives notice until after its end.
    const drawer = await browser.newContext({ baseURL, locale, timezoneId });
    const b = await drawer.newPage();
    await Student.signInWithCard(b, card, "Ben");
    await expect(Homework.rows(b, entry)).toHaveCount(1);
    await drawer.setOffline(true);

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

    // The device learns the day, and is offline when it comes.
    await Operator.recordExit(school);
    await a.goto("/app/");
    await expect(
      a.getByText(/^Studienbuch ist an deiner Schule beendet\. Sichere deine Einträge jetzt/),
    ).toBeVisible();
    await Device.goOffline(a);
    await Operator.deleteSchool(school);
    await a.context().setOffline(false);
    await expect(lastStep(a)).toBeVisible();

    // Neither a restart without network nor another address leads past the step. The last one is what
    // the browser was left with, where a restored tab starts.
    const left = a.url();
    const again = await Device.restartOffline(a);
    await expect(lastStep(again)).toBeVisible();
    await again.goto("/app/hausaufgaben");
    await expect(lastStep(again)).toBeVisible();
    await again.goto(left);
    await expect(lastStep(again)).toBeVisible();
    await expect(Homework.rows(again, entry)).toHaveCount(0);

    const saved = again.waitForEvent("download");
    await again.getByRole("button", { name: "Einträge sichern" }).click();
    expect((await saved).suggestedFilename()).toMatch(/^Studienbuch-Eintraege-.*\.pdf$/);
    await again.getByRole("button", { name: "Weiter" }).click();
    await expect(again.getByRole("heading", { name: "Moin!", exact: true })).toBeVisible();
    await expect(
      again.getByText(/^Studienbuch ist an deiner Schule beendet, und dein Konto wurde gelöscht/),
    ).toBeVisible();

    await drawer.setOffline(false);
    await expect(lastStep(b)).toBeVisible();
    await b.getByRole("button", { name: "Weiter" }).click();
    // This device never saved its copy.
    await b.getByRole("button", { name: "Löschen", exact: true }).click();
    await expect(b.getByRole("heading", { name: "Moin!", exact: true })).toBeVisible();

    await other.close();
    await drawer.close();
  },
);
