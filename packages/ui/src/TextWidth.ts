/**
 * How wide words are in Nunito, from the font's own advance widths, so a word can be fitted before
 * anything is drawn: the same on the phones, in a browser and in the landing page's prerendered
 * HTML, without a first frame at the wrong size. TextWidth.browser.test.ts in the app holds the
 * numbers against the font.
 */
export * as TextWidth from "./TextWidth.ts";

/** The weights the week's grid writes in. */
export type Weight = "700" | "800" | "900";

/** The characters measured, in the order of `advances`. */
export const glyphs =
  " !\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz" +
  "{|}~ÄÖÜäöüßàáâçèéêëíîñóôúŁłşč–…·’";

/** Each glyph's advance in thousandths of the font size. */
export const advances: Readonly<Record<Weight, ReadonlyArray<number>>> = {
  "700": [
    271, 248, 448, 600, 600, 945, 726, 243, 358, 358, 453, 600, 248, 434, 248, 313, 600, 600, 600,
    600, 600, 600, 600, 600, 600, 600, 248, 248, 600, 600, 600, 459, 950, 744, 688, 680, 762, 597,
    562, 736, 773, 282, 354, 665, 562, 868, 748, 785, 652, 785, 686, 631, 621, 738, 713, 1113, 672,
    618, 605, 354, 313, 354, 600, 500, 377, 547, 600, 472, 600, 542, 364, 604, 585, 255, 259, 536,
    319, 877, 585, 576, 600, 600, 392, 488, 384, 579, 527, 853, 546, 526, 474, 391, 288, 391, 600,
    744, 785, 738, 547, 576, 579, 653, 547, 547, 547, 472, 542, 542, 542, 542, 255, 255, 585, 576,
    576, 579, 562, 319, 488, 472, 500, 745, 248, 248,
  ],
  "800": [
    279, 260, 481, 600, 600, 954, 745, 256, 382, 382, 454, 600, 260, 440, 260, 331, 600, 600, 600,
    600, 600, 600, 600, 600, 600, 600, 260, 260, 600, 600, 600, 468, 952, 753, 695, 684, 774, 605,
    570, 742, 780, 297, 372, 688, 573, 876, 753, 796, 664, 796, 696, 641, 632, 743, 727, 1120, 685,
    631, 615, 377, 331, 377, 600, 500, 388, 557, 610, 478, 610, 549, 382, 615, 595, 268, 273, 558,
    333, 889, 595, 589, 610, 610, 412, 492, 404, 590, 534, 861, 559, 533, 480, 414, 302, 414, 600,
    753, 796, 743, 557, 589, 590, 676, 557, 557, 557, 478, 549, 549, 549, 549, 268, 268, 595, 589,
    589, 590, 573, 333, 492, 478, 500, 780, 260, 260,
  ],
  "900": [
    286, 272, 515, 600, 600, 964, 766, 269, 407, 407, 456, 600, 272, 445, 272, 349, 600, 600, 600,
    600, 600, 600, 600, 600, 600, 600, 272, 272, 600, 600, 600, 478, 954, 763, 702, 688, 786, 614,
    579, 747, 786, 312, 390, 712, 585, 884, 758, 807, 676, 807, 706, 651, 644, 748, 742, 1128, 698,
    645, 625, 401, 349, 401, 600, 500, 399, 568, 620, 484, 620, 555, 402, 626, 606, 281, 287, 580,
    348, 902, 606, 602, 620, 620, 434, 496, 426, 601, 542, 868, 572, 541, 487, 438, 316, 438, 600,
    763, 807, 748, 568, 602, 601, 700, 568, 568, 568, 484, 555, 555, 555, 555, 281, 281, 606, 602,
    602, 601, 585, 348, 496, 484, 500, 816, 272, 272,
  ],
};

/** The smallest a word gets before a shorter one takes its place. */
const smallest = 11;

// A glyph the table lacks counts nearly as wide as an "M", so its word shrinks early, not late.
const unknown = 900;

// The font moves some letters apart, as in "rt", which makes a word up to a hundredth wider.
const kerning = 1.01;

/**
 * The width of `text` at a font size of 1. A non-breaking space is as wide as any other, and a word
 * joiner takes no room.
 */
export const width = (text: string, weight: Weight) =>
  Array.from(text.replaceAll("\u00A0", " ").replaceAll("\u2060", "")).reduce(
    (sum, glyph) => sum + (advances[weight][glyphs.indexOf(glyph)] ?? unknown),
    0,
  ) *
  (kerning / 1000);

