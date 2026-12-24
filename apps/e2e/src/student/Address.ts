/**
 * A student's email address in Profil, and the mail a preview keeps instead of sending it. The app
 * reaches the screen through Profil, so each step starts there.
 */
import { expect, type Page } from "playwright/test";
import { RunSchool } from "../school/RunSchool.ts";

export * as Address from "./Address.ts";

const row = (page: Page) => page.getByRole("button", { name: /^E-Mail-Adresse/ });

/** Opens Profil, whose "E-Mail-Adresse" row then reads `detail`. */
export const shows = async (page: Page, detail: string) => {
  await page.goto("/app/profil");
  await expect(row(page)).toHaveText(`E-Mail-Adresse${detail}`);
};

/** What the row reads for an account without an address. */
export const none = "Keine. Hilft, wenn du dich einmal nicht anmelden kannst";

/** The newest mail to `email`, once `after` it went out. */
const mailTo = (email: string) =>
  RunSchool.asPersona((client) => client["Dev.lastMail"]({ to: email }));

/** The code in the newest mail to `email`. */
export const codeFor = async (email: string) => (await mailTo(email)).subject.slice(0, 6);

/** The subject of the newest mail to `email`. */
export const lastSubject = async (email: string) => (await mailTo(email)).subject;

/** "Code schicken" for `email`, from Profil, up to the step that waits for the code. */
export const request = async (page: Page, email: string) => {
  await page.goto("/app/profil");
  await row(page).click();
  await page.getByRole("textbox", { name: "E-Mail-Adresse" }).fill(email);
  await page.getByRole("button", { name: "Code schicken" }).click();
  await expect(page.getByRole("heading", { name: "Schau in dein Postfach" })).toBeVisible();
};

/** Types `code` and the new `password`, and presses "Bestätigen". */
export const confirm = async (page: Page, code: string, password: string) => {
  await page.getByRole("textbox", { name: "Code aus der E-Mail" }).fill(code);
  await page.getByLabel("Passwort", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Bestätigen" }).click();
};

/** "Entfernen", from Profil, and its question. */
export const remove = async (page: Page) => {
  await page.goto("/app/profil");
  await row(page).click();
  await page.getByRole("button", { name: "Entfernen" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Entfernen" }).click();
  await expect(page.getByRole("heading", { name: "E-Mail-Adresse hinzufügen" })).toBeVisible();
};

/** Types the address and `password` under "Anmelden" on a signed-out device. */
export const signIn = async (page: Page, email: string, password: string) => {
  await page.goto("/app/anmelden");
  await page.getByRole("textbox", { name: "E-Mail-Adresse" }).fill(email);
  await page.getByLabel("Passwort", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Anmelden", exact: true }).click();
};

/** "Passwort vergessen?" on a signed-out device: the code from the mail and a new `password`. */
export const resetPassword = async (page: Page, email: string, password: string) => {
  await page.goto("/app/passwort-vergessen");
  await page.getByRole("textbox", { name: "E-Mail-Adresse" }).fill(email);
  await page.getByRole("button", { name: "Code schicken" }).click();
  await expect(page.getByText(/^Falls ein Konto zu /)).toBeVisible();
  await page.getByRole("textbox", { name: "Code aus der E-Mail" }).fill(await codeFor(email));
  await page.getByLabel("Neues Passwort", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Passwort speichern" }).click();
};
