/** Fehlzeiten as a student notes them and hands them around to be signed, each on its slip. */
import { expect, type Page } from "playwright/test";

export * as Absences from "./Absences.ts";

/** Notes the day the sheet offers, without the lessons of `present`. */
export const add = async (page: Page, { present }: { readonly present: ReadonlyArray<string> }) => {
  await page.getByRole("button", { name: "Fehlzeit eintragen" }).click();
  const sheet = page.getByRole("dialog", { name: "Fehlzeit eintragen" });

  for (const subject of present) {
    await sheet.getByRole("checkbox", { name: `${subject}, 1 Stunde` }).click();
  }

  await sheet.getByRole("button", { name: "Eintragen" }).click();
  await expect(sheet).toBeHidden();
};

/** Opens the slip of the one absence of the Halbjahr from its day, on which the Halbjahr opens. */
export const openSlip = async (page: Page) => {
  await page.goto("/app/fehlzeiten?ansicht=halbjahr");
  await page.getByRole("button", { name: /^\d+\. \S+, .*(fehlen|fehlt|Entschuldigt)\.$/ }).click();
  await expect(page).toHaveURL(/\/unterschriften$/);
};

/** The pencil on the line of `whose`, "Eltern" or "Lehrkraft für Deutsch". */
export const pencil = (page: Page, whose: string) =>
  page.getByRole("button", { name: `Unterschreiben lassen: ${whose}`, exact: true });

/** Every pencil on the slip. */
export const pencils = (page: Page) =>
  page.getByRole("button", { name: /^Unterschreiben lassen: / });

/** The signature of `whose` on its line, with its day. A tap offers "Entfernen". */
export const signature = (page: Page, whose: string) =>
  page.getByRole("button", { name: `Unterschrift der ${whose}, ` });

/** Every signature on the slip. */
export const signatures = (page: Page) => page.getByRole("button", { name: /^Unterschrift der / });

/** The stamp of a slip that everyone has signed. The covered pages have the word in a legend. */
export const stamp = (page: Page) =>
  page.getByText("entschuldigt", { exact: true }).filter({ visible: true });

/** Somebody taps their pencil and draws on the slip. "Speichern" waits for them. */
export const draw = async (page: Page, whose: string) => {
  await pencil(page, whose).click();
  await expect(page.getByRole("heading", { name: `Unterschrift der ${whose}` })).toBeVisible();
  // Whoever signs sees nobody else's signature.
  await expect(signatures(page).filter({ visible: true })).toHaveCount(0);

  const field = page.getByRole("img", { name: "Feld zum Unterschreiben, noch leer" });
  const save = page.getByRole("button", { name: "Speichern" });
  await expect(save).toBeDisabled();

  const box = await field.evaluate((pad) => {
    const { x, y, width, height } = pad.getBoundingClientRect();

    return { x, y, width, height };
  });

  const to = (x: number, y: number) =>
    page.mouse.move(box.x + x * box.width, box.y + y * box.height, { steps: 6 });

  await to(0.2, 0.7);
  await page.mouse.down();
  await to(0.35, 0.2);
  await to(0.5, 0.75);
  await to(0.7, 0.4);
  await page.mouse.up();
  await expect(save).toBeEnabled();
};

/** Somebody signs, and the slip has their signature. */
export const sign = async (page: Page, whose: string) => {
  await draw(page, whose);
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(signature(page, whose)).toBeVisible();
};
