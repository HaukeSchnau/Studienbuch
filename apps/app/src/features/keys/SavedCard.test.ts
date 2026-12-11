import { assert, it } from "@effect/vitest";
import { RecoveryCode } from "@stu/e2ee";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

import { SavedCard } from "./SavedCard.ts";

const card = (fill: number) => RecoveryCode.text(Redacted.make(new Uint8Array(16).fill(fill)));

const entry = (password: string) => ({
  user: "Notfallkarte vom 11.12.2026 (7D1E9A04)",
  password: Redacted.make(password),
});

// The list the student chooses from also holds their real password and older cards. Only this
// card's entry proves the save, and only a card fills a code field, so a password never shows.
it("takes only an entry that holds the card, in any spelling, and never a password", () => {
  const mine = card(1);
  const loosely = Redacted.value(mine).toLowerCase().replaceAll("-", " ");
  const password = "Sommerferien-2026!";

  assert.deepStrictEqual(
    [Redacted.value(mine), loosely, Redacted.value(card(2)), password].map((saved) =>
      SavedCard.holds(entry(saved), mine),
    ),
    [true, true, false, false],
  );

  assert.deepStrictEqual(
    [loosely, password].map((saved) => Option.map(SavedCard.cardOf(entry(saved)), Redacted.value)),
    [Option.some(Redacted.value(mine)), Option.none()],
  );
});
