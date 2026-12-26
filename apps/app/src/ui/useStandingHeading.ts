import { useState } from "react";

/** Whether a sheet's heading stands above what scrolls, and the heights that decide it. */
export type StandingHeading = ReturnType<typeof useStandingHeading>;

/**
 * A fitted sheet's heading stands still at its top, as the foot does at its bottom. Where both would
 * leave less than half of the sheet's `room` for the middle, as at large text, the heading scrolls along.
 * `room` is the sheet's at its tallest, without a keyboard, or the heading would move as one opens.
 */
export function useStandingHeading(room: number) {
  const [heading, onHeading] = useState(0);
  const [foot, onFoot] = useState(0);
  const stands = heading + foot <= room / 2;

  return {
    stands,
    /** What the heading takes from the sheet besides the content, once it stands. */
    height: stands ? heading : 0,
    onHeading,
    onFoot,
  };
}
