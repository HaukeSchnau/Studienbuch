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

/** How high a text is in all, and how much of that has room, each once it is laid out. */
export interface Heights {
  readonly all?: number;
  readonly room?: number;
}

/** Whether all of it has room. The phones round each edge to a pixel, so what just fits can measure more. */
export const fits = ({ all, room }: Required<Heights>) => all <= room + 1;

/**
 * The heights once the text became `all` high. Where all of it had room before, that only said how high it
 * was, and not how much room there is. So the room is unknown until it is laid out again.
 */
export const became = ({ all: before, room }: Heights, all: number): Heights =>
  room === undefined || (before !== undefined && fits({ all: before, room }))
    ? { all }
    : { all, room };
