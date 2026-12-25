import { assert, it } from "@effect/vitest";
import { PasswordNotice } from "./PasswordNotice.ts";

it("dates a new password in Germany's time, and holds no link", () => {
  const { text } = PasswordNotice.mail("lena@example.org", Date.UTC(2026, 11, 25, 23, 5));

  assert.deepStrictEqual(
    {
      first: text.split(". ")[0],
      day: text.includes("am 26. Dezember um 00:05 Uhr geändert"),
      link: /https?:|www\./u.test(text),
    },
    { first: "Das Passwort deines Studienbuch-Kontos wurde am 26", day: true, link: false },
  );
});
