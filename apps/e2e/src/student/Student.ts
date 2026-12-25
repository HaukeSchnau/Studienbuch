/**
 * A student of the run's school, made the way a student makes one on the web: an access code, then
 * the Notfallkarte, without an email address or a passkey. Headless Chromium has no platform
 * authenticator, so the app offers the card, as it does on a public computer. `signUpByEmail` is the
 * other way, whose card opens the notebook but signs in nowhere.
 */
import { expect, type Page } from "playwright/test";
import { Mailbox } from "./Mailbox.ts";

export * as Student from "./Student.ts";

/** The card's 28 characters as the app shows them: seven groups of four, joined by dashes. */
export type Card = string;

/**
 * Redeems `code` and makes the account with "Notfallkarte erstellen", on a public computer when
 * `publicComputer`. Answers the card it shows.
 */
export const createAccount = async (
  page: Page,
  code: string,
  { publicComputer = false } = {},
): Promise<Card> => {
  await page.goto("/app/");
  await page.getByRole("textbox", { name: "Zugangscode" }).fill(code);
  await page.getByRole("button", { name: "Weiter" }).click();

  // The code's own step still stands there for a moment, with a choice of its own for the test accounts.
  await page.getByRole("heading", { name: /^(Dein Schlüssel|Konto anlegen)$/ }).waitFor();

  if (publicComputer) await page.getByRole("checkbox", { name: "Öffentlicher Computer" }).check();

  await page.getByRole("button", { name: "Notfallkarte erstellen" }).click();

  return shownCard(page);
};

/** The card "Deine Notfallkarte" shows, read from the label screen readers get. */
export const shownCard = async (page: Page): Promise<Card> => {
  await expect(page.getByRole("heading", { name: "Deine Notfallkarte" })).toBeVisible();
  const label = await page.getByLabel(/^Code: /).getAttribute("aria-label");

  return (label ?? "").slice("Code: ".length).split(", ").join("-");
};

/**
 * "PDF" picked, which the web offers, and "Ich habe ihn gesichert", then "Später" for
 * the passkey. "Einmal abtippen" follows.
 */
export const cardSaved = async (page: Page) => {
  await page.getByRole("radio", { name: "PDF" }).click();
  await page.getByRole("button", { name: "Ich habe ihn gesichert" }).click();
  await page.getByRole("button", { name: "Später" }).click();
};

/** `cardSaved`, and the card typed back once. */
export const confirmCard = async (page: Page, card: Card) => {
  await cardSaved(page);
  await readBack(page, card);
};

/**
 * A configured student who signed up with `email` and `password`, with a Notfallkarte that opens the
 * notebook and signs in nowhere (D60). Answers the card.
 */
