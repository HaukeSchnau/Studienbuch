/** What fits beside iPadOS's menu, which floats in the middle of the window's top line. */
import { TextWidth } from "@stu/ui/TextWidth";
import { Tokens } from "@stu/ui/Tokens";

/** The menu with our four tabs, which is as wide at any window's size, and some air at its ends. */
const menu = 424;

/** A smaller title stands on the page instead, where it has a line of its own. */
const least = 20;

const title = { size: Tokens.type.title1.size, under: Tokens.type.title2.size };
const subtitle = { beside: Tokens.type.callout.size, under: Tokens.type.footnote.size };

/** Between the title and the subtitle beside it. */
export const apart = Tokens.space.md;

/** The points on each side of the menu in a window `width` wide, whose content starts `edge` from its edge. */
export const room = (width: number, edge: number) => Math.max(0, (width - menu) / 2 - edge);

/** Where the content of a column at most `most` wide starts, in the middle of a page `width` wide. */
export const columnEdge = (width: number, most: number) =>
  Math.max(0, (width - most) / 2) + Tokens.layout.margin;

export interface Fitted {
  readonly size: number;
  /** The subtitle's size, and whether it stands below the title because the two are too wide. */
  readonly subtitle: { readonly size: number; readonly under: boolean } | undefined;
}

/** How a page's title and its subtitle stand in `points` of the line, `undefined` where they don't. */
export const beside = (
  words: { readonly title: string; readonly subtitle?: string | undefined },
  points: number,
): Fitted | undefined => {
  const below = words.subtitle === undefined ? 0 : TextWidth.width(words.subtitle, "700");

  const whole =
    TextWidth.width(words.title, "900") * title.size +
    (words.subtitle === undefined ? 0 : apart + below * subtitle.beside);

  if (whole <= points) {
    return {
      size: title.size,
      subtitle: words.subtitle === undefined ? undefined : { size: subtitle.beside, under: false },
    };
  }

  const fitted = TextWidth.fitting([words.title], "900", {
    size: words.subtitle === undefined ? title.size : title.under,
    room: points,
  });

  if (fitted === undefined || fitted.size < least || below * subtitle.under > points) {
    return undefined;
  }

  return {
    size: fitted.size,
    subtitle: words.subtitle === undefined ? undefined : { size: subtitle.under, under: true },
  };
};
