// The way in: the wave below the first start and signing in, and how the backpack walks along it, apart
// from what draws and moves it. Way.tsx runs these on the phones' UI thread, Way.web.tsx in the browser.
import { heightsOf, lineAt, type Swell } from "./wave.ts";

/** From the wave's top to where all of it is ground. */
export const height = 112;

/** The backpack walks on its line. */
export const way: Swell = {
  drawnFor: 393,
  line: [
    { x: [-24, 60, 120, 196], y: [96, 108, 78, 74] },
    { x: [196, 272, 330, 417], y: [74, 70, 62, 30] },
  ],
  thick: 7,
  hill: [
    { x: [-24, 70, 150, 232], y: [60, 20, 66, 30] },
    { x: [232, 314, 350, 417], y: [30, -6, 0, 6] },
  ],
  above: 6,
  floor: height,
  sink: 6,
};

/** The backpack's one size, and how far it stands in the line. */
export const walker = { size: 60, sink: way.sink };

/** How far it may reach above the wave's top, into the margin below what stands there. */
const reach = 14;

const heights = heightsOf(way);
const hops = 3;
const leap = 16;

/** How far down the wave the line is at `x`, both as shares. */
function groundAt(x: number) {
  "worklet";

  return lineAt(x, heights) / height;
}

/** Whether a wave `tall` points high has room for the walker at `x`, or stays an empty line. */
export const hasRoom = (tall: number, x: number) =>
  groundAt(x) * tall >= walker.size - walker.sink - reach;

/**
 * Where the walker's feet are once it went `share` of its way `from` `to`, as shares of the wave's box,
 * and how it hops there, in points and degrees.
 */
export function stride(from: number, to: number, share: number) {
  "worklet";

  const gone = Math.min(1, Math.max(0, share));
  const x = from + (to - from) * share;
  const hop = from === to ? 0 : Math.abs(Math.sin(gone * Math.PI * hops)) * leap * (1 - gone * 0.3);

  return { x, ground: groundAt(x), hop, lean: hop > 1 ? -6 : 0 };
}