export const signUpByEmail = async (
  page: Page,
  code: string,
  name: string,
  { email, password }: { readonly email: string; readonly password: string },
): Promise<Card> => {
  await page.goto("/app/");
  await page.getByRole("textbox", { name: "Zugangscode" }).fill(code);
  await page.getByRole("button", { name: "Weiter" }).click();
  await page.getByRole("link", { name: "Lieber mit E-Mail-Adresse" }).click();
  await page.getByRole("textbox", { name: "E-Mail-Adresse" }).fill(email);
  await page.getByLabel("Passwort", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Konto anlegen" }).click();
  await expect(page.getByText("Schau in dein Postfach")).toBeVisible();
  await page
    .getByRole("textbox", { name: "Code aus der E-Mail" })
    .fill(await Mailbox.codeFor(email));
  await page.getByRole("button", { name: "Bestätigen" }).click();
  await page.getByRole("button", { name: "Später" }).click();
  await page.getByRole("button", { name: "Notfallkarte erstellen" }).click();
  const card = await shownCard(page);
  await page.getByRole("button", { name: "Ich habe ihn aufgeschrieben" }).click();
  await firstStart(page, name);

  return card;
};

/** Types `typed` under "Einmal abtippen" and presses "Prüfen". */
export const readBack = async (page: Page, typed: string) => {
  await page.getByRole("textbox", { name: "Code von deiner Notfallkarte" }).fill(typed);
  await page.getByRole("button", { name: "Prüfen" }).click();
};

/** Turns the first start's dial "Jahrgang" to `level` with the arrow keys. */
export const turnToLevel = async (page: Page, level: number) => {
  const dial = page.getByRole("slider", { name: "Jahrgang" });
  await dial.press("Home");
  const first = Number(await dial.getAttribute("aria-valuenow"));

  for (let each = first; each < level; each++) await dial.press("ArrowRight");

  await expect(dial).toHaveAttribute("aria-valuenow", String(level));
};

/** The first start: the name, then every course the run's school offers, which it all requires. */
export const firstStart = async (page: Page, name: string) => {
  await page.getByRole("textbox", { name: "Wie soll die App dich nennen?" }).fill(name);
  await page.getByRole("button", { name: "Weiter" }).click();
  await page.getByRole("button", { name: "Fertig" }).click();
  await page.getByRole("button", { name: "Studienbuch öffnen" }).click();
  await expect(page.getByRole("heading", { name: `Moin, ${name}!` })).toBeVisible();
};

/** A configured student on `page`'s device: an account, its card confirmed, the first start done. */
export const signUp = async (page: Page, code: string, name: string): Promise<Card> => {
  const card = await createAccount(page, code);
  await confirmCard(page, card);
  await firstStart(page, name);

  return card;
};

/** Signs in as `signUpByEmail` signed up, which leaves the notebook locked. */
export const signInByEmail = async (
  page: Page,
  { email, password }: { readonly email: string; readonly password: string },
) => {
  await page.goto("/app/anmelden");
  await page.getByRole("radio", { name: "E-Mail" }).click();
  await page.getByRole("textbox", { name: "E-Mail-Adresse" }).fill(email);
  await page.getByLabel("Passwort", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Anmelden", exact: true }).click();
};

/** Opens the locked notebook of a signed-in device with `card`, from the notice above the tabs. */
export const unlockWithCard = async (page: Page, card: Card) => {
  await page.getByRole("button", { name: "Entsperren" }).click();
  await page.getByRole("button", { name: "Mit Notfallkarte" }).click();
  await page.getByRole("textbox", { name: "Code von deiner Notfallkarte" }).fill(card);
  await page.getByRole("button", { name: "Öffnen" }).click();
};

/**
 * Types `card` with "Notfallkarte" picked under "Willkommen zurück!" on a signed-out device, from
 * "Moin!" or from the notice of a device whose session ended, which offers "Anmelden" as a button.
 */
export const typeCard = async (page: Page, card: Card) => {
  await page.goto("/app/");
  const signIn = page.getByRole("link", { name: "Anmelden" });
  await signIn
    .or(page.getByRole("button", { name: "Anmelden" }))
    .first()
    .click();
  await page.getByRole("radio", { name: "Notfallkarte" }).click();
  await page.getByRole("textbox", { name: "Code von deiner Notfallkarte" }).fill(card);
  await page.getByRole("button", { name: "Anmelden", exact: true }).click();
};

/** The Notfallkarte signs in on a signed-out device, which also opens the notebook. */
export const signInWithCard = async (page: Page, card: Card, name: string) => {
  await typeCard(page, card);
  await expect(page.getByRole("heading", { name: `Moin, ${name}!` })).toBeVisible();
};

/** `card` signs in to no account on a signed-out device. */
export const cardRefused = async (page: Page, card: Card) => {
  await typeCard(page, card);
  await expect(page.getByText("Mit dieser Karte kannst du dich nicht anmelden")).toBeVisible();
};

/** "Notfallkarte erstellen" on "Geräte und Schlüssel", within a fresh sign-in. Answers the new card. */
export const newCard = async (page: Page): Promise<Card> => {
  await page.goto("/app/notizbuch-schluessel");
  await page.getByRole("button", { name: "Notfallkarte erstellen" }).click();

  return shownCard(page);
};

/**
 * Gives `page`'s browser an authenticator with the PRF extension, as a phone's password manager
 * is, so passkeys sign in and open the notebook there (Chromium's virtual authenticator).
 */
export const withPasskeys = async (page: Page) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");

  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
      hasPrf: true,
    },
  });
};

/** "Passkey hinzufügen" on "Geräte und Schlüssel", within a fresh sign-in, on a `withPasskeys` page. */
export const addPasskey = async (page: Page) => {
  await page.goto("/app/notizbuch-schluessel");
  await page.getByRole("button", { name: "Passkey hinzufügen" }).click();
  await expect(
    page.getByText("Passkey gespeichert. Er meldet dich an und öffnet dein Notizbuch."),
  ).toBeVisible();
};
