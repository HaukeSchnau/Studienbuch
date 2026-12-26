import { useState } from "react";
import { useWindowDimensions } from "react-native";

/** Whether a sheet's heading stands above what scrolls, and the heights that decide it. */
export type StandingHeading = ReturnType<typeof useStandingHeading>;

/**
 * A fitted sheet's heading stands still at its top, as the foot does at its bottom. Where both would
 * leave less than half of the sheet's `room` for the middle, as at large text, the heading scrolls along.
 * `room` is the sheet's at its tallest, without a keyboard, or the heading would move as one opens. It
 * moves then only where the field would have no room for its lines in what the keyboard leaves, `above`.
 */
export function useStandingHeading(room: number, above: number) {
  const { fontScale } = useWindowDimensions();
  const [heading, onHeading] = useState(0);
  const [foot, onFoot] = useState(0);
  const stands = heading + foot <= Math.min(room / 2, above - field * fontScale);

  return {
    stands,
    /** Both are measured, so the heading has its place. */
    settled: heading > 0 && foot > 0,
    /** What the heading takes from the sheet besides the content, once it stands. */
    height: stands ? heading : 0,
    onHeading,
    onFoot,
  };
}

/** Points a field takes with its two lines and its ring, at normal text. */
const field = 90;
