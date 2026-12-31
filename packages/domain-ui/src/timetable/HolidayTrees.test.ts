import { describe, expect, it } from "@effect/vitest";

import { HolidayTrees } from "./HolidayTrees.ts";

/** One to five days of a phone's week 390 points wide, and all of it on a wide page. */
const widths = [65, 135, 205, 274, 344, 1100];

describe("HolidayTrees", () => {
  it("stands more firs in a wider picture, none in a single day", () => {
    expect(widths.map((width) => HolidayTrees.of(width, 560, Math.min(116, width)).length)).toEqual(
      [0, 0, 2, 4, 4, 12],
    );
  });

  it("shows each fir whole and beside the sticker, at any width and height", () => {
    const cut = [320, 420, 560, 700, 900].flatMap((height) =>
      Array.from({ length: 1200 }, (_, index) => index + 40).flatMap((width) => {
        const art = Math.min(116, width);
        const { x: from, width: across } = HolidayTrees.shown(width, height);
        const middle = from + across / 2;
        const sticker = (0.4 * art * across) / width;

        return HolidayTrees.of(width, height, art)
          .filter(({ x, size }) => {
            const half = HolidayTrees.reach * size;

            return (
              x - half < from ||
              x + half > from + across ||
              Math.abs(x - middle) < sticker + half - 0.001
            );
          })
          .map(({ x }) => ({ width, height, x }));
      }),
    );

    expect(cut).toEqual([]);
  });
});
