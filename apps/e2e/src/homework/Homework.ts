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

/** The line for what to do. */
export const line = (form: Locator) => form.getByRole("textbox", { name: "Was ist zu tun?" });

export const save = (form: Locator) => form.getByRole("button", { name: "Eintragen" });

/** "Verwerfen": drops what was entered and closes the form. */
export const drop = async (form: Locator) => {
  await form.getByRole("button", { name: "Verwerfen" }).click();
  await expect(form).toBeHidden();
};

/**
 * The 15th of next month in the form's picker, always a day it allows. Answers the day as the picker
 * names it, such as "Freitag, 15. Januar".
 */
export const pickDue = async (form: Locator): Promise<string> => {
  await form.getByRole("button", { name: /Datum wählen$/ }).click();
  await form.getByRole("button", { name: "Nächster Monat" }).click();
  const day = form.getByRole("button", { name: /, 15\.\s/ });
  const due = (await day.getAttribute("aria-label")) ?? "";
  await day.click();

  return due;
};

/** Enters `entry` with every field and saves it. Answers its due date, as `pickDue` does. */
export const add = async (page: Page, entry: Entry): Promise<string> => {
  const form = await open(page);
  await form.getByRole("radio", { name: entry.course }).click();
  await line(form).fill(entry.title);
  await form.getByRole("button", { name: "Mehr dazu" }).click();
  await form.getByRole("textbox", { name: "Mehr dazu" }).fill(entry.description);
  const due = await pickDue(form);
  await save(form).click();
  await expect(form).toBeHidden();

  return due;
};

/** The entry's rows on the overview, which shows every open homework. */
export const rows = (page: Page, entry: Entry) =>
  page.getByRole("button", { name: new RegExp(`^${entry.course}: ${entry.title}, `) });

/** Changes the description from the homework's own page, and saves it. */
export const describe = async (page: Page, description: string) => {
  await page.getByRole("button", { name: "Bearbeiten" }).click();
  const form = page.getByRole("dialog", { name: "Hausaufgabe bearbeiten" });
  await form.getByRole("textbox", { name: "Mehr dazu" }).fill(description);
  await form.getByRole("button", { name: "Speichern" }).click();
  await expect(form).toBeHidden();
};

/** Presses the bin on the homework's own page, and answers the button that says yes. */
export const askToDelete = async (page: Page): Promise<Locator> => {
  await page.getByRole("button", { name: "Hausaufgabe löschen" }).click();

  return page.getByRole("dialog").getByRole("button", { name: "Löschen", exact: true });
};
