/**
 * docs/product/scenarios/sign-up-without-an-email-address.md, on a computer without passkeys: "The
 * card makes the account", "The card survives a restart", "A typo or another card is caught" (the
 * typo), "The read-back signs in" and "A public computer starts".
 */
import { expect } from "playwright/test";
import { RunSchool } from "../school/RunSchool.ts";
import { Student } from "../student/Student.ts";

/** `card` with its last character swapped for another one the alphabet has. */
const typo = (card: Student.Card) => `${card.slice(0, -1)}${card.endsWith("2") ? "3" : "2"}`;

RunSchool.test(
  "the Notfallkarte makes the account and survives a reload",
  async ({ page, school }) => {
    const card = await Student.createAccount(page, school.code);
    expect(card).toMatch(/^([0-9A-Z]{4}-){6}[0-9A-Z]{4}$/);

    await page.reload();
    expect(await Student.shownCard(page)).toBe(card);

    await Student.cardSaved(page);
    await Student.readBack(page, typo(card));
    await expect(page.getByText("Da stimmt ein Zeichen nicht")).toBeVisible();

    await Student.readBack(page, card);
    await expect(
      page.getByRole("textbox", { name: "Wie soll die App dich nennen?" }),
    ).toBeVisible();
  },
);

RunSchool.test(
  "on a public computer the read-back leads to the first start",
  async ({ page, school }) => {
    const card = await Student.createAccount(page, school.code, { publicComputer: true });

    // A public computer offers neither the PDF nor a passkey.
    await page.getByRole("button", { name: "Ich habe ihn aufgeschrieben" }).click();
    await Student.readBack(page, card);
    await expect(
      page.getByRole("textbox", { name: "Wie soll die App dich nennen?" }),
    ).toBeVisible();
    await expect(page.getByText("Dein Notizbuch ist gesperrt")).toHaveCount(0);
  },
);
