/**
 * The mail to an account's address after its password changed, by "Passwort vergessen?" or while
 * signed in. Whoever didn't do it learns that someone knows their password or reads their mail. Its
 * text is the legal thread's (25.12.2026): no link, which a phishing mail could copy, and not the
 * school's name.
 */
import { Accounts } from "@stu/api/Accounts";
import { DateText, School } from "@stu/core";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { Mail } from "../infra/mail/Mail.ts";

export * as PasswordNotice from "./PasswordNotice.ts";

/** The notice to `to` of a change at `millis`. */
export const mail = (to: string, millis: number): Mail.Message => {
  const { date, time } = School.now(undefined, millis);

  return {
    to,
    subject: "Dein Passwort wurde geändert",
    text: [
      `Das Passwort deines Studienbuch-Kontos wurde am ${date.day}. ${DateText.month(date)} um ${DateText.time(time)} Uhr geändert. Alle Geräte außer dem, auf dem das geschah, sind abgemeldet.`,
      "",
      "Warst du das? Dann musst du nichts tun.",
      "",
      "Warst du das nicht? Dann kennt jemand dein Passwort oder kommt an dein E-Mail-Postfach.",
      "1. Ändere zuerst das Passwort deines Postfachs.",
      "2. Tipp dann in Studienbuch bei der Anmeldung auf „Passwort vergessen?“ und setz ein neues. Das meldet alle anderen Geräte ab.",
      "3. Schau in Studienbuch im Profil unter „Geräte und Schlüssel“ nach, ob du alles kennst.",
      "",
      "Hilfe bekommst du unter info@urbs.one.",
    ].join("\n"),
  };
};

/** Mails the account's address. The new password counts already, so a failure is only logged. */
export const send = Effect.fn("PasswordNotice.send")(
  function* (account: string) {
    const sql = yield* SqlClient.SqlClient;

    const [user] = yield* sql<{ readonly email: string }>`
    select email from auth_user where id = ${account}
  `;

    if (user === undefined || Accounts.isPlaceholder(user.email)) return;

    yield* (yield* Mail.Service).send(mail(user.email, yield* Clock.currentTimeMillis));
  },
  Effect.catchCause((cause) => Effect.logError("A new password's notice wasn't sent", cause)),
);
