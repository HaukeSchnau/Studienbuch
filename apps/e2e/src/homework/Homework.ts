/** Homework as a student enters and finds it, on the overview's "Hausaufgaben". */
import { expect, type Locator, type Page } from "playwright/test";

export * as Homework from "./Homework.ts";

export interface Entry {
  readonly course: string;
  readonly title: string;
  readonly description: string;
}

/** "Hausaufgabe hinzufügen": the form, empty. */
export const open = async (page: Page): Promise<Locator> => {
  await page.getByRole("button", { name: "Hausaufgabe hinzufügen" }).click();

  return page.getByRole("dialog", { name: "Hausaufgabe hinzufügen" });
};

export const save = (form: Locator) => form.getByRole("button", { name: "Speichern" });

/**
 * The 15th of next month in the form's picker, always a day it allows. Answers the day as the picker
 * names it, such as "Freitag, 15. Januar".
 */
export const pickDue = async (form: Locator): Promise<string> => {
  await form.getByRole("button", { name: "Datum wählen, Abgabetermin" }).click();
  await form.getByRole("button", { name: "Nächster Monat" }).click();
  const day = form.getByRole("button", { name: /, 15\. / });
  const due = (await day.getAttribute("aria-label")) ?? "";
  await day.click();

  return due;
};

/** Enters `entry` with every field and saves it. Answers its due date, as `pickDue` does. */
export const add = async (page: Page, entry: Entry): Promise<string> => {
  const form = await open(page);
  await form.getByRole("radio", { name: entry.course }).click();
  await form.getByRole("textbox", { name: "Titel" }).fill(entry.title);
  await form.getByRole("textbox", { name: "Beschreibung" }).fill(entry.description);
  const due = await pickDue(form);
  await save(form).click();
  await expect(form).toBeHidden();

  return due;
};

/** The entry's rows on the overview, which shows every open homework. */
export const rows = (page: Page, entry: Entry) =>
  page.getByRole("button", { name: new RegExp(`^${entry.course}: ${entry.title}, `) });
