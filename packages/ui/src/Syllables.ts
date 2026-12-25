/** Where a German word may break, for text that no platform hyphenates by itself. */
export * as Syllables from "./Syllables.ts";

/** Drawn as a hyphen where a line ends at it, and not at all elsewhere. */
export const softHyphen = "\u00AD";

/** A text as it was written, without the places it may break at. */
export const whole = (text: string) => text.replaceAll(softHyphen, "");

// With the accented and Cyrillic ones a student's name may have.
const vowel = "[aeiouyà-æè-ïò-öø-ýąęěőůűıаеёиоуыэюяіїє]";

/** Consonants that begin a syllable together: "Be-schreibung", and behind another one "Wiesen-grund". */
const together = `sch[lr]|(?<!${vowel})(?:pf[lr]|[bdfgpt]r|[bfgp]l|(?<!c)k[lr])`;

/** Between a vowel and the last consonant before the next one, as German breaks: "Wirt-schaft". */
const syllable = new RegExp(
  `(${vowel}\\p{L}*?)((?:${together}|sch|ch|ck|ph|th|(?!${vowel})\\p{L})(?=${vowel}))`,
  "giu",
);

/** The one word joined at a vowel that students read every day, which would be "Hau-saufgaben". */
const homework = /haus(?=auf)/giu;

/** An address, a link or a code, which a hyphen would change. */
const literal = /[@/_\d]|\.\p{L}/u;

/** A word with a soft hyphen between its syllables, unless it says itself where it breaks. */
export const ofWord = (word: string) =>
  word.includes(softHyphen) || literal.test(word)
    ? word
    : word.replace(homework, `$&${softHyphen}`).replace(syllable, `$1${softHyphen}$2`);

/** A text whose long words may break at their syllables. Shorter ones fit every line. */
export const ofText = (text: string) => text.replace(/\S*\p{L}{8}\S*/gu, ofWord);
