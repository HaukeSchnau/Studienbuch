import { CivilTime, DateText } from "@stu/core";
import * as DateTime from "effect/DateTime";

import { Dates } from "../../ui/Dates.ts";

// Why "Kurz bestätigen" doesn't take a password that a reset set within the last day (`Keys.State`).

export * as NewPasswordWait from "./NewPasswordWait.ts";

/** What the student confirms for. Only `signs-in`, a session in place of an ended one, never waits. */
export type Purpose = "adds" | "removes" | "deletes" | "address" | "signs-in";

const minute = 60_000;

/** "morgen, 14:30 Uhr", rounded up, so the password counts at the minute it names, or past midnight. */
const from = (until: DateTime.Utc, now: DateTime.Utc) => {
  const at = DateTime.makeUnsafe(Math.ceil(DateTime.toEpochMillis(until) / minute) * minute);
  const days = CivilTime.daysUntil(Dates.date(now), Dates.date(at));
  // A device whose clock runs ahead may be past the minute already.
  const day = ["heute", "morgen"][Math.max(0, days)];

  return `${day ?? "übermorgen"}, ${DateText.time(Dates.timeOfDay(at))} Uhr`;
};

/** The account's ways in that confirm at once, whatever became of the password. */
export interface Sooner {
  readonly passkey: boolean;
  /** A Notfallkarte that signs in and that the student confirmed. */
  readonly card: boolean;
}

/** Words approved by the legal thread on 25.12.2026. */
export const sentence = (
  purpose: Exclude<Purpose, "signs-in">,
  { until, now }: { readonly until: DateTime.Utc; readonly now: DateTime.Utc },
  { passkey, card }: Sooner,
) => {
  const at = from(until, now);

  const by = [...(passkey ? ["einem Passkey"] : []), ...(card ? ["deiner Notfallkarte"] : [])];
  const sooner = by.length === 0 ? "" : ` Mit ${by.join(" oder ")} geht es sofort.`;

  return {
    adds: `Dein Passwort ist neu. Zur Sicherheit kannst du damit erst ab ${at}, eine Notfallkarte oder einen Passkey anlegen.${sooner} Dein Notizbuch bleibt hier offen.`,
    removes: `Dein Passwort ist neu, und deine anderen Geräte sind abgemeldet. Zur Sicherheit kannst du damit erst ab ${at}, Geräte, Passkeys oder die Notfallkarte entfernen.${sooner}`,
    deletes: `Dein Passwort ist neu. Zur Sicherheit kannst du damit erst ab ${at}, dein Konto löschen.${sooner}`,
    address: `Dein Passwort ist neu. Zur Sicherheit kannst du damit erst ab ${at}, deine E-Mail-Adresse ändern oder entfernen.${sooner}`,
  }[purpose];
};
