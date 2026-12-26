// How something swings on a ring, for Swing.tsx and Swing.web.tsx.

/** Degrees it turns for each point the finger goes sideways, and how far it goes at most. */
const perPoint = 0.36;
const most = 62;

/** The push it comes in with, and the fastest a finger may throw it, in degrees per second. */
export const push = 150;
const fastest = 500;

/** Its angle for a finger that went `by` points since it took hold at `from` degrees. */
export function pulled(from: number, by: number) {
  "worklet";

  return Math.max(-most, Math.min(most, from - by * perPoint));
}

/** Its speed once a finger lets go at `speed` points per second. */
export function thrown(speed: number) {
  "worklet";

  return Math.max(-fastest, Math.min(fastest, -speed * perPoint));
}
