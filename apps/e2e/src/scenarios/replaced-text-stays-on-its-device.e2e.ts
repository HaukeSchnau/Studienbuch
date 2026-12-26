/**
 * docs/product/scenarios/replaced-text-stays-on-its-device.md. Neither device restarts, so this
 * runs against a dev instance too.
 */
import { expect, type Page } from "playwright/test";
import { Homework } from "../homework/Homework.ts";
import { RunSchool } from "../school/RunSchool.ts";
import { Student } from "../student/Student.ts";

const entry: Homework.Entry = {
  course: "Deutsch",
  title: "Aufsatz",
  description: "Einleitung",
};

const fromA = "Einleitung, dazu Quellen: Kapitel 3 und 4";
const fromB = "Einleitung bis Montag";

/** The card on the screen in front: the overview stays mounted behind it, with a card of its own. */
const cards = (page: Page) => page.getByRole("alert").filter({ hasText: "Beschreibung: Aufsatz" });

RunSchool.test(
  "a description replaced by another device's stays on a card there, and comes back from it",
  async ({ page: a, browser, baseURL, locale, timezoneId, school }) => {
    const card = await Student.signUp(a, school.code, "Jonas");
    const other = await browser.newContext({ baseURL, locale, timezoneId });
    const b = await other.newPage();
    await Student.signInWithCard(b, card, "Jonas");

    await Homework.add(a, entry);

    for (const device of [a, b]) await Homework.rows(device, entry).click();

    await other.setOffline(true);
    await Homework.describe(b, fromB);
    await Homework.describe(a, fromA);
    await other.setOffline(false);

    await expect(a.getByText(fromB)).toBeVisible();
    await expect(cards(b)).toContainText(fromA);
    await expect(cards(a)).toHaveCount(0);

    await cards(b).getByRole("button", { name: "Den anderen Text nehmen" }).click();

    await expect(a.getByText(fromA)).toBeVisible();
    await expect(b.getByText(fromA)).toBeVisible();
    await expect(cards(b)).toHaveCount(0);

    await other.close();
  },
);
