/**
 * How large a heading may get before its longest word no longer fits a line: text grows with the
 * reader's setting, and a word that then outgrows its line would break at any letter.
 */
export * as HeadingFit from "./HeadingFit.ts";

import { Syllables } from "./Syllables.ts";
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

/** What is no larger than body text, as a room or a homework's title, gives way by less than a sixth. */
const ofLabel = 0.85;

/** The smallest a text of `size` gets where the reader's text is `fontScale` times its size. */
export const smallest = (size: number, fontScale: number) => {
  const { size: body } = Tokens.type.body;

  return (size > body ? body * overBody : size * ofLabel) * Math.min(fontScale, promised);
};

/** A line breaks at a space and after a hyphen, as in "Politik-Wirtschaft". */
const wordsOf = (text: string) => text.split(/[ \n]|(?<=-)/u);

/** Words joined by a no-break space, as "25. Dezember", part where they `fit` no line together. */
const parted = (text: string, fits: (word: string) => boolean) =>
  text.replace(/[^ \n]+/gu, (word) => (fits(word) ? word : word.replaceAll("\u00A0", " ")));

/**
 * Shrinks the heading as far as its longest word needs, but never close to body text, and a label only
 * a little. A word may bring soft hyphens where it reads best in two, as "Haus|aufgaben"; others break
 * at a syllable.
 */
export const fit = (
  title: string,
  weight: TextWidth.Weight,
  { size, line, room, fontScale }: Frame,
): Fitted => {
  const wanted = size * fontScale;

  const written = parted(
    title,
    (word) => TextWidth.width(Syllables.whole(word), weight) * wanted <= room,
  );

  const text = Syllables.whole(written);
  const widest = Math.max(...wordsOf(text).map((word) => TextWidth.width(word, weight)));
  // Whole points, because Android rounds a font's size up to the next pixel.
  const points = Math.min(wanted, Math.max(smallest(size, fontScale), Math.floor(room / widest)));

  const hyphenated = widest * points > room;

  return {
    text: hyphenated
      ? written.replace(/[^ \n-]+/gu, (word) => {
          const plain = Syllables.whole(word);

          return TextWidth.width(plain, weight) * points <= room ? plain : Syllables.ofWord(word);
        })
      : text,
    hyphenated,
    size: points < wanted ? { points, line: (line * points) / size } : undefined,
  };
};
