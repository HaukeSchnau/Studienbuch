/**
 * docs/product/scenarios/add-an-email-address-later.md: the rows on confirming, the restart, the
 * wrong code, the login, the card, the removal and the card it replaces. The others need a sign-in older than ten minutes
 * or a minute's wait between two codes, so tests in the app and the server check them. Each device is
 * a browser context of its own.
 */
import { type BrowserContext, expect } from "playwright/test";
import { Device } from "../device/Device.ts";
import { RunSchool } from "../school/RunSchool.ts";
import { Address } from "../student/Address.ts";
import { Mailbox } from "../student/Mailbox.ts";
import { Student } from "../student/Student.ts";

const first = "mein-erstes-passwort";
const second = "mein-zweites-passwort";

RunSchool.test(
  "an address added later gets the student back into the account without the card, and never into the notebook",
  async ({ page: started, browser, baseURL, locale, timezoneId, school }) => {
    const contexts: Array<BrowserContext> = [];

    const device = async () => {
      const context = await browser.newContext({ baseURL, locale, timezoneId });
      contexts.push(context);

      return context.newPage();
    };

    // The run's own address, so no other run's cooldown holds its code back.
    const email = `ida-${school.id}@example.org`.toLowerCase();
    const card = await Student.signUp(started, school.code, "Ida");

    await Address.shows(started, Address.none);
    await Address.request(started, email);
    const code = await Mailbox.codeFor(email);

    // The browser drops the tab while the student reads the mail.
    await started.reload();
    const a = started;
    await expect(a.getByText(email)).toBeVisible();
    await Address.confirm(a, code === "000000" ? "000001" : "000000", first);
    await expect(a.getByText("Der Code stimmt nicht. Schau, ob es der neueste ist.")).toBeVisible();
    await Address.shows(a, "Wartet auf den Code");
    await a.getByRole("button", { name: /^E-Mail-Adresse/ }).click();
    await Address.confirm(a, code, first);
    await expect(a.getByRole("button", { name: "Ändern" })).toBeVisible();
    await Address.shows(a, email);

    // The card is lost: the address brings back the account, and the notebook stays locked.
    const b = await device();
    await Address.resetPassword(b, email, second);
    await expect(b.getByText("Dein Notizbuch ist gesperrt").first()).toBeVisible();

    // The card turns up. It still signs in and opens the notebook.
    const c = await device();
    await Student.signInWithCard(c, card, "Ida");
    await Device.keyRenewed(c);
    await Address.shows(c, email);
    await Address.remove(c);
    expect(await Mailbox.lastSubject(email)).toBe(
      "Deine E-Mail-Adresse bei Studienbuch wurde entfernt",
    );
    await Address.shows(c, Address.none);

    const d = await device();
    await Address.signIn(d, email, second);
    await expect(
      d.getByText(
        "E-Mail-Adresse oder Passwort stimmt nicht, oder du hast deine Adresse noch nicht bestätigt.",
      ),
    ).toBeVisible();
    await Student.signInWithCard(d, card, "Ida");

    for (const context of contexts) await context.close();
  },
);

RunSchool.test(
  "a student who signed up by email takes the address off and keeps a card that reaches account and notebook",
  async ({ page: a, browser, baseURL, locale, timezoneId, school }) => {
    const contexts: Array<BrowserContext> = [];

    const device = async () => {
      const context = await browser.newContext({ baseURL, locale, timezoneId });
      contexts.push(context);

      return context.newPage();
    };

    const email = `rosa-${school.id}@example.org`.toLowerCase();
    const old = await Student.signUpByEmail(a, school.code, "Rosa", { email, password: first });
    const b = await device();
    await Address.signIn(b, email, first);
    await expect(b.getByText("Dein Notizbuch ist gesperrt").first()).toBeVisible();

    // The student leaves before typing the new card back: the address stays, and the card waits.
    const left = await Address.removeWithNewCard(a);
    await Address.shows(a, email);

    const card = await Address.removeWithNewCard(a);
    expect(card).toBe(left);
    expect(card).not.toBe(old);
    await a.getByRole("button", { name: "Ich habe ihn gesichert" }).click();
    await Student.readBack(a, card);
    await expect(
      a.getByText(
        "Deine E-Mail-Adresse ist entfernt. Du meldest dich jetzt mit deiner Notfallkarte an.",
      ),
    ).toBeVisible();

    // The other device stays signed in, and only the new card leads anywhere from here.
    await b.reload();
    await expect(b.getByText("Dein Notizbuch ist gesperrt").first()).toBeVisible();
    await Student.signInWithCard(await device(), card, "Rosa");
    await Student.cardRefused(await device(), old);

    for (const context of contexts) await context.close();
  },
);
