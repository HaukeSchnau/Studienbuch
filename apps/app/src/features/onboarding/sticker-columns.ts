import { TextWidth } from "@stu/ui/TextWidth";
import { Tokens } from "@stu/ui/Tokens";

/** What a sticker's column keeps free on each side of its name. */
export const beside = Tokens.space.xs;

/** The widest piece of a name that can't go on two lines, in points at the system's text size. */
const widest = (names: ReadonlyArray<string>, fontScale: number) =>
  Math.max(
    ...names
      .flatMap((name) => name.split(/(?<=[\s-])/u))
      .map((word) => TextWidth.width(word.trimEnd(), "800")),
  ) *
  Tokens.type.subhead.size *
  fontScale;

/**
 * How many stickers stand in a row of `room` points: three where every name fits whole, else two, as
 * at 320 points, and one below the other at the largest text.
 */
export const columns = (names: ReadonlyArray<string>, room: number, fontScale: number): number => {
  const needed = widest(names, fontScale) + 2 * beside;
  const fitting = [3, 2].find((each) => needed <= room / each) ?? 1;

  return Math.min(fitting, Math.max(1, names.length));
};
