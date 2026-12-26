/** The numbers behind `HoldButton`, the same on the phones and the web. Times are in ms. */

/** How long the button is held until it counts. */
export const takes = 1600;

/** How long the full bar takes to run back once the finger lets go. */
const runsBack = 400;

/**
 * The most one frame counts. While the app is stuck, a finger that lifts isn't heard, so time the app
 * didn't watch isn't time held.
 */
const most = 50;

/** After a gap this long, as behind a browser's own alert, nobody knows where the finger is. */
const lost = 500;

export interface Hold {
  readonly down: boolean;
  /** How much of `takes` it has been held. */
  readonly held: number;
  /** A frame has seen this touch, so the time from there on counts. */
  readonly seen: boolean;
}

export const rest: Hold = { down: false, held: 0, seen: false };

/** Every touch starts from nothing, also while the last one still runs back. */
export const taken: Hold = { down: true, held: 0, seen: false };

/**
 * The hold a frame later, `passed` after the one before. The first frame only sees the touch, because
 * the frame before it came while nobody held the button.
 */
export const next = ({ down, held, seen }: Hold, passed: number): Hold => {
  if (!down) return { down, held: Math.max(0, held - (passed * takes) / runsBack), seen: false };

  if (passed > lost) return { down: false, held, seen: false };

  return { down, held: seen ? Math.min(takes, held + Math.min(passed, most)) : held, seen: true };
};

export const isDone = ({ down, held }: Hold) => down && held >= takes;