export interface Fitted {
  readonly text: string;
  readonly size: number;
}

/** How words are to fit: at `size` points at most, into `room` points of width. */
export interface Frame {
  readonly size: number;
  readonly room: number;
}

/** What a word can be written as. */
export interface Words {
  /** Longest first. */
  readonly texts: readonly [string, ...ReadonlyArray<string>];
  /** What is abbreviated where none of `texts` fits, the first of them unless given. */
  readonly word?: string;
  /** What stays behind an abbreviated word, such as "+". */
  readonly tail?: string;
}

/** The word with a full stop for its end, before a vowel as German abbreviates: "Zusätzl." */
const abbreviated = (
  { texts, word = texts[0], tail = "" }: Words,
  weight: Weight,
  room: number,
) => {
  const letters = Array.from(word);

  while (letters.length > 1 && width(`${letters.join("")}.${tail}`, weight) * smallest > room) {
    letters.pop();
  }

  // Not after a vowel, nor between the letters of "ch".
  return `${letters.join("").replace(/(?<=.)[^\p{L}\d]*[aeiouäöüc]*$/iu, "")}.${tail}`;
};

/**
 * The first of `texts`, longest first, that fits at `size` points or shrunk to no less than 11, and
 * the size it fits at. `undefined` when none does.
 */
export const fitting = (
  texts: ReadonlyArray<string>,
  weight: Weight,
  { size, room }: Frame,
): Fitted | undefined => {
  for (const text of texts) {
    const possible = Math.min(size, Math.floor((room / width(text, weight)) * 10) / 10);

    if (possible >= Math.min(size, smallest)) return { text, size: possible };
  }

  return undefined;
};

/** `fitting`, or the word abbreviated where none fits. No word is ever cut. */
export const fit = (words: Words, weight: Weight, frame: Frame): Fitted =>
  fitting(words.texts, weight, frame) ?? {
    text: abbreviated(words, weight, frame.room),
    size: smallest,
  };

/**
 * The size at which a text keeps its words whole, because the phones break one that is too wide at any
 * letter: `size`, or down to `least` where a word needs it. A word too wide even then, such as an
 * address, breaks and shrinks nothing.
 */
export const whole = (
  text: string,
  weight: Weight,
  { size, least, room }: Frame & { readonly least: number },
) => {
  const tightest = Math.min(size, Math.max(size * 0.6, least));

  const widths = text
    .split(/\s+|(?<=-)/u)
    .map((word) => width(word, weight))
    .filter((wide) => wide > 0 && wide * tightest <= room);

  return Math.min(size, ...widths.map((wide) => room / wide));
};

const softHyphen = "\u00AD";

/** `text` in lines no wider than `limit` font sizes, broken at spaces and soft hyphens. */
const broken = (text: string, weight: Weight, limit: number) => {
  const lines: Array<string> = [];
  let line = "";

  for (const part of text.split(/(?<=[ \u00AD])/u)) {
    const next = line + part;

    if (line !== "" && width(next.replaceAll(softHyphen, "").trimEnd(), weight) > limit) {
      lines.push(line);
      line = part;
    } else {
      line = next;
    }
  }

  return [...lines, line].map((each) =>
    each
      .trimEnd()
      .replace(/\u00AD$/u, "-")
      .replaceAll(softHyphen, ""),
  );
};

export interface Wrapped {
  readonly lines: ReadonlyArray<string>;
  readonly size: number;
}

interface Lines extends Frame {
  readonly most: number;
}

const wrapped = (text: string, weight: Weight, { size, room, most }: Lines): Wrapped => {
  for (let tried = size; tried > smallest; tried -= 1) {
    const lines = broken(text, weight, room / tried);

    if (lines.length <= most && lines.every((line) => width(line, weight) * tried <= room)) {
      return { lines, size: tried };
    }
  }

  const lines = broken(text, weight, room / smallest);

  const kept =
    lines.length <= most ? lines : [...lines.slice(0, most - 1), lines.slice(most - 1).join(" ")];

  return {
    lines: kept.map((line) => fit({ texts: [line] }, weight, { size: smallest, room }).text),
    size: smallest,
  };
};

/**
 * A title in at most `most` lines, as large as they allow, from `size` down to 11. Words joined by a
 * no-break space part where that makes it larger.
 */
export const wrap = (text: string, weight: Weight, frame: Lines): Wrapped => {
  const joined = wrapped(text, weight, frame);
  const parted = wrapped(text.replaceAll("\u00A0", " "), weight, frame);

  return parted.size > joined.size ? parted : joined;
};
