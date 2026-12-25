import { CivilTime, DateText } from "@stu/core";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

import { Dates } from "../../ui/Dates.ts";

// Why "Kurz bestätigen" doesn't take a password that a reset set within the last day, and what waits
// for "Kurz bestätigen" meanwhile (`Keys.State`).

export * as NewPasswordWait from "./NewPasswordWait.ts";

/**
 * What the student confirms for. `signs-in`, which only needs a new session, never waits, and
 * `renews` takes no password at all.
 */
export type Purpose = "adds" | "removes" | "deletes" | "address" | "signs-in" | "renews";

const minute = 60_000;

/** "morgen, 14:30 Uhr", rounded up, so the password counts at the minute it names, or past midnight. */
const from = (until: DateTime.Utc, today: CivilTime.PlainDate) => {
  const at = DateTime.makeUnsafe(Math.ceil(DateTime.toEpochMillis(until) / minute) * minute);
  const days = CivilTime.daysUntil(today, Dates.date(at));
  // A device whose clock runs ahead may be past the minute already.
  const day = ["heute", "morgen"][Math.max(0, days)];

  return `${day ?? "übermorgen"}, ${DateText.time(Dates.timeOfDay(at))} Uhr`;
};

/** Words approved by the legal thread on 25.12.2026. `passkey` says whether the account has one. */
export const sentence = (
  purpose: Exclude<Purpose, "signs-in" | "renews">,
  { until, now }: { readonly until: DateTime.Utc; readonly now: DateTime.Utc },
  passkey: boolean,
) => {
  const at = from(until, Dates.date(now));
  const sooner = passkey ? " Mit einem Passkey geht es sofort." : "";

  return {
    adds: `Dein Passwort ist neu. Zur Sicherheit kannst du damit erst ab ${at}, eine Notfallkarte oder einen Passkey anlegen. Dein Notizbuch bleibt hier offen.`,
    removes: `Dein Passwort ist neu, und deine anderen Geräte sind abgemeldet. Zur Sicherheit kannst du damit erst ab ${at}, Geräte, Passkeys oder die Notfallkarte entfernen.`,
    deletes: `Dein Passwort ist neu. Zur Sicherheit kannst du damit erst ab ${at}, dein Konto löschen.${sooner}`,
    address: `Dein Passwort ist neu. Zur Sicherheit kannst du damit erst ab ${at}, deine E-Mail-Adresse ändern oder entfernen.${sooner}`,
  }[purpose];
};

/**
 * Why new entries wait while the notebook's new key is due (`NotebookKeys.Reconciled`), `until` a
 * reset's day is over where there was one. Words approved by the legal thread on 25.12.2026.
 */
export const renewal = ({
  until,
  today,
  keeps,
}: {
  readonly until: Option.Option<DateTime.Utc>;
  readonly today: CivilTime.PlainDate;
  /** Whether this window still has the entries after a reload. */
  readonly keeps: boolean;
}) => {
  const [waits, ends] = Option.match(until, {
    onNone: () => [
      "Dein Notizbuch bekommt einen neuen Schlüssel. Deine neuen Einträge warten auf diesem Gerät, bis du kurz bestätigst, dass du es bist.",
      "",
    ],
    onSome: (at) => [
      "Dein Passwort ist neu. Deine neuen Einträge warten auf diesem Gerät, bis du mit deinem Passkey bestätigst, dass du es bist.",
      ` Sonst werden sie ab ${from(at, today)}, von selbst übertragen.`,
    ],
  });

  return keeps
    ? `${waits}${ends}`
    : `${waits} Mach das am besten gleich: In diesem Fenster bleiben sie nur, solange es offen ist und du es nicht neu lädst.`;
};
