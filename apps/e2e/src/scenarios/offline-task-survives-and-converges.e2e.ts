/**
 * docs/product/scenarios/offline-task-survives-and-converges.md. Device B signs in with the card
 * that device A's sign-up showed (sign-in-with-the-notfallkarte.md, "One entry signs in and
 * unlocks"). Each device is a browser context of its own, so A can go offline while B stays online.
 */
import { expect, type Page } from "playwright/test";
import { Homework } from "../homework/Homework.ts";
import { RunSchool } from "../school/RunSchool.ts";
import { Student } from "../student/Student.ts";

/** The offline chip: "Offline", or "Offline, 1 Änderung wartet" while changes wait. */
const offline = (page: Page) => page.getByText(/^Offline(,|$)/);

const entry: Homework.Entry = {
  course: "Mathematik",
  title: "Aufgaben S. 42",
  description: "Nr. 1 bis 4, im Zug geschrieben",
};

RunSchool.test(
  "homework made offline reaches the other device once",
  async ({ page: a, browser, baseURL, locale, timezoneId, school }) => {
    const card = await Student.signUp(a, school.code, "Jonas");

    const other = await browser.newContext({ baseURL, locale, timezoneId });
    const b = await other.newPage();
    await Student.signInWithCard(b, card, "Jonas");

    // A release build's service worker keeps the app for an offline start; dev instances have none.
    await a.evaluate(() => navigator.serviceWorker.ready);
    await a.context().setOffline(true);
    await expect(offline(a)).toBeVisible();
    await Homework.add(a, entry);
    await expect(a.getByText("Offline, 1 Änderung wartet")).toBeVisible();
    await expect(Homework.rows(a, entry)).toHaveCount(1);

    // A cold start without network: the tab is gone, and a new one opens the app offline.
    await a.close();
    const relaunched = await a.context().newPage();
    await relaunched.goto("/app/");
    await expect(Homework.rows(relaunched, entry)).toHaveCount(1);
    await expect(Homework.rows(b, entry)).toHaveCount(0);

    await relaunched.context().setOffline(false);
    await expect(Homework.rows(b, entry)).toHaveCount(1);
    await expect(offline(relaunched)).toBeHidden();

    // A second round: both devices start again online, and still each shows the entry once.
    for (const device of [relaunched, b]) {
      await device.reload();
      await expect(Homework.rows(device, entry)).toHaveCount(1);
    }

    await other.close();
  },
);
