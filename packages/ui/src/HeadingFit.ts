/**
 * How large a heading may get before its longest word no longer fits a line: text grows with the
 * reader's setting, and a word that then outgrows its line would break at any letter.
 */
export * as HeadingFit from "./HeadingFit.ts";

import { TextWidth } from "./TextWidth.ts";
import { Tokens } from "./Tokens.ts";

export interface Frame {
  /** The heading's size and line height at the usual text size. */
  readonly size: number;
  readonly line: number;
  /** The points of width a line has. */
  readonly room: number;
  /** How many times its usual size the reader's text is. */
  readonly fontScale: number;
}

export interface Fitted {
  /** The heading, with soft hyphens only in a word that is too long at the smallest size. */
  readonly text: string;
  readonly hyphenated: boolean;
  /** `undefined` where the heading fits as large as the reader wants it. */
  readonly size: { readonly points: number; readonly line: number } | undefined;
}

/** A heading stays this much larger than body text, up to the 200 % the app promises to follow. */
const overBody = 1.1;
const promised = 2;

const softHyphen = "\u00AD";

/** A line breaks at a space and after a hyphen, as in "Politik-Wirtschaft". */
const wordsOf = (text: string) => text.split(/[ \n]|(?<=-)/u);

// With the accented and Cyrillic ones a student's name may have.
const vowel = "[aeiouyà-æè-ïò-öø-ýąęěőůűıаеёиоуыэюяіїє]";

/** Between a vowel and the last consonant before the next one, as German breaks: "Wirt-schaft". */
const syllable = new RegExp(
  `(${vowel}\\p{L}*?)((?:sch|ch|ck|ph|th|(?!${vowel})\\p{L})(?=${vowel}))`,
  "giu",
);

const whole = (text: string) => text.replaceAll(softHyphen, "");

/** Words joined by a no-break space, as "25. Dezember", part where they `fit` no line together. */
const parted = (text: string, fits: (word: string) => boolean) =>
  text.replace(/[^ \n]+/gu, (word) => (fits(word) ? word : word.replaceAll("\u00A0", " ")));

/**
 * Shrinks the heading as far as its longest word needs, but never close to body text. A word may bring
 * soft hyphens where it reads best in two, as "Haus|aufgaben"; others break at a syllable.
 */
export const fit = (
  title: string,
  weight: TextWidth.Weight,
  { size, line, room, fontScale }: Frame,
): Fitted => {
  const wanted = size * fontScale;
  const written = parted(title, (word) => TextWidth.width(whole(word), weight) * wanted <= room);
  const text = whole(written);
  const smallest = Tokens.type.body.size * overBody * Math.min(fontScale, promised);
  const widest = Math.max(...wordsOf(text).map((word) => TextWidth.width(word, weight)));
  // Whole points, because Android rounds a font's size up to the next pixel.
  const points = Math.min(wanted, Math.max(smallest, Math.floor(room / widest)));
  const hyphenated = widest * points > room;

  return {
    text: hyphenated
      ? written.replace(/[^ \n-]+/gu, (word) => {
          if (TextWidth.width(whole(word), weight) * points <= room) return whole(word);

          return word.includes(softHyphen) ? word : word.replace(syllable, `$1${softHyphen}$2`);
        })
      : text,
    hyphenated,
    size: points < wanted ? { points, line: (line * points) / size } : undefined,
  };
};
