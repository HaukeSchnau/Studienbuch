// When a pager turns and how it follows the finger (roadmap design/new-look.md, "Motion"), apart from
// what moves it: Pager.tsx runs these on the phones' UI thread, Pager.web.tsx in the browser.

/**
 * The finger goes this many points before it takes the pages, or on the web a row or a sheet, so a tap
 * or a scroll never does: as far as iOS lets a finger shake in a tap.
 */
export const grip = 10;

/** A page turns once the finger has gone this share of its width. */
const turnsAfter = 0.24;

/** The finger's speed counts for this many seconds of further way. */
const carry = 0.16;

/** Past the first or last page the pages follow the finger this much. */
const resistance = 0.25;

/** A turn has come to rest after this many milliseconds, to within a point. */
export const turning = 400;

/**
 * The pages to draw while `page` shows and `settled` is the last one that came to rest: that one with
 * its neighbours, and on the way to another page that one and the page it comes past. Pages are built
 * and removed only between two turns, because either holds up a phone.
 */
export const drawn = (page: number, settled: number, { before, after }: Ends) => {
  const past = page + Math.sign(settled - page);

  return Array.from(new Set([settled - 1, settled, settled + 1, past, page]))
    .filter((each) => (each >= page || before) && (each <= page || after))
    .sort((a, b) => a - b);
};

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
