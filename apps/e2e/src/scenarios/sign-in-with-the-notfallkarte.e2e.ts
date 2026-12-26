/**
 * docs/product/scenarios/sign-in-with-the-notfallkarte.md: "One entry signs in and unlocks", "Only
 * the read-back replaces", "A replaced card is refused", "Other devices are signed out", "The
 * device's key arrives" and "A busy server is waited out". Each device is a browser context of its
 * own.
 */
import { type BrowserContext, expect } from "playwright/test";
import { Device } from "../device/Device.ts";
import { Waits } from "../device/Waits.ts";
import { RunSchool } from "../school/RunSchool.ts";
import { Student } from "../student/Student.ts";

// The key device b sends after the card is lost on the way, every time, until the app starts again
// straight on "Geräte und Schlüssel", outside the tabs. From there it goes again.
RunSchool.test(
  "a key lost on the way after the card goes again from whatever screen the app starts on",
  async ({ page: a, browser, baseURL, locale, timezoneId, school }) => {
    const card = await Student.signUp(a, school.code, "Nele");
    const context = await browser.newContext({ baseURL, locale, timezoneId });
    const b = await context.newPage();
    const lost = await Device.loseKeySends(b);

    await Student.signInWithCard(b, card, "Nele");
    await expect.poll(lost).toBeGreaterThan(0);

    const started = await Device.restart(b, "/app/notizbuch-schluessel");
    await Device.keyListed(started);

    await context.close();
  },
);

// A server that waits for its disk gives up on calls, as srv-2 did on 25.12.2026. The app asks again
// by itself, then says so, and never that the notebook is locked, which nobody knows yet. The state
// comes first after the card, and the seal it opens takes the locks a hung write holds.
for (const call of ["Keys.state", "Keys.fetchSeals"]) {
  RunSchool.test(
    `a card opens the notebook once a busy server has time for ${call}`,
    async ({ page: a, browser, baseURL, locale, timezoneId, school }) => {
      const card = await Student.signUp(a, school.code, "Nele");
      const context = await browser.newContext({ baseURL, locale, timezoneId });
      const b = await context.newPage();
      const hasTime = await Device.busy(b, call);

      await Student.typeCard(b, card);
      await expect(b.getByText("Dein Notizbuch wird geöffnet.")).toBeVisible();
      const again = b.getByRole("button", { name: "Noch einmal versuchen" });
      await expect(again).toBeVisible({ timeout: Waits.patience });
      await expect(b.getByText("Unser Server hat gerade sehr viel zu tun")).toBeVisible();
      await expect(b.getByText("Dein Notizbuch ist gesperrt")).toBeHidden();

      hasTime();
      await again.click();
      await expect(b.getByRole("heading", { name: "Moin, Nele!" })).toBeVisible();
      await context.close();
    },
  );
}

RunSchool.test(
  "a new card replaces the old one only once the student typed it back",
  async ({ page: a, browser, baseURL, locale, timezoneId, school }) => {
    const contexts: Array<BrowserContext> = [];

    const device = async () => {
      const context = await browser.newContext({ baseURL, locale, timezoneId });
      contexts.push(context);

      return context.newPage();
    };

    const old = await Student.signUp(a, school.code, "Mila");
    const b = await device();
    await Student.signInWithCard(b, old, "Mila");

    // The student leaves the new card before typing it back: nothing changes.
    const left = await Student.newCard(b);
    await b.goto("/app/");
    await Student.cardRefused(await device(), left);
    await Student.signInWithCard(await device(), old, "Mila");

    // The next press makes another code, and its read-back makes that one count.
    const card = await Student.newCard(b);
    expect(card).not.toBe(left);
    await b.getByRole("button", { name: "Ich habe ihn gesichert" }).click();
    await Student.readBack(b, card);
    await expect(b.getByRole("button", { name: "Notfallkarte erstellen" })).toBeVisible();

    await a.reload();
    await expect(a.getByText("Du bist auf diesem Gerät abgemeldet")).toBeVisible();
    await Student.cardRefused(await device(), old);
    await Student.signInWithCard(await device(), card, "Mila");

    for (const context of contexts) await context.close();
  },
);
