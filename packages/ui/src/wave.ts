// The Übersicht's wave: its shape, and how what stands on it makes room for the marker, apart from
// what draws and moves it. Trail.tsx runs these on the phones' UI thread, Trail.web.tsx in the browser.

/** The phone the wave is drawn for. Its curves stretch sideways with the screen and keep their height. */
const drawnFor = 393;

/** Cubic curves from left to right: each one's points, x in the drawing and y under the wave's top. */
type Curves = ReadonlyArray<{
  readonly x: readonly [number, number, number, number];
  readonly y: readonly [number, number, number, number];
}>;

/** The line the day stands on. */
export const line: Curves = [
  { x: [-24, 54, 112, 184], y: [86, 96, 84, 72] },
  { x: [184, 256, 318, 417], y: [72, 60, 72, 46] },
];

/** The paler hill behind it, which reaches above the wave's top. */
export const hill: Curves = [
  { x: [-24, 70, 150, 232], y: [42, -6, 42, 6] },
  { x: [232, 314, 350, 417], y: [6, -30, -44, -24] },
];

/** How far the hill reaches above the wave's top. */
export const above = 48;

/** The curves as SVG path data on a screen `width` wide, `down` points lower. */
export const path = (curves: Curves, width: number, down = 0) =>
  curves
    .map(({ x, y }, index) => {
      const at = (point: 0 | 1 | 2 | 3) =>
        `${((x[point] / drawnFor) * width).toFixed(1)} ${String(y[point] + down)}`;

      return `${index === 0 ? `M${at(0)}` : ""}C${at(1)} ${at(2)} ${at(3)}`;
    })
    .join("");

const cubic = ([a, b, c, d]: readonly [number, number, number, number], t: number) =>
  (1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t ** 2 * c + t ** 3 * d;

const heightOf = (curves: Curves, x: number) => {
  const curve = curves.find((each) => x <= each.x[3]) ?? curves[curves.length - 1];

  if (curve === undefined) return 0;

  let low = 0;
  let high = 1;

  // The curve runs left to right, so bisection finds its point at x.
  for (let step = 0; step < 20; step++) {
    const middle = (low + high) / 2;

    if (cubic(curve.x, middle) < x) low = middle;
    else high = middle;
  }

  return cubic(curve.y, (low + high) / 2);
};

const samples = 64;

const heights = Array.from({ length: samples + 1 }, (_, index) =>
  heightOf(line, (index / samples) * drawnFor),
);

/** How far under the wave's top the line is at `share` of the screen's width, from 0 to 1. */
export function lineAt(share: number) {
  "worklet";

  const at = Math.min(samples, Math.max(0, share * samples));
  const index = Math.min(samples - 1, Math.floor(at));
  const left = heights[index] ?? 0;

  return left + ((heights[index + 1] ?? left) - left) * (at - index);
}

/** How the stickers of a day stand: how large away from the marker and at it, and how they give way. */
export interface Crowd {
  readonly rest: number;
  readonly grown: number;
  readonly push: number;
  readonly most: number;
}

/** The marker's own size, and the edge around its middle. */
export const dot = { size: 26, edge: 7 };

/** How far a sticker stands in the line, so it doesn't float on its edge. */
export const sink = 4;

/** The size a sticker is drawn at, which it has at the marker on a day with room. */
export const sticker = 84;

/** The stickers of a day whose lessons have `slot` points each. From six on they stand closer. */
export const crowd = (slot: number, close: boolean): Crowd =>
  close
    ? { rest: Math.min(0.44, (slot * 0.9) / sticker), grown: 0.84, push: 30, most: 22 }
    : { rest: 0.52, grown: 1, push: 14, most: 12 };

/** How a sticker stands with the marker `away` points to its right: its size, and how far aside. */
export function pose(away: number, { rest, grown, push, most }: Crowd) {
  "worklet";

  const near = Math.exp(-(away * away) / 2312);
  const aside = Math.min(most, push * Math.exp(-(away * away) / 9800) * (1 - near));

  return { scale: rest + (grown - rest) * near, aside: away > 0 ? -aside : aside };
}

/** Past its ends the marker follows the finger this much, and this far at most. */
const resistance = 0.2;
const beyond = 14;

/** Where the marker is for a finger that would bring it to `x`, on a wave that runs `from` `to`. */
export function within(x: number, from: number, to: number) {
  "worklet";

  if (x < from) return Math.max(from - beyond, from + (x - from) * resistance);

  return x > to ? Math.min(to + beyond, to + (x - to) * resistance) : x;
}

/** Which of the parts that end at `ends` holds `x`. */
export function partAt(x: number, ends: ReadonlyArray<number>) {
  "worklet";

  let part = 0;

  while (part < ends.length - 1 && x >= (ends[part] ?? 0)) part += 1;

  return part;
}

/**
 * Where a key or a screen reader takes the marker from `x`: to the next of `stops` on the right for 1
 * or on the left for -1 that lies in another part, so each step says something new.
 */
export const nextStop = (
  x: number,
  stops: ReadonlyArray<number>,
  ends: ReadonlyArray<number>,
  step: 1 | -1,
) => {
  const here = partAt(x, ends);

  return step === 1
    ? stops.find((stop) => partAt(stop, ends) > here)
    : stops.findLast((stop) => partAt(stop, ends) < here);
};
