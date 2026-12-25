/** Where stickers stand on a line, so that none covers another. All in points. */
import * as Order from "effect/Order";

export * as Spread from "./Spread.ts";

/** How close two stickers may come: their art keeps a little air inside its square. */
const gap = (size: number) => size - 1;

/** A scale's stickers are never drawn smaller or larger. */
const smallest = 26;

const largest = 38;

/** So many equal values stand above each other before the stickers shrink. */
const rows = 6;

const byPlace: Order.Order<{ readonly at: number }> = Order.mapInput(Order.Number, (dot) => dot.at);

/**
 * The level of each of `places`, from 0 at the line: the lowest where no other sticker of `size` is
 * near. In the order of `places`.
 */
export const levels = (places: ReadonlyArray<number>, size: number): ReadonlyArray<number> => {
  const placed: Array<{ readonly at: number; readonly level: number }> = [];
  const found = new Map<number, number>();
  const ordered = places.map((at, index) => ({ at, index })).sort(byPlace);

  for (const { at, index } of ordered) {
    let level = 0;

    while (
      placed.some((each) => each.level === level && Math.abs(each.at - at) < gap(size) - 0.01)
    ) {
      level += 1;
    }

    placed.push({ at, level });
    found.set(index, level);
  }

  return places.map((_, index) => found.get(index) ?? 0);
};

/**
 * The size and height that hold every one of `lines`, the places of one term's stickers each, as
 * shares of a line `steps` whole values long. Two values a step apart stand side by side, so only
 * values closer than that stack. All terms take one size and one height, so nothing below moves when
 * the Halbjahr changes.
 */
export const fit = (
  lines: ReadonlyArray<ReadonlyArray<number>>,
  { width, steps }: { readonly width: number; readonly steps: number },
) => {
  // As wide as a step of the line that is left between the first and the last sticker's middle.
  const beside = Math.floor((width + steps) / (steps + 1));

  const heightAt = (size: number) =>
    gap(size) *
    Math.max(
      1,
      ...lines.flatMap((shares) =>
        levels(
          shares.map((share) => place(share, width, size)),
          size,
        ).map((level) => level + 1),
      ),
    );

  let size = Math.max(smallest, Math.min(largest, beside));

  while (size > smallest && heightAt(size) > rows * gap(largest)) size -= 1;

  return { size, height: heightAt(size) };
};

/** The middle of a sticker at `share` of the line, which starts and ends half a sticker inside. */
export const place = (share: number, width: number, size: number) =>
  size / 2 + share * (width - size);

/** A sticker's middle. */
export interface Point {
  readonly x: number;
  readonly y: number;
}

const near = (a: Point, b: Point, size: number) =>
  Math.abs(a.x - b.x) < gap(size) && Math.abs(a.y - b.y) < gap(size);

/**
 * `points` in order of time, moved sideways as little as keeps them apart: to the right past those
 * before them, and back to the left where the line ends.
 */
export const apart = (
  points: ReadonlyArray<Point>,
  size: number,
  width: number,
): ReadonlyArray<Point> => {
  const push = (
    ordered: ReadonlyArray<Point>,
    clear: (before: Point) => number,
    pick: (a: number, b: number) => number,
  ) => {
    const placed: Array<Point> = [];

    for (const { x, y } of ordered) {
      let to = x;

      for (const before of placed) {
        if (near({ x: to, y }, before, size)) to = pick(to, clear(before));
      }

      placed.push({ x: to, y });
    }

    return placed;
  };

  const right = push(points, (before) => before.x + gap(size), Math.max);
  const last = width - size / 2;

  if (right.every(({ x }) => x <= last)) return right;

  return push(
    right.map(({ x, y }) => ({ x: Math.min(x, last), y })).reverse(),
    (before) => before.x - gap(size),
    Math.min,
  ).reverse();
};
