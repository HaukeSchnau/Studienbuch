// When a pager turns and how it follows the finger (roadmap design/new-look.md, "Motion"), apart from
// what moves it: Pager.tsx runs these on the phones' UI thread, Pager.web.tsx in the browser.

/** A page turns once the finger has gone this share of its width. */
const turnsAfter = 0.24;

/** The finger's speed counts for this many seconds of further way. */
const carry = 0.16;

/** Past the first or last page the pages follow the finger this much. */
const resistance = 0.25;

export interface Ends {
  /** Whether a page lies before the shown one. */
  readonly before: boolean;
  /** Whether a page lies after it. */
  readonly after: boolean;
}

/** How far the pages move for a finger that moved `dx`: with it, or a quarter past an end. */
export function follow(dx: number, { before, after }: Ends) {
  "worklet";

  return (dx > 0 && !before) || (dx < 0 && !after) ? dx * resistance : dx;
}

/**
 * Which way to turn when the finger lets go after `dx`, at `speed` points per second: -1 to the page
 * before, 1 to the one after, 0 to stay.
 */
export function turn(
  dx: number,
  speed: number,
  width: number,
  { before, after }: Ends,
): -1 | 0 | 1 {
  "worklet";

  const way = dx + speed * carry;

  if (way > width * turnsAfter && before) return -1;

  if (way < -width * turnsAfter && after) return 1;

  return 0;
}
