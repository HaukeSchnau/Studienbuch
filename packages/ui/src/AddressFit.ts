/**
 * How an email address stands on a line, as someone copies it by eye: a little smaller where that
 * keeps it whole, else in two lines behind the "@", and never broken within its name or its domain.
 */
export * as AddressFit from "./AddressFit.ts";

import { TextWidth } from "./TextWidth.ts";

export interface Frame {
  /** The size of the text, as large as the reader has it. */
  readonly size: number;
  /** The points of width a line has. */
  readonly room: number;
  /** What follows it without a space, such as "?", and stays on its last line. */
  readonly after?: string | undefined;
}

export interface Fitted {
  /** With a line's end behind the "@" where one line doesn't hold it. */
  readonly text: string;
  /** What the size is multiplied by. */
  readonly scale: number;
  /** Its lines hold it. Else a part is too long even alone, and breaks where it must. */
  readonly holds: boolean;
}

const smallest = 0.85;

export const fit = (
  address: string,
  weight: TextWidth.Weight,
  { size, room, after = "" }: Frame,
): Fitted => {
  const scaleFor = (text: string) =>
    Math.min(1, Math.floor((100 * room) / (TextWidth.width(text, weight) * size)) / 100);

  const whole = scaleFor(`${address}${after}`);

  if (whole >= smallest) return { text: address, scale: whole, holds: true };

  const parts = address.split(/(?<=@)/u);
  const each = Math.min(...`${address}${after}`.split(/(?<=@)/u).map(scaleFor));

  return {
    text: parts.join("\n"),
    scale: Math.max(smallest, each),
    holds: each >= smallest,
  };
};
