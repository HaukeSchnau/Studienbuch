// How a card with two sides turns over, for Turn.tsx and Turn.web.tsx.

/** Degrees it turns for each point the finger goes sideways. */
export const perPoint = 0.62;

/** A release counts this much of the finger's speed, in seconds. */
const ahead = 0.22;

/** How far away the eye is, in points. */
export const perspective = 1100;

/** Where it comes to rest: the nearest side, counting the finger's speed. */
export function restingAt(angle: number, speed: number) {
  "worklet";

  return Math.round((angle + speed * perPoint * ahead) / 180) * 180;
}

/** Whether the back faces the eye. */
export function showsBack(angle: number) {
  "worklet";

  return Math.cos((angle * Math.PI) / 180) < 0;
}

/** The nearest angle further on that shows the wanted side. */
export function towards(angle: number, back: boolean) {
  "worklet";

  const here = Math.round(angle / 180) * 180;

  return showsBack(here) === back ? here : here + 180;
}
