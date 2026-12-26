/**
 * Where the firs of `HolidayPicture` stand: by the picture's own width, so that each one shows whole
 * or not at all, and none behind the sticker in the middle.
 */

export * as HolidayTrees from "./HolidayTrees.ts";

/** The drawing the picture shows from the bottom up, one wide for each time its hills repeat. */
export const drawing = { width: 340, height: 600 };

/** Half a fir's width at `size` 1. */
export const reach = 15;

export interface Fir {
  /** Its foot in the drawing. */
  readonly x: number;
  readonly y: number;
  readonly size: number;
}

/** The firs at the left and the right end of one stretch of hills, by their distance from it. */
const left = [
  { from: 26, y: 430, size: 1.5 },
  { from: 60, y: 424, size: 1 },
];

const right = [
  { from: 22, y: 424, size: 1.1 },
  { from: 60, y: 420, size: 1.7 },
];

/** A picture wider than it is tall repeats its hills instead of growing them behind the title. */
export const tilesOf = (width: number, height: number) =>
  Math.max(1, Math.round((width * drawing.height) / (height * drawing.width)));

/** The part of the drawing a picture of this size shows, from `x` on. */
export const shown = (width: number, height: number) => {
  const all = tilesOf(width, height) * drawing.width;
  const across = Math.min(all, (width * drawing.height) / height);

  return { x: (all - across) / 2, width: across };
};

/** The firs of a picture of this size, whose sticker is `art` points wide. */
export const of = (width: number, height: number, art: number): ReadonlyArray<Fir> => {
  const tiles = tilesOf(width, height);
  const view = shown(width, height);
  const stretch = view.width / tiles;

  // The sticker's own edge is empty, so a fir may stand that close.
  const taken = (0.4 * art * view.width) / width;

  return Array.from({ length: tiles }, (_, tile) =>
    [...left, ...right.map(({ from, ...fir }) => ({ ...fir, from: stretch - from }))].flatMap(
      ({ from, y, size }) => {
        // Every other stretch is mirrored, as its hills are.
        const x = (tile + 0.5) * stretch + (tile % 2 === 0 ? 1 : -1) * (from - stretch / 2);
        const half = reach * size;

        const whole = x - half >= 0 && x + half <= view.width;
        const beside = Math.abs(x - view.width / 2) >= taken + half;

        return whole && beside ? [{ x: view.x + x, y, size }] : [];
      },
    ),
  ).flat();
};
