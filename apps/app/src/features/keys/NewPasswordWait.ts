import { CivilTime, DateText } from "@stu/core";
import * as DateTime from "effect/DateTime";

import { Dates } from "../../ui/Dates.ts";

// Why "Kurz bestätigen" doesn't take a password that a reset set within the last day (`Keys.State`).

export * as NewPasswordWait from "./NewPasswordWait.ts";

/** What the student confirms for. Only a way in added or removed waits. */
export type Purpose = "adds" | "removes" | "other";

const minute = 60_000;

/** "morgen, 14:30 Uhr", rounded up, so the password counts at the minute it names, or past midnight. */
const from = (until: DateTime.Utc, now: DateTime.Utc) => {
  const at = DateTime.makeUnsafe(Math.ceil(DateTime.toEpochMillis(until) / minute) * minute);
  const days = CivilTime.daysUntil(Dates.date(now), Dates.date(at));
  // A device whose clock runs ahead may be past the minute already.
  const day = ["heute", "morgen"][Math.max(0, days)];

  return `${day ?? "übermorgen"}, ${DateText.time(Dates.timeOfDay(at))} Uhr`;
};

/** Words approved by the legal thread on 25.12.2026. */
export const sentence = (
  purpose: Exclude<Purpose, "other">,
  until: DateTime.Utc,
  now: DateTime.Utc,
) =>
  purpose === "adds"
    ? `Dein Passwort ist neu. Zur Sicherheit kannst du damit erst ab ${from(until, now)}, eine Notfallkarte oder einen Passkey anlegen. Dein Notizbuch bleibt hier offen.`
    : `Dein Passwort ist neu, und deine anderen Geräte sind abgemeldet. Zur Sicherheit kannst du damit erst ab ${from(until, now)}, Geräte, Passkeys oder die Notfallkarte entfernen.`;
