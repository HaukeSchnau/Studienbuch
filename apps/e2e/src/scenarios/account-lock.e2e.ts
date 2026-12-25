/**
 * docs/product/scenarios/account-lock.md, through the `Dev` RPCs: the rows on signing out, kept
 * entries, the refusal, the account id, both unlock rows (the student has only a Notfallkarte, so
 * the card is the one way) and entries written during the lock.
 */
import { expect } from "playwright/test";
import { Device } from "../device/Device.ts";
import { Homework } from "../homework/Homework.ts";
import { Operator } from "../operator/Operator.ts";
import { RunSchool } from "../school/RunSchool.ts";
import { Student } from "../student/Student.ts";

const before: Homework.Entry = {
  course: "Deutsch",
  title: "Vor der Sperre",
  description: "Bleibt auf jedem Gerät",
};

const during: Homework.Entry = {
  course: "Deutsch",
  title: "Während der Sperre",
  description: "Wartet auf dem Gerät, bis das Konto entsperrt ist",
};

const expired = /^Deine Anmeldung ist abgelaufen\. Deine Einträge bleiben auf diesem Gerät/;

const locked = /^Dein Konto ist gesperrt\. Wende dich an deine Schule\./;

const renewedElsewhere =
  /^Dein Notizbuch hat auf einem anderen Gerät einen neuen Schlüssel bekommen\./;

RunSchool.test(
  "the lock signs out every device at once, each keeps its entries and still takes new ones, and after the unlock what they wrote reaches every device",
  async ({ page: a, browser, baseURL, locale, timezoneId, school }) => {
    const card = await Student.signUp(a, school.code, "Lia");
    await Homework.add(a, before);
    const other = await browser.newContext({ baseURL, locale, timezoneId });
    const b = await other.newPage();
    await Student.signInWithCard(b, card, "Lia");

    const account = await Operator.lock(a);

    for (const device of [a, b]) {
      await expect(device.getByText(expired)).toBeVisible();
      await expect(Homework.rows(device, before)).toHaveCount(1);
    }

    // Profil answers without a session too: its rows ask the server nothing over and over.
    await a.getByRole("link", { name: "Profil", exact: true }).click();
    await a.getByRole("button", { name: /^Diagnose/ }).click();
    await expect(a.getByText(account, { exact: true })).toBeVisible();
    await a.goto("/app/");

    await Homework.add(a, during);
    await expect(Homework.rows(a, during)).toHaveCount(1);

    await Student.typeCard(a, card);
    await expect(a.getByText(locked)).toBeVisible();
    await a.getByRole("link", { name: "Konto-ID für deine Schule" }).click();
    await expect(a.getByText(account, { exact: true })).toBeVisible();

    // The student has only the card, so an unlock for a password changes nothing.
    expect(await Operator.unlock(account, "password")).toBe("Dev.NotItsWay");
    await Student.typeCard(a, card);
    await expect(a.getByText(locked)).toBeVisible();

    expect(await Operator.unlock(account, "card")).toBe("unlocked");
    await Student.signInWithCard(a, card, "Lia");
    // A renews the key the lock made due before B signs in, so B signs in behind that renewal.
    await Device.keyRenewed(a);

    expect(await Operator.unlock(account)).toBe("unlocked");
    await Student.signInWithCard(b, card, "Lia");

    for (const device of [a, b]) {
      await expect(Homework.rows(device, during)).toHaveCount(1);
    }

    // B held the key before the lock, and A renewed it first: the card B signed in with opened the
    // newest key, so B asks for no second unlock.
    await expect(b.getByRole("banner").getByText(renewedElsewhere)).toHaveCount(0);

    await other.close();
  },
);
