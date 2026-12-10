/**
 * docs/product/scenarios/create-task-with-required-details.md: "Incomplete task data cannot be
 * saved", "The saved task appears in its course" and "Saved details are durable", the last after a
 * cold start without network. The run's school gives every student three courses.
 */
import { expect } from "playwright/test";
import { Homework } from "../homework/Homework.ts";
import { RunSchool } from "../school/RunSchool.ts";
import { Student } from "../student/Student.ts";

const entry: Homework.Entry = {
  course: "Englisch",
  title: "Vokabeln Unit 5",
  description: "Seite 210, die blauen Kästen",
};

RunSchool.test(
  "a task saves only complete and keeps its details offline",
  async ({ page, school }) => {
    await Student.signUp(page, school.code, "Mira");

    // Each field the form requires, left out in turn; the description stays empty throughout.
    const form = await Homework.open(page);
    const title = form.getByRole("textbox", { name: "Titel" });
    await title.fill(entry.title);
    await form.getByRole("radio", { name: entry.course }).click();
    await expect(Homework.save(form)).toBeDisabled();
    await Homework.pickDue(form);
    await expect(Homework.save(form)).toBeEnabled();
    await title.clear();
    await expect(Homework.save(form)).toBeDisabled();
    await form.getByRole("button", { name: "Abbrechen" }).click();

    const again = await Homework.open(page);
    await again.getByRole("textbox", { name: "Titel" }).fill(entry.title);
    await Homework.pickDue(again);
    await expect(Homework.save(again)).toBeDisabled();
    await again.getByRole("button", { name: "Abbrechen" }).click();

    const due = await Homework.add(page, entry);
    await expect(Homework.rows(page, entry)).toHaveCount(1);

    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.context().setOffline(true);
    await page.close();
    const relaunched = await page.context().newPage();
    await relaunched.goto("/app/");

    await Homework.rows(relaunched, entry).click();
    await expect(relaunched.getByRole("heading", { name: entry.title, level: 1 })).toBeVisible();

    // The overview stays mounted behind the page, hidden.
    for (const detail of [entry.description, entry.course, `Abgabe: ${due}`])
      await expect(relaunched.getByText(detail).filter({ visible: true })).toBeVisible();
  },
);
