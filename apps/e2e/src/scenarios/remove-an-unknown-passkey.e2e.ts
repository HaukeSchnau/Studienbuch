/**
 * docs/product/scenarios/remove-an-unknown-passkey.md. Device B signs in with the card device A's
 * sign-up showed and adds a passkey on Chromium's virtual authenticator with PRF, as a thief who
 * holds the lost phone could. Each device is a browser context of its own.
 */
import { expect } from "playwright/test";
import { Homework } from "../homework/Homework.ts";
import { RunSchool } from "../school/RunSchool.ts";
import { Student } from "../student/Student.ts";

const before: Homework.Entry = {
  course: "Mathematik",
  title: "Vor dem Entfernen",
  description: "Steht unter dem alten Schlüssel",
};

const after: Homework.Entry = {
  course: "Mathematik",
  title: "Nach dem Entfernen",
  description: "Steht unter dem neuen Schlüssel",
};

RunSchool.test(
  "a passkey added on a removed device and ticked in the review step neither signs in nor opens the notebook",
  async ({ page: a, browser, baseURL, locale, timezoneId, school }) => {
    const card = await Student.signUp(a, school.code, "Mira");
    await Homework.add(a, before);

    const other = await browser.newContext({ baseURL, locale, timezoneId });
    const b = await other.newPage();
    await Student.signInWithCard(b, card, "Mira");
    await Student.withPasskeys(b);
    await Student.addPasskey(b);

    // The review step marks the passkey B linked, and a tick removes it with B.
    await a.goto("/app/notizbuch-schluessel");
    await a
      .getByRole("button", { name: /^(Chrome|Firefox|Safari|Anderes Gerät).* entfernen$/ })
      .click();
    await expect(a.getByRole("heading", { name: /^Auf dem .* verbunden$/ })).toBeVisible();
    await a.getByRole("checkbox", { name: "Passkey entfernen" }).click();
    await a.getByRole("button", { name: / und 1 weitere entfernen$/ }).click();
    await expect(a.getByRole("heading", { name: "Erledigt" })).toBeVisible();
    await a.goto("/app/");
    await Homework.add(a, after);

    await expect(b.getByText(/^Dieses Gerät wurde aus deinem Konto entfernt/)).toBeVisible();
    await b.goto("/app/");
    await b.getByRole("link", { name: "Anmelden" }).first().click();
    await b.getByRole("button", { name: "Mit Passkey anmelden" }).click();
    await expect(b.getByText(/^Diesen Passkey kennt Studienbuch nicht mehr/)).toBeVisible();

    await Student.signInWithCard(b, card, "Mira");

    for (const entry of [before, after]) {
      await expect(Homework.rows(b, entry)).toHaveCount(1);
    }

    await other.close();
  },
);
