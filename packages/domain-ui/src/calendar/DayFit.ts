/** How large a calendar's days may get before they no longer fit the column they stand in. */
export * as DayFit from "./DayFit.ts";

import { TextWidth } from "@stu/ui/TextWidth";
import { Tokens } from "@stu/ui/Tokens";

/** All of Nunito's figures are equally wide, in every weight. */
const widest = "30";

/**
 * `maxFontSizeMultiplier` for words of `size` points that share a row of columns, so each stays on its
 * line. `air` are the points between the widest word and the edges of its column, both together.
 */
export const growth = (
  words: ReadonlyArray<string>,
  weight: TextWidth.Weight,
  {
    size,
    column,
    air = 2,
  }: { readonly size: number; readonly column: number; readonly air?: number },
) =>
  Math.max(
    1,
    (column - air) / (size * Math.max(...words.map((word) => TextWidth.width(word, weight)))),
  );

/**
 * `growth` for the days of a month. All as wide as their column, a week of them reads as one number, so
 * past 200 % they grow only while they keep a gap.
 */
export const numbers = (size: number, column: number) =>
  Math.max(
    Math.min(2, growth([widest], "700", { size, column })),
    growth([widest], "700", { size, column, air: 6 }),
  );

/** A day's circle at the usual text size, and how much wider than its number it is at least. */
const usual = 40;
const around = 1.03;

/** The circle of a day in a `column`, which grows with the reader's text as far as the column goes. */
export const circle = (column: number, fontScale: number) =>
  Math.min(
    column,
    Math.max(usual, TextWidth.width(widest, "700") * Tokens.type.callout.size * fontScale * around),
  );
