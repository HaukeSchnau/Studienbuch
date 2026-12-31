/**
 * How an email address stands on a line, as someone copies it by eye: a little smaller where that
 * keeps it whole, else in two lines behind the "@", and never broken within its name or its domain.
 */
export * as AddressFit from "./AddressFit.ts";

import { HeadingFit } from "./HeadingFit.ts";
import { TextWidth } from "./TextWidth.ts";

export interface Frame {
  /** The size of the text at the usual text size. */
  readonly size: number;
  /** How many times its usual size the reader's text is. */
  readonly fontScale: number;
  /** The points of width a line has. */
  readonly room: number;
  /** What follows it without a space, such as "?", and stays on its last line. */
  readonly after?: string | undefined;
}

export interface Fitted {
  /** The address, or its name with the "@" and its domain, each on a line. */
  readonly lines: ReadonlyArray<string>;
  /** What the size is multiplied by. */
  readonly scale: number;
}

const littleSmaller = 0.85;

export const fit = (
  address: string,
  weight: TextWidth.Weight,
  { size, fontScale, room, after = "" }: Frame,
): Fitted => {
  const wanted = size * fontScale;

  const scaleFor = (text: string) =>
    Math.min(1, Math.floor((100 * room) / (TextWidth.width(text, weight) * wanted)) / 100);

  const whole = scaleFor(`${address}${after}`);

  if (whole >= littleSmaller) return { lines: [address], scale: whole };

  // At large text it grows only until its longer part fills the line, as a heading does.
  const smallest = Math.min(littleSmaller, HeadingFit.smallest(size, fontScale) / wanted);
  const longer = Math.min(...parts(`${address}${after}`).map(scaleFor));

  return { lines: parts(address), scale: Math.max(smallest, longer) };
};

const parts = (address: string) => address.split(/(?<=@)/u);
