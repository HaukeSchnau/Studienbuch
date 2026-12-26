/** Where a text that doesn't all fit may end: between two of its lines, never in the middle of one. */
export * as WholeLines from "./WholeLines.ts";

/** One text of several below each other, as it was laid out. */
export interface Row {
  readonly top: number;
  readonly height: number;
  /** About how high one of its lines is. Android may lay it out a little higher or lower. */
  readonly line: number;
}

/** Laid out sizes are rounded to a pixel, so a line that is this much too high still counts as fitting. */
const rounding = 0.5;

/** The most of `room` that ends with a whole line. All of it where not even the first line fits. */
export const fit = (rows: ReadonlyArray<Row>, room: number): number => {
  const ends = rows.flatMap(({ top, height, line }) => {
    const count = Math.max(1, Math.round(height / line));

    return Array.from({ length: count }, (_, index) => top + ((index + 1) * height) / count);
  });

  const fitting = ends.filter((end) => end <= room + rounding);

  return fitting.length === 0 ? room : Math.max(...fitting);
};
