// How the slip's stickers share its width: in one row while they stay large enough to tell apart, else
// in rows of about the same length.

export * as StickerRows from "./StickerRows.ts";

const largest = 28;

const smallest = 22;

/** Between two stickers, in points. */
export const gap = 6;

/** How many of `count` stickers stand in a row `width` points wide, and how large they are. */
export const fit = (count: number, width: number, rows = 1): { perRow: number; size: number } => {
  const perRow = Math.max(1, Math.ceil(count / rows));
  const size = Math.floor((width - (perRow - 1) * gap) / perRow);

  return size >= smallest || perRow === 1
    ? { perRow, size: Math.min(largest, Math.max(smallest, size)) }
    : fit(count, width, rows + 1);
};
