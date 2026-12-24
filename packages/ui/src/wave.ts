// The Übersicht's wave: its swell, and how what stands on it makes room for the marker, apart from
// what draws and moves it. Trail.tsx runs these on the phones' UI thread, Trail.web.tsx in the browser.

/** Cubic curves from left to right: each one's points, x in the drawing and y under the wave's top. */
type Curves = ReadonlyArray<{
  readonly x: readonly [number, number, number, number];
  readonly y: readonly [number, number, number, number];
}>;

/** A wave as it is drawn. Its curves stretch sideways with the screen and keep their height. */
export interface Swell {
  /** The width it is drawn for. */
  readonly drawnFor: number;
  /** The line the day stands on, and how thick it is. */
  readonly line: Curves;
  readonly thick: number;
  /** The paler hill behind it, and how far it reaches above the wave's top. */
  readonly hill: Curves;
  readonly above: number;
  /** Below the line's lowest point, where what stands under it starts. */
  readonly floor: number;
  /** How far a sticker stands in the line, so it doesn't float on its edge. */
  readonly sink: number;
}

export const phone: Swell = {
  drawnFor: 393,
  line: [
    { x: [-24, 54, 112, 184], y: [86, 96, 84, 72] },
    { x: [184, 256, 318, 417], y: [72, 60, 72, 46] },
  ],
  thick: 7,
  hill: [
    { x: [-24, 70, 150, 232], y: [42, -6, 42, 6] },
    { x: [232, 314, 350, 417], y: [6, -30, -44, -24] },
  ],
  above: 48,
  floor: 100,
  sink: 4,
};

/** On a tablet and a wide page. */
export const wide: Swell = {
  drawnFor: 964,
  line: [
    { x: [-10, 180, 330, 520], y: [102, 114, 78, 74] },
    { x: [520, 710, 820, 980], y: [74, 70, 70, 42] },
  ],
  thick: 8,
  hill: [
    { x: [-10, 200, 380, 600], y: [66, -28, 78, 12] },
    { x: [600, 820, 860, 980], y: [12, -54, -58, -48] },
  ],
  above: 60,
  floor: 120,
  sink: 8,
};

/** Downhill to the first lesson, for the holidays. */
export const phoneDownhill: Swell = {
  ...phone,
  line: [
    { x: [-24, 44, 104, 186], y: [52, 46, 72, 77] },
    { x: [186, 268, 318, 417], y: [77, 82, 70, 86] },
  ],
  hill: [
    { x: [-24, 70, 150, 232], y: [42, 4, 48, 24] },
    { x: [232, 314, 350, 417], y: [24, 0, -14, 2] },
  ],
  above: 20,
};

export const wideDownhill: Swell = {
  ...wide,
  line: [
    { x: [-10, 180, 330, 520], y: [92, 84, 120, 128] },
    { x: [520, 710, 820, 980], y: [128, 136, 124, 146] },
  ],
  hill: [
    { x: [-10, 200, 380, 600], y: [80, 26, 94, 54] },
    { x: [600, 820, 860, 980], y: [54, 14, 2, 26] },
  ],
  above: 20,
  floor: 164,
};

