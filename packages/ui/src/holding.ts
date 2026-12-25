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
}

export const rest: Hold = { down: false, held: 0 };

/** Every touch starts from nothing, also while the last one still runs back. */
export const taken: Hold = { down: true, held: 0 };

/** The hold a frame later, `passed` after the one before. */
export const next = ({ down, held }: Hold, passed: number): Hold => {
  if (!down) return { down, held: Math.max(0, held - (passed * takes) / runsBack) };

  return passed > lost
    ? { down: false, held }
    : { down, held: Math.min(takes, held + Math.min(passed, most)) };
};

export const isDone = ({ down, held }: Hold) => down && held >= takes;
