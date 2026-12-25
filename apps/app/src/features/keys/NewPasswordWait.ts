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

/** Words approved by the legal thread on 25.12.2026. `passkey` says whether the account has one. */
export const sentence = (
  purpose: Exclude<Purpose, "signs-in">,
  { until, now }: { readonly until: DateTime.Utc; readonly now: DateTime.Utc },
  passkey: boolean,
) => {
  const at = from(until, now);
  const sooner = passkey ? " Mit einem Passkey geht es sofort." : "";

  return {
    adds: `Dein Passwort ist neu. Zur Sicherheit kannst du damit erst ab ${at}, eine Notfallkarte oder einen Passkey anlegen. Dein Notizbuch bleibt hier offen.`,
    removes: `Dein Passwort ist neu, und deine anderen Geräte sind abgemeldet. Zur Sicherheit kannst du damit erst ab ${at}, Geräte, Passkeys oder die Notfallkarte entfernen.`,
    deletes: `Dein Passwort ist neu. Zur Sicherheit kannst du damit erst ab ${at}, dein Konto löschen.${sooner}`,
    address: `Dein Passwort ist neu. Zur Sicherheit kannst du damit erst ab ${at}, deine E-Mail-Adresse ändern oder entfernen.${sooner}`,
  }[purpose];
};
