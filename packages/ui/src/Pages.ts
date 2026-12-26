/** How many pages a frame shows at once, and where the second one stands (new look, round eight). */
import type { Frame } from "./Frame.ts";
import { Tokens } from "./Tokens.ts";

export * as Pages from "./Pages.ts";

/** `Beside` and `Below` say where the second page stands. */
export type Arrangement = "One" | "Beside" | "Below";

/** From here on each of the two is as wide as a phone. */
const roomy = 840;

/** An open fold, about as wide as it is tall. A tablet held upright has less. */
const square = 0.78;

/**
 * The one rule for every window, by its size alone: neither the platform nor a fold's crease counts.
 * `large`: the text is so large that rows stack (`useLargeText`).
 */
export function arrange({ width, height }: Frame, large: boolean): Arrangement {
  if (large || width < Tokens.layout.widePage || height < Tokens.layout.leastHeight) return "One";

  return width >= roomy || width >= square * height ? "Beside" : "Below";
}

/**
 * Whether the Übersicht's two lists stand side by side, on its one page. In less, "3 offen" falls under
 * its title and a slip's own title takes two lines. Larger text needs more.
 */
export const listsBeside = ({ width }: Frame, fontScale: number) =>
  width >= 804 * Math.max(1, fontScale);

export interface Halves {
  readonly first: Frame;
  readonly second: Frame;
}

/** The narrowest page whose rows don't stack (`useLargeText`). */
const narrowest = Tokens.layout.reflowWidth + 1;

/**
 * The two pages' frames. They meet at the window's middle, where a phone that opens like a book has its
 * crease, so beside a rail the first is the narrower one, unless it would get too narrow for its rows.
 */
export function split(
  { width, height, middle = width / 2 }: Frame,
  arrangement: Exclude<Arrangement, "One">,
): Halves {
  if (arrangement === "Below") {
    const half = { width, height: height / 2 };

    return { first: half, second: half };
  }

  const at = Math.min(width - narrowest, Math.max(narrowest, middle));

  return { first: { width: at, height }, second: { width: width - at, height } };
}

/** What stands somewhere across a page, from its left. */
export interface Across {
  readonly left: number;
  readonly width: number;
}

/**
 * Where a sheet about `tapped` rises on a page as wide as two: on the other half, and clear of what was
 * tapped even where that reaches past the middle, unless the sheet would get too narrow for its rows.
 */
export function aside(frame: Frame, tapped: Across | undefined): Across {
  const { first } = split(frame, "Beside");
  const end = tapped === undefined ? 0 : tapped.left + tapped.width;

  if (tapped === undefined || (tapped.left + end) / 2 < first.width) {
    const left = Math.min(frame.width - narrowest, Math.max(first.width, end + clear));

    return { left, width: frame.width - left };
  }

  return { left: 0, width: Math.max(narrowest, Math.min(first.width, tapped.left - clear)) };
}

/** Between a sheet's edge and what was tapped. */
const clear = Tokens.space.sm;
