/**
 * docs/product/scenarios/remove-a-lost-device.md. Device B signs in with the card device A's
 * sign-up showed. Each device is a browser context of its own, so B can go offline while A removes
 * it. B's app is loaded already, so it needs no service worker to stay open offline.
 */
import { expect } from "playwright/test";
import { RunSchool } from "../school/RunSchool.ts";
import { Student } from "../student/Student.ts";

RunSchool.test(
  "a device removed from another wipes itself when it comes back, and signs in again with the card",
  async ({ page: a, browser, baseURL, locale, timezoneId, school }) => {
    const card = await Student.signUp(a, school.code, "Mira");

    const other = await browser.newContext({ baseURL, locale, timezoneId });
    const b = await other.newPage();
    await Student.signInWithCard(b, card, "Mira");
    await other.setOffline(true);

    // Every device but this one is a button; this one is named "Dieses Gerät" below its name.
    await a.goto("/app/geraete");
    await expect(a.getByText(/^Dieses Gerät, angemeldet am /)).toBeVisible();
    const others = a.getByRole("button", { name: /^(Chrome|Firefox|Safari|Anderes Gerät)/ });
    await expect(others).toHaveCount(1);
    await others.click();
    await a.getByRole("button", { name: "Entfernen" }).click();
    await expect(others).toHaveCount(0);

    await expect(b.getByRole("heading", { name: "Moin, Mira!" })).toBeVisible();
    await other.setOffline(false);
    await expect(b.getByText(/^Dieses Gerät wurde auf einem anderen Gerät/)).toBeVisible();

    await Student.signInWithCard(b, card, "Mira");

    await other.close();
  },
);
