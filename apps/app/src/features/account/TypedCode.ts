import { Access } from "@stu/api/Access";
import { RecoveryCode } from "@stu/e2ee";

// What the code fields keep of what is typed or pasted into them: the school's access code in
// groups of four, the Notfallkarte's in seven of them, and the six digits from a mail.

export * as TypedCode from "./TypedCode.ts";

export interface Selection {
  readonly start: number;
  readonly end: number;
}

/**
 * An edit of the access code field, which held `previous` with `selection` before it and holds
 * `text` now: the code repaired and in groups, and the caret behind what was typed, pasted or
 * deleted. Blanks, hyphens and stray characters cost no room, so a whole code always fits.
 */
export const access = (previous: string, text: string, selection: Selection) => {
  const kept = previous.length - (selection.end - selection.start);
  const typedTo = Math.max(0, selection.start + text.length - kept);
  const before = Access.repair(text.slice(0, typedTo)).length;

  return {
    value: Access.format(Access.repair(text)),
    // A hyphen follows every fourth character but the last.
    caret: before + Math.max(0, Math.floor((before - 1) / 4)),
  };
};

/** How many digits a mailed code has, as the server makes them. */
export const codeLength = 6;

/** The code from a mail as typed: digits only and at most six, so "145 838" is "145838". */
export const mailed = (text: string) => text.replaceAll(/\D/gu, "").slice(0, codeLength);

/** The Notfallkarte's code has seven groups of four characters. */
const cardGroup = 4;

// Four in the first row, as on the card. What stands between two groups counts as one character.
const cardRows = (groups: ReadonlyArray<string>) => {
  const first = groups.slice(0, 4).join(" ");

  return groups.length > 4 ? `${first}\n${groups.slice(4).join(" ")}` : first;
};

const cardTemplate = cardRows(Array.from({ length: 7 }, () => "_".repeat(cardGroup)));

// What `RecoveryCode.parse` drops goes, and everything it reads stays as typed, so a field with this
// text opens exactly what the text would have opened.
const cardCharacters = (text: string) => {
  const trimmed = text.trim();

  const code = trimmed.toUpperCase().startsWith(RecoveryCode.qrPrefix)
    ? trimmed.slice(RecoveryCode.qrPrefix.length)
    : trimmed;

  return code
    .normalize("NFKC")
    .toUpperCase()
    .replaceAll(/[^\p{L}\p{N}]/gu, "");
};

/** A Notfallkarte's code in its groups, as the card shows them. */
export const cardShown = (code: string) => cardRows(cardCharacters(code).match(/.{1,4}/gu) ?? []);

/**
 * An edit of the Notfallkarte's field, as `access` of the school's code. Characters past the card's
 * 28 stay, because leaving them out would hide a mistake that the check names.
 */
export const card = (previous: string, text: string, selection: Selection) => {
  const kept = previous.length - (selection.end - selection.start);
  const typedTo = Math.max(0, selection.start + text.length - kept);
  const before = cardCharacters(text.slice(0, typedTo)).length;

  return {
    value: cardShown(text),
    caret: before + Math.max(0, Math.floor((before - 1) / cardGroup)),
  };
};

/** The lines for the characters still missing behind `shown`. */
export const cardMissing = (shown: string) => cardTemplate.slice(shown.length);
