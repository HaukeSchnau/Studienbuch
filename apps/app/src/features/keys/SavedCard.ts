import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { RecoveryCode } from "@stu/e2ee";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import type { PasswordManager } from "../../infra/password-manager/PasswordManager.ts";
import { NotebookKeys } from "./NotebookKeys.ts";

// The Notfallkarte as an entry in the password manager. It holds the card's own code, so it opens
// what the card opens, and a new card retires it with the card.

export * as SavedCard from "./SavedCard.ts";

/** What Apple's Passwords app shows as the entry's name. */
export const title = "Studienbuch-Notfallkarte";

/**
 * The entry's user name: "Notfallkarte vom 11.12.2026 (7D1E9A04)", the day it was saved and a tag
 * of the card. A password manager replaces an entry of the same name, so a save replaces no other
 * card, a sibling's or a newer one of the same account, unless two cards saved the same day share
 * the tag's 32 bits. Whoever sees the name learns those bits, which leaves 96 of the code's 128.
 */
export const user = (text: Redacted.Redacted, day: string) => {
  const tag = bytesToHex(sha256(utf8ToBytes(`studienbuch.card.name.v1:${Redacted.value(text)}`)));

  return `Notfallkarte vom ${day} (${tag.slice(0, 8).toUpperCase()})`;
};

/** The entry the student chose isn't the Notfallkarte asked for, or holds no Notfallkarte at all. */
export class Other extends Schema.TaggedError<Other, { readonly brand: unique symbol }>()(
  "SavedCard.Other",
  {},
) {}

const codeOf = (text: Redacted.Redacted) =>
  text.pipe(Redacted.value, RecoveryCode.parse, Result.getSuccess);

/** The card a chosen entry holds, as the card shows it, or `None` when it holds none. */
export const cardOf = (entry: PasswordManager.Entry) =>
  Option.map(codeOf(entry.password), RecoveryCode.text);

/** Whether a chosen entry holds the card `text`. */
export const holds = (entry: PasswordManager.Entry, text: Redacted.Redacted) =>
  Option.match(Option.all([codeOf(entry.password), codeOf(text)]), {
    onNone: () => false,
    onSome: ([saved, card]) => NotebookKeys.sameCard(saved, card),
  });
