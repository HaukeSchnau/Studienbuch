// Confetti as the approved prototype throws it (roadmap design/new-look.md), apart from what draws it:
// Confetti.tsx moves views on the phones' UI thread, Confetti.web.tsx paints a canvas.

/** One bit of paper: how it leaves, and how it turns. Speeds are per second. */
export interface Bit {
  readonly color: string;
  readonly size: number;
  readonly dx: number;
  readonly dy: number;
  readonly angle: number;
  readonly spin: number;
}

/** Seconds until the last bit has faded. */
export const lasts = 1.33;

const gravity = 900;

/** The air slows a bit sideways by this share a second. */
const drag = 1.6;

/** Evenly spread numbers from 0 to 1 that look thrown, the same for the same `index`. */
const scatter = (index: number, salt: number) => {
  const value = Math.sin(index * 127.1 + salt * 311.7) * 43_758.5453;

  return value - Math.floor(value);
};

/** `count` bits that fly up and out, `power` times as fast as a homework's. */
export const bits = (
  colors: ReadonlyArray<string>,
  count: number,
  power: number,
): ReadonlyArray<Bit> =>
  Array.from({ length: count }, (_, index) => {
    const way = -Math.PI / 2 + (scatter(index, 1) - 0.5) * 2.3;
    const speed = (190 + scatter(index, 2) * 330) * power;

    return {
      color: colors[index % colors.length] ?? "#FFFFFF",
      size: 5 + scatter(index, 3) * 5,
      dx: Math.cos(way) * speed,
      dy: Math.sin(way) * speed,
      angle: scatter(index, 4) * 6,
      spin: (scatter(index, 5) - 0.5) * 16,
    };
  });

/** Where a bit is `seconds` after it left, from where it left. `flat` is its height as it tumbles. */
export function at({ dx, dy, angle, spin }: Bit, seconds: number) {
  "worklet";

  const turned = angle + spin * seconds;

  return {
    x: (dx / drag) * (1 - Math.exp(-drag * seconds)),
    y: dy * seconds + (gravity / 2) * seconds * seconds,
    turned,
    flat: Math.cos(turned * 1.7),
    opacity: Math.min(1, Math.max(0, (1 - seconds / lasts) * 3)),
  };
}
