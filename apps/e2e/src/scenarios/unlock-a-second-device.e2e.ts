/**
 * docs/product/scenarios/unlock-a-second-device.md: "The card opens it" and "The app starts on the
 * Übersicht". Each device is a browser context of its own.
 */
import { expect } from "playwright/test";
import { RunSchool } from "../school/RunSchool.ts";
import { Student } from "../student/Student.ts";

RunSchool.test(
  "after the card unlocks a second device, the Übersicht greets the student",
  async ({ page: a, browser, baseURL, locale, timezoneId, school }) => {
    const login = { email: `${crypto.randomUUID()}@example.org`, password: "ein-langes-wort-77" };
    const card = await Student.signUpByEmail(a, school.code, "Nele", login);
    const context = await browser.newContext({ baseURL, locale, timezoneId });
    const b = await context.newPage();

    await Student.signInByEmail(b, login);
    await expect(b.getByText("Dein Notizbuch ist gesperrt.")).toBeVisible();
    await Student.unlockWithCard(b, card);

    await expect(b.getByRole("heading", { name: "Moin, Nele!" })).toBeVisible();
    // The tabs from before the card stay below the new ones, so the page can hold the notice twice.
    await expect(b.getByText("Dein Notizbuch ist gesperrt.").filter({ visible: true })).toHaveCount(
      0,
    );

    await context.close();
  },
);
