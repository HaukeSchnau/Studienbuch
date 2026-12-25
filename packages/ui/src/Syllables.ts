/** Where a German word may break, for text that no platform hyphenates by itself. */
export * as Syllables from "./Syllables.ts";

import * as Predicate from "effect/Predicate";
import type { ReactNode } from "react";

/** Drawn as a hyphen where a line ends at it, and not at all elsewhere. */
export const softHyphen = "\u00AD";

/** A text as it was written, without the places it may break at. */
export const whole = (text: string) => text.replaceAll(softHyphen, "");

// With the accented and Cyrillic ones a student's name may have.
const vowel = "[aeiouyà-æè-ïò-öø-ýąęěőůűıаеёиоуыэюяіїє]";

/**
 * Consonants that begin a syllable together: "Be-schreibung", and behind another one "Wiesen-grund".
 * Not where "sch" ends a word of its own, as in "Deutsch-note", "Englisch-note" and "Mensch-lichkeit".
 */
const together = `(?<!deut|men|wun|i)sch[lmnrw]|(?<!${vowel})(?:pf[lr]|[bdfgpt]r|[bfgp]l|(?<!c)k[lr])`;

/** Between a vowel and the last consonant before the next one, as German breaks: "Wirt-schaft". */
const syllable = new RegExp(
  `(${vowel}\\p{L}*?)((?:${together}|sch|ch|ck|ph|th|(?!${vowel})\\p{L})(?=${vowel}))`,
  "giu",
);

const prefix =
  "ab|an|auf|aus|be|bildschirm|durch|ein|ent|er|frei|ge|her|hin|mit|um|unter|ver|vor|wiederher|zu|über";

/**
 * Joints the letters don't show: a prefix before "st" and "sp", as "Ein-stellung" beside "Diens-tag",
 * but not "Best-note", "Erst-korrektur" or "Ges-tern", and "Haus-aufgaben".
 */
const joint = new RegExp(
  `(?<=^\\P{L}*(?:${prefix}))(?=st(?:r|${vowel})|sp(?:l|r|${vowel}))(?!ste(?:[mnrs]|ns|rn)?(?!\\p{L}))|(?<=haus)(?=auf)`,
  "giu",
);

/** An address, a link or a name made for machines, which a hyphen would change. */
const literal = /[@_]|:\/\/|\.\p{L}/u;

/** A word with a soft hyphen between its syllables, unless it says itself where it breaks. */
export const ofWord = (word: string) =>
  word.includes(softHyphen) || literal.test(word)
    ? word
    : word.replace(joint, softHyphen).replace(syllable, `$1${softHyphen}$2`);

/** A text whose long words may break at their syllables. Shorter ones fit every line. */
export const ofText = (text: string) => text.replace(/\S*\p{L}{8}\S*/gu, ofWord);

/** Whether words show an email address, which someone may copy by eye. */
export const haveAddress = (children: ReactNode) =>
  [children].flat().some((part) => Predicate.isString(part) && part.includes("@"));
