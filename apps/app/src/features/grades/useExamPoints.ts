import { useState } from "react";

/** What the sheet shows: the points on the dial, and whether a result is entered. */
interface Shown {
  readonly points: number | null;
  readonly entered: boolean;
}

/**
 * What an exam result's sheet keeps while it is open: the points the dial was turned to, over those
 * `entered`, and whether it asked for some in vain. From a press on, `hold` keeps what it shows until
 * the sheet has gone, or `release` after a refusal.
 */
export function useExamPoints(entered: number | null) {
  const [turned, setTurned] = useState<number>();
  const [shakes, setShakes] = useState(0);
  const [held, setHeld] = useState<Shown>();
  const [closing, setClosing] = useState(false);
  const now: Shown = { points: turned ?? entered, entered: entered !== null };

  return {
    ...(held ?? now),
    holds: held !== undefined,
    turn: setTurned,
    shakes,
    shake: () => setShakes(shakes + 1),
    hold: () => setHeld(now),
    release: () => setHeld(undefined),
    closing,
    close: () => setClosing(true),
  };
}