/** One of a swell's curves as SVG path data on a screen `width` wide, `down` points lower. */
export const path = (swell: Swell, curves: "line" | "hill", width: number, down = 0) =>
  swell[curves]
    .map(({ x, y }, index) => {
      const at = (point: 0 | 1 | 2 | 3) =>
        `${((x[point] / swell.drawnFor) * width).toFixed(1)} ${String(y[point] + down)}`;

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

const sampled = ({ line, drawnFor }: Swell) =>
  Array.from({ length: samples + 1 }, (_, index) => heightOf(line, (index / samples) * drawnFor));

const heights = new Map(
  [phone, wide, phoneDownhill, wideDownhill].map((swell) => [swell, sampled(swell)]),
);

/** The line's heights for `lineAt`, evenly from the screen's left edge to its right. */
export const heightsOf = (swell: Swell): ReadonlyArray<number> =>
  heights.get(swell) ?? sampled(swell);

/** How far under the wave's top the line is at `share` of the screen's width, from 0 to 1. */
export function lineAt(share: number, line: ReadonlyArray<number>) {
  "worklet";

  const last = line.length - 1;
  const at = Math.min(last, Math.max(0, share * last));
  const index = Math.min(last - 1, Math.floor(at));
  const left = line[index] ?? 0;

  return left + ((line[index + 1] ?? left) - left) * (at - index);
}

/** How steep the line is there, in degrees, so that what rides on it lies on the slope. */
export function slopeAt(x: number, width: number, line: ReadonlyArray<number>) {
  "worklet";

  return (
    (Math.atan2(lineAt((x + 7) / width, line) - lineAt((x - 7) / width, line), 14) * 180) / Math.PI
  );
}

/** The marker's own size, and the edge around its middle. */
export const dot = { size: 26, edge: 7 };

/** How the stickers of a day stand: how large away from the marker and at it, and how they give way. */
export interface Crowd {
  /** The size a sticker is drawn at, which it has at the marker on a day with room. */
  readonly size: number;
  readonly rest: number;
  readonly grown: number;
  /** How far around the marker a sticker grows. */
  readonly near: number;
  readonly push: number;
  readonly most: number;
  /** How far it goes out of the way of a marker as large as itself: to the right, or the left below 0. */
  readonly clear?: number;
}

/** The stickers of a phone's day whose lessons have `slot` points each. From six on they stand closer. */
export const crowd = (slot: number, close: boolean): Crowd =>
  close
    ? {
        size: 84,
        rest: Math.min(0.44, (slot * 0.9) / 84),
        grown: 0.84,
        near: 34,
        push: 30,
        most: 22,
      }
    : { size: 84, rest: 0.52, grown: 1, near: 34, push: 14, most: 12 };

/** The stickers on the `wide` wave, which stay where they are and grow no larger than their slots. */
export const wideCrowd = (slot: number): Crowd => ({
  size: 108,
  rest: Math.min(0.55, (slot * 0.75) / 108),
  grown: Math.min(1, (slot * 1.2) / 108),
  near: Math.min(90, slot * 0.45),
  push: 0,
  most: 0,
});

/**
 * The holidays' sticker number `index` of `count` at `x` on a wave `width` wide, which makes way for
 * the sled or the sun: the first to the left, the others to the right, as far as the screen's edge and
 * the next sticker let it.
 */
export const holidayCrowd = (
  index: number,
  count: number,
  x: number,
  width: number,
  slot: number,
  onWide: boolean,
): Crowd => {
  const size = onWide ? 108 : 84;
  const rest = 0.5;
  const grown = 0.7;
  const half = (size * grown) / 2;
  const way = size * 0.5;
  const air = 4;

  const clear =
    index === 0
      ? -Math.min(way, x - half - air)
      : index === count - 1
        ? Math.min(way, width - x - half - air)
        : Math.min(way, slot - half - (size * rest) / 2 - air);

  return { size, rest, grown, near: 34, push: 0, most: 0, clear };
};

/** The box of a sticker that stands on the line at `share` of the screen's width, centred in its slot. */
export const standsAt = (share: number, swell: Swell, { size }: Crowd) => ({
  top: lineAt(share, heightsOf(swell)) - size + swell.sink,
  marginLeft: -size / 2,
  width: size,
  height: size,
});

/** How a sticker stands with the marker `away` points to its right: its size, and how far aside. */
export function pose(away: number, { rest, grown, near, push, most, clear = 0 }: Crowd) {
  "worklet";

  const close = Math.exp(-(away * away) / (2 * near * near));
  const aside = Math.min(most, push * Math.exp(-(away * away) / 9800) * (1 - close));

  return {
    scale: rest + (grown - rest) * close,
    aside: (away > 0 ? -aside : aside) + clear * close,
  };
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
