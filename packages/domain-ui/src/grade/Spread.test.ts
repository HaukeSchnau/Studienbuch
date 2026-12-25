import { describe, expect, it } from "@effect/vitest";

import { Spread } from "./Spread.ts";

const covers = (a: Spread.Point, b: Spread.Point, size: number) =>
  Math.abs(a.x - b.x) < size - 1.01 && Math.abs(a.y - b.y) < size - 1.01;

const expectClear = (points: ReadonlyArray<Spread.Point>, size: number, width: number) => {
  expect(
    points.flatMap((a, index) => points.slice(index + 1).filter((b) => covers(a, b, size))),
  ).toEqual([]);
  expect(points.filter(({ x }) => x < size / 2 || x > width - size / 2)).toEqual([]);
};

const twelve = (value: (index: number) => number) => Array.from({ length: 12 }, (_, i) => value(i));

describe("Spread.fit", () => {
  // The line's width on a phone of 320 points and in the browser.
  it.each([
    ["twelve courses on one value", [twelve(() => 0.5)], 280, 9],
    ["twelve courses within two points", [twelve((i) => 0.4 + (i % 5) * 0.04)], 280, 9],
    ["both ends of the line", [twelve((i) => (i % 2 === 0 ? 0 : 1))], 280, 15],
    ["a full term beside an empty one", [twelve((i) => i / 11), []], 350, 11],
    ["terms of different heights", [[0.5], twelve(() => 0.9), [0, 0.1, 0.2]], 680, 10],
  ])("keeps %s clear of each other, in one size and height", (_, terms, width, steps) => {
    const { size, height } = Spread.fit(terms, { width, steps });

    expect(size).toBeGreaterThanOrEqual(26);

    for (const term of terms) {
      const places = term.map((share) => Spread.place(share, width, size));
      const levels = Spread.levels(places, size);
      const points = places.map((x, index) => ({ x, y: (levels[index] ?? 0) * (size - 1) }));

      expectClear(points, size, width);
      expect(points.filter(({ y }) => y + size - 1 > height)).toEqual([]);
    }
  });

  it.each([
    [280, 9],
    [350, 9],
    [350, 5],
    [680, 10],
  ])("%i points wide with %i steps, every step stands on the line itself", (width, steps) => {
    const shares = Array.from({ length: steps + 1 }, (_, index) => index / steps);
    const { size } = Spread.fit([shares], { width, steps });

    expect(
      Spread.levels(
        shares.map((share) => Spread.place(share, width, size)),
        size,
      ).filter((level) => level > 0),
    ).toEqual([]);
  });
});

describe("Spread.apart", () => {
  it.each([
    ["grades of one day and value", [100, 100, 100]],
    ["grades at the Halbjahr's end", [240, 255, 261, 261]],
    ["grades far apart, which stay", [30, 120, 200]],
    ["seven grades in one week", [100, 101, 102, 103, 104, 105, 106]],
  ])("keeps %s clear of each other", (_, places) => {
    const placed = Spread.apart(
      places.map((x) => ({ x, y: 50 })),
      38,
      280,
    );

    expectClear(placed, 38, 280);
  });

  it("moves no grade that nothing covers", () => {
    const points = [
      { x: 60, y: 20 },
      { x: 62, y: 90 },
      { x: 180, y: 20 },
    ];

    expect(Spread.apart(points, 38, 280)).toEqual(points);
  });
});
