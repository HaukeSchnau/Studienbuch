/**
 * docs/product/scenarios/create-task-with-required-details.md: "Incomplete task data cannot be
 * saved", "The saved task appears in its course" and "Saved details are durable", the last after a
 * cold start without network. The run's school gives every student three courses.
 */
import { expect } from "playwright/test";
import { Device } from "../device/Device.ts";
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
    const line = Homework.line(form);

    const savesNothing = async () => {
      await Homework.save(form).click();
      await expect(form).toBeVisible();
    };

    await line.fill(entry.title);
    await Homework.pickDue(form);
    await savesNothing();
    await form.getByRole("radio", { name: entry.course }).click();
    await line.clear();
    await savesNothing();
    // The empty line asks for the keyboard.
    await expect(line).toBeFocused();
    await line.fill(entry.title);
    await Homework.drop(form);

    const again = await Homework.open(page);
    await Homework.line(again).fill(entry.title);
    await again.getByRole("radio", { name: entry.course }).click();
    await Homework.save(again).click();
    await expect(again).toBeVisible();
    await Homework.drop(again);
    await expect(Homework.rows(page, entry)).toHaveCount(0);

    const due = await Homework.add(page, entry);
    await expect(Homework.rows(page, entry)).toHaveCount(1);

    const relaunched = await Device.restartOffline(page);

    await Homework.rows(relaunched, entry).click();
    await expect(relaunched.getByRole("heading", { name: entry.title, level: 1 })).toBeVisible();

    // The Übersicht stays mounted behind the page, hidden. In a wide window the list stands beside it,
    // whose row names the course and the day in one text.
    for (const detail of [entry.description, entry.course, due])
      await expect(
        relaunched.getByText(detail, { exact: true }).filter({ visible: true }),
      ).toBeVisible();

    await expect(
      relaunched.getByRole("img", { name: `${entry.course}, Abgabe: ${due}` }),
    ).toBeVisible();
  },
);
