/** The numbers behind `Dial`, the same on the phones and the web. Places are in steps from the first. */

/** From one value's middle to the next one's. */
export const step = 46;

/** The finger's speed counts for so many seconds of way after it lets go. */
const carries = 0.2;

/** Past either end the dial follows the finger at this share. */
const gives = 0.3;

export const nearest = (at: number, count: number) => {
  "worklet";

  return Math.max(0, Math.min(count - 1, Math.round(at)));
};

/** Where the dial stands with the finger `by` points from where it took it, at `from`. */
export const follow = (from: number, by: number, count: number) => {
  "worklet";

  const at = from - by / step;
  const last = count - 1;

  return at < 0 ? at * gives : at > last ? last + (at - last) * gives : at;
};

/** The value a dial let go at `at` runs out to, with the finger's `speed` in points per second. */
export const settle = (at: number, speed: number, count: number) => {
  "worklet";

  return nearest(at - (speed * carries) / step, count);
};
