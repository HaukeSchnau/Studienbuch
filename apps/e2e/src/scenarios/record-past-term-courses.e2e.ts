/**
 * docs/product/scenarios/record-past-term-courses.md, every evidence row. The student signs up with
 * the demo school's code, as only the demo school has a past school year: its Jahrgang 10 had
 * courses then. The test reads the demo school's rows and writes only its own notebook.
 */
import { Dev } from "@stu/api/Dev";
import { expect, type Page } from "playwright/test";
import { RunSchool } from "../school/RunSchool.ts";
import { Student } from "../student/Student.ts";

const missingText = "Noch keine Kurse in diesem Halbjahr";

const switchOf = (page: Page) => page.getByRole("radiogroup", { name: "Halbjahr" });

/** The Halbjahr pills, by name, in the order the switch shows them. */
const pills = (page: Page) => switchOf(page).getByRole("radio");

const pick = (page: Page, group: string, option: string) =>
  page.getByRole("radiogroup", { name: group }).getByRole("radio", { name: option }).click();

/** Takes a subject with one course on offer, whose sticker says its course too. */
const take = (page: Page, subject: string) =>
  page.getByRole("button", { name: new RegExp(`^${subject}, `) }).click();

/** The courses step of a past Halbjahr, from Jahrgang 10 on: class 10a and one elective. */
const enterCourses = async (page: Page, elective: "Kunst" | "Musik") => {
  await expect(
    page
      .getByRole("radiogroup", { name: "Jahrgang" })
      .getByRole("radio", { name: "10", exact: true }),
  ).toBeChecked();
  await pick(page, "Klasse", "10a");
  await take(page, elective);
  await page.getByRole("button", { name: "Speichern" }).click();
};

const courseRow = (page: Page, subject: string) => page.getByRole("button", { name: subject });

RunSchool.test("a past Halbjahr's courses go in, take grades and come out", async ({ page }) => {
  const card = await Student.createAccount(page, Dev.demoSchoolCode);
  await Student.confirmCard(page, card);
  await page.getByRole("textbox", { name: "Wie soll die App dich nennen?" }).fill("Ida");
  await Student.turnToLevel(page, 11);
  await page.getByRole("button", { name: "Weiter" }).click();

  for (const elective of ["Biologie", "Kunst"]) {
    await take(page, elective);
  }

  await page.getByRole("button", { name: "Fertig" }).click();
  await page.getByRole("button", { name: "Studienbuch öffnen" }).click();
  await expect(page.getByRole("heading", { name: "Moin, Ida!" })).toBeVisible();

  await page.getByRole("link", { name: "Noten" }).first().click();

  // This school year's Halbjahr and last year's two, which Jahrgang 10 had courses in.
  await expect(pills(page)).toHaveCount(3);
  // The part shows "10.1" and is named by the Halbjahr too, which the steps' heading takes.
  const first = (await pills(page).first().getAttribute("aria-label"))?.split(", ")[1];
  await pills(page).first().click();
  await expect(page.getByText(missingText)).toBeVisible();

  await page.getByRole("button", { name: "Kurse eintragen" }).click();
  await expect(page.getByRole("heading", { name: `Kurse im ${first ?? ""}` })).toBeVisible();
  await enterCourses(page, "Kunst");

  await expect(pills(page).first()).toBeChecked();
  await expect(courseRow(page, "Kunst")).toBeVisible();
  await expect(courseRow(page, "Mathematik")).toBeVisible();

  // A Klausur in Mathematik, on the Halbjahr's last day, which the sheet starts from.
  await courseRow(page, "Mathematik").click();
  await page.getByRole("button", { name: "Note eintragen" }).click();
  await pick(page, "Art der Note", "Klausur");
  await page.getByRole("slider", { name: "Note" }).press("2");
  await page.getByRole("button", { name: "Eintragen", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Klausur: 2,/ })).toBeVisible();
  await page.getByRole("button", { name: "Zurück" }).click();

  await page.getByRole("button", { name: "Kurse ändern" }).click();
  await enterCourses(page, "Musik");
  await expect(courseRow(page, "Musik")).toBeVisible();
  await expect(courseRow(page, "Kunst")).toBeHidden();

  await page.getByRole("button", { name: "Kurse ändern" }).click();
  await page.getByRole("button", { name: "Halbjahr entfernen" }).click();
  await page.getByRole("button", { name: "Entfernen", exact: true }).click();

  // The grade stays, under its course, until the student deletes it.
  await expect(courseRow(page, "Mathematik")).toBeVisible();
  await expect(page.getByText(missingText)).toBeHidden();

  await courseRow(page, "Mathematik").click();
  await page.getByRole("button", { name: /^Klausur: 2,/ }).click();
  await page.getByRole("button", { name: "Note löschen" }).click();
  await page.getByRole("button", { name: "Löschen", exact: true }).click();
  // The sheet goes with its grade, and doesn't stay to say that the grade is missing.
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByText("Diese Note gibt es nicht mehr")).toBeHidden();
  await expect(page.getByRole("button", { name: /^Klausur: 2,/ })).toBeHidden();
  await page.getByRole("button", { name: "Zurück" }).click();

  await expect(page.getByText(missingText)).toBeVisible();
  await expect(page.getByRole("button", { name: "Kurse eintragen" })).toBeVisible();
});
