import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

import { Dates } from "../../ui/Dates.ts";
import { NewPasswordWait } from "./NewPasswordWait.ts";

const at = (iso: string) => DateTime.makeUnsafe(iso);

describe("NewPasswordWait", () => {
  it("names the minute the new password counts from, by Germany's calendar day", () => {
    const says = (until: string, now: string) =>
      /ab ([^,]+, \S+ Uhr),/u.exec(
        NewPasswordWait.sentence(
          "adds",
          { until: at(until), now: at(now) },
          { passkey: false, card: false },
        ),
      )?.[1];

    assert.deepStrictEqual(
      [
        says("2026-12-26T13:30:00Z", "2026-12-25T13:30:00Z"),
        // A server that still refuses at 14:30:20 is named 14:31.
        says("2026-12-26T13:30:20Z", "2026-12-25T13:30:20Z"),
        says("2026-12-26T13:30:00Z", "2026-12-26T07:00:00Z"),
        // The device's clock runs two minutes ahead of the server's, past midnight.
        says("2026-12-25T22:59:00Z", "2026-12-25T23:01:00Z"),
        // Rounded up over midnight, it is the day after tomorrow.
        says("2026-12-26T22:59:30Z", "2026-12-25T22:59:30Z"),
        // 00:15 in Germany is still the day before in UTC.
        says("2026-12-25T23:15:00Z", "2026-12-25T10:00:00Z"),
      ],
      [
        "morgen, 14:30 Uhr",
        "morgen, 14:31 Uhr",
        "heute, 14:30 Uhr",
        "heute, 23:59 Uhr",
        "übermorgen, 00:00 Uhr",
        "morgen, 00:15 Uhr",
      ],
    );
  });

  it("names the passkey and the card as the faster way only where the account has them", () => {
    const wait = { until: at("2026-12-26T13:30:00Z"), now: at("2026-12-25T13:30:00Z") };

    const says = (purpose: "adds" | "removes" | "deletes" | "address", ...has: Array<string>) =>
      NewPasswordWait.sentence(purpose, wait, {
        passkey: has.includes("passkey"),
        card: has.includes("card"),
      }).replace(/^.*ab morgen, 14:30 Uhr, /u, "");

    assert.deepStrictEqual(
      [
        says("deletes"),
        says("deletes", "passkey"),
        says("deletes", "card"),
        says("deletes", "passkey", "card"),
        says("address", "card"),
        says("removes", "passkey"),
        says("adds", "card"),
      ],
      [
        "dein Konto löschen.",
        "dein Konto löschen. Mit einem Passkey geht es sofort.",
        "dein Konto löschen. Mit deiner Notfallkarte geht es sofort.",
        "dein Konto löschen. Mit einem Passkey oder deiner Notfallkarte geht es sofort.",
        "deine E-Mail-Adresse ändern oder entfernen. Mit deiner Notfallkarte geht es sofort.",
        "Geräte, Passkeys oder die Notfallkarte entfernen. Mit einem Passkey geht es sofort.",
        "eine Notfallkarte oder einen Passkey anlegen. Mit deiner Notfallkarte geht es sofort. Dein Notizbuch bleibt hier offen.",
      ],
    );
  });

  // A window that keeps nothing may not promise that waiting is enough.
  it("says what ends the wait of new entries, and that a window without storage loses them", () => {
    const day = { today: Dates.date(at("2026-12-25T13:30:00Z")) };
    const until = Option.some(at("2026-12-26T13:30:00Z"));

    const now =
      "Mach das am besten gleich: In diesem Fenster bleiben sie nur, solange es offen ist und du es nicht neu lädst.";

    const passkey =
      "Dein Passwort ist neu. Deine neuen Einträge warten auf diesem Gerät, bis du mit deinem Passkey bestätigst, dass du es bist.";

    const anyWay =
      "Dein Notizbuch bekommt einen neuen Schlüssel. Deine neuen Einträge warten auf diesem Gerät, bis du kurz bestätigst, dass du es bist.";

    assert.deepStrictEqual(
      [until, Option.none()].flatMap((each) =>
        [true, false].map((keeps) => NewPasswordWait.renewal({ until: each, keeps, ...day })),
      ),
      [
        `${passkey} Sonst werden sie ab morgen, 14:30 Uhr, von selbst übertragen.`,
        `${passkey} ${now}`,
        anyWay,
        `${anyWay} ${now}`,
      ],
    );
  });
});
