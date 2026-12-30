/**
 * docs/product/scenarios/confirm-minor-absence-in-order.md, but the class teacher's row. Neither device
 * restarts, so this runs against a dev instance too.
 */
import { expect } from "playwright/test";
import { Absences } from "../absence/Absences.ts";
import { RunSchool } from "../school/RunSchool.ts";
import { Student } from "../student/Student.ts";

const german = "Lehrkraft für Deutsch";
const maths = "Lehrkraft für Mathematik";

RunSchool.test(
  "a parent and then each teacher sign an absence on its slip, and the second device shows it",
  async ({ page: a, browser, baseURL, locale, timezoneId }) => {
    const { code } = await RunSchool.create({ lessons: true });
    const card = await Student.signUp(a, code, "Jonas");
    const other = await browser.newContext({ baseURL, locale, timezoneId });
    const b = await other.newPage();
    await Student.signInWithCard(b, card, "Jonas");

    await Absences.add(a, { present: ["Englisch"] });
    await Absences.openSlip(a);
    await expect(Absences.pencils(a)).toHaveCount(1);
    await Absences.sign(a, "Eltern");

    await expect(Absences.pencils(a)).toHaveCount(2);
    await Absences.sign(a, german);
    await expect(Absences.pencils(a)).toHaveCount(1);
    await expect(Absences.stamp(a)).toHaveCount(0);

    await Absences.sign(a, maths);
    await expect(Absences.stamp(a)).toBeVisible();

    await Absences.openSlip(b);
    await expect(Absences.stamp(b)).toBeVisible();

    for (const whose of ["Eltern", german, maths]) {
      await expect(Absences.signature(b, whose)).toBeVisible();
    }

    // Without the parent's, neither teacher's counts, on both devices.
    await Absences.signature(b, "Eltern").click();
    await b.getByRole("button", { name: "Unterschrift der Eltern entfernen" }).click();
    await b.getByRole("dialog").getByRole("button", { name: "Entfernen" }).click();

    for (const device of [b, a]) {
      await expect(Absences.stamp(device)).toHaveCount(0);
      await expect(device.getByText(/^Diese Unterschrift zählt nicht mehr\./)).toHaveCount(2);
      await expect(Absences.pencils(device)).toHaveCount(1);
      await expect(Absences.pencil(device, "Eltern")).toBeVisible();
    }

    await other.close();
  },
);

RunSchool.test(
  "an absence deleted on another device says so to whoever is signing it",
  async ({ page: a, browser, baseURL, locale, timezoneId }) => {
    const { code } = await RunSchool.create({ lessons: true });
    const card = await Student.signUp(a, code, "Jonas");
    const other = await browser.newContext({ baseURL, locale, timezoneId });
    const b = await other.newPage();
    await Student.signInWithCard(b, card, "Jonas");

    await Absences.add(a, { present: ["Englisch"] });

    for (const device of [a, b]) await Absences.openSlip(device);

    await Absences.draw(a, "Eltern");
    await b.getByRole("button", { name: "Fehlzeit löschen" }).click();
    await b.getByRole("dialog").getByRole("button", { name: "Löschen" }).click();

    // The slip's page behind says the same.
    await expect(
      a.getByText("Diese Fehlzeit gibt es nicht mehr").filter({ visible: true }),
    ).toHaveCount(1);
    await expect(a.getByRole("button", { name: "Speichern" })).toHaveCount(0);

    // It says so after a reload too, when the page never saw the absence.
    await a.reload();
    await expect(
      a.getByText("Diese Fehlzeit gibt es nicht mehr").filter({ visible: true }),
    ).toHaveCount(1);

    await a.getByRole("button", { name: "Alle Fehlzeiten" }).filter({ visible: true }).click();
    await expect(a).toHaveURL(/\/fehlzeiten(\?|$)/);

    await other.close();
  },
);
