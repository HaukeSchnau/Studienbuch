// How a row follows a swipe to the right (roadmap design/new-look.md, "Motion"), apart from what
// moves it: SwipeRow.tsx runs this on the phones' UI thread, SwipeRow.web.tsx in the browser.

/** A swipe counts once the finger has gone this far, in points. */
const passes = 92;

/** From here on the row follows the finger less, so it never leaves its place. */
const holds = 130;

/** How far the row moves for a finger that moved `dx`: with it to the right, and never to the left. */
export function pull(dx: number) {
  "worklet";

  return dx <= 0 ? 0 : dx > holds ? holds + (dx - holds) * 0.3 : dx;
}

/** Whether letting go after `dx` does what the swipe is for. */
export function passed(dx: number) {
  "worklet";

  return dx > passes;
}
