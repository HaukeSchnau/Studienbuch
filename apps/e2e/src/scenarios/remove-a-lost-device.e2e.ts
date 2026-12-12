/**
 * docs/product/scenarios/remove-a-lost-device.md. Devices B and C sign in with the card device A's
 * sign-up showed. Each device is a browser context of its own, so B and C can go offline while A
 * removes B. Their apps are loaded already, so they need no service worker to stay open offline.
 */
import { expect } from "playwright/test";
import { Device } from "../device/Device.ts";
import { Homework } from "../homework/Homework.ts";
import { RunSchool } from "../school/RunSchool.ts";
import { Student } from "../student/Student.ts";

const before: Homework.Entry = {
  course: "Mathematik",
  title: "Vor dem Entfernen",
  description: "Steht unter dem alten Schlüssel",
};

const meanwhile: Homework.Entry = {
  course: "Mathematik",
  title: "Offline geschrieben",
  description: "Wartet, bis das Gerät den neuen Schlüssel hat",
};

const after: Homework.Entry = {
  course: "Mathematik",
  title: "Nach dem Entfernen",
  description: "Steht unter dem neuen Schlüssel",
};

RunSchool.test(
  "a device removed from another wipes itself when it comes back, and its card reads the notebook from before and after",
  async ({ page: a, browser, baseURL, locale, timezoneId, school }) => {
    const card = await Student.signUp(a, school.code, "Mira");
    await Homework.add(a, before);

    const other = await browser.newContext({ baseURL, locale, timezoneId });
    const b = await other.newPage();
    await Student.signInWithCard(b, card, "Mira");
    // B links a passkey, which the removal drops without a tick, as no kept device made the link.
    await Student.withPasskeys(b);
    await Student.addPasskey(b);
    await b.goto("/app/");
    const third = await browser.newContext({ baseURL, locale, timezoneId });
    const c = await third.newPage();
    await Student.signInWithCard(c, card, "Mira");
    // C follows the renewal from its own seal, which needs its key on the server before it goes.
    await Device.keyHeld(c);
    await c.goto("/app/");
    await expect(Homework.rows(c, before)).toHaveCount(1);
    await other.setOffline(true);
    await third.setOffline(true);
    await Homework.add(c, meanwhile);

    // Every device but this one has "Entfernen"; this one says "Dieses Gerät" below its name.
    await a.goto("/app/notizbuch-schluessel");
    await expect(a.getByText(/^Dieses Gerät/)).toBeVisible();
    const removeDevice = /^(Chrome|Firefox|Safari|Anderes Gerät).* entfernen$/;
    const others = a.getByRole("button", { name: removeDevice });

    await expect(others).toHaveCount(2);
    // B signed in before C, and the list keeps that order after this device. The review step ticks
    // nothing, so B goes alone, and the notebook gets a new key in the same call.
    await others.first().click();
    await expect(
      a.getByText("Den bekommt nur, was du unten behältst.", { exact: false }),
    ).toBeVisible();
    await a.getByRole("button", { name: removeDevice }).click();
    await expect(a.getByRole("heading", { name: "Erledigt" })).toBeVisible();
    await expect(a.getByRole("heading", { name: "Passkey neu verbinden" })).toBeVisible();
    await a.getByRole("button", { name: "Fertig" }).click();
    await expect(others).toHaveCount(1);

    // The notebook got a new key, which the card opens along with the old one.
    await a.goto("/app/");
    await Homework.add(a, after);

    // C was offline during the renewal: it picks up the new key from its own seal and sends what
    // it wrote meanwhile.
    await third.setOffline(false);
    await expect(Homework.rows(c, after)).toHaveCount(1);
    await expect(Homework.rows(a, meanwhile)).toHaveCount(1);

    await expect(b.getByRole("heading", { name: "Moin, Mira!" })).toBeVisible();
    await other.setOffline(false);
    await expect(b.getByText(/^Dieses Gerät wurde aus deinem Konto entfernt/)).toBeVisible();

    await Student.signInWithCard(b, card, "Mira");

    for (const entry of [before, meanwhile, after]) {
      await expect(Homework.rows(b, entry)).toHaveCount(1);
    }

    await other.close();
    await third.close();
  },
);
