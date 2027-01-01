import { TextWidth } from "@stu/ui/TextWidth";
import { Tokens } from "@stu/ui/Tokens";

/** What a sticker's column keeps free on each side of its name. */
export const beside = Tokens.space.xs;

/** What stands below the stickers: the subjects' names, and the lines that may stand below those. */
interface Labels {
  readonly names: ReadonlyArray<string>;
  readonly notes: ReadonlyArray<string>;
}

/** The widest piece of `texts` that can't go on two lines, in points. */
const widest = (texts: ReadonlyArray<string>, weight: TextWidth.Weight, size: number) =>
  Math.max(
    0,
    ...texts
      .flatMap((text) => text.split(/(?<=[\s-])/u))
      .map((word) => TextWidth.width(word.trimEnd(), weight)),
  ) * size;

/**
 * How many stickers stand in a row of `room` points: three where every word fits whole, else two, as
 * at 320 points, and one below the other at the largest text.
 */
export const columns = ({ names, notes }: Labels, room: number, fontScale: number): number => {
  const word = Math.max(
    widest(names, "800", Tokens.type.subhead.size),
    widest(notes, "700", Tokens.type.footnote.size),
  );

  const needed = word * fontScale + 2 * beside;
  const fitting = [3, 2].find((each) => needed <= room / each) ?? 1;

  return Math.min(fitting, Math.max(1, names.length));
};
