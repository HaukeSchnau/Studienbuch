// The day's own stickers on the wave (D147), beside the subjects'.
import { Sticker } from "@stu/ui/Sticker";

export * as DayArt from "./DayArt.ts";

const { circle, fill, stroke, color } = Sticker;

/** A free period between two lessons: a steaming cup. */
export const free = Sticker.svg([
  fill(color.coral, "M4.4 9h12v6.6a5 5 0 0 1-5 5H9.4a5 5 0 0 1-5-5Z"),
  stroke(color.coral, 2, "M16.6 11h1.6a2.4 2.4 0 0 1 0 4.8h-1.8"),
  fill(color.cream, "M4.4 9h12v1.8h-12Z"),
  stroke(color.blueLight, 1.4, "M8 6.4C7 5 9 4 8 2.4M12.4 6.4c-1-1.4 1-2.4 0-4"),
]);

/** A day the school has no plan for: a school bag that waits. */
export const bag = Sticker.svg([
  stroke("#C4303A", 2, "M8.6 5.4a3.4 3.4 0 0 1 6.8 0"),
  fill("#C4303A", "M3.2 11.6h3V19h-1a2 2 0 0 1-2-2ZM17.8 11.6h3V17a2 2 0 0 1-2 2h-1Z"),
  fill(
    color.coral,
    "M5 10.4a6 6 0 0 1 6-6h2a6 6 0 0 1 6 6V19a2.8 2.8 0 0 1-2.8 2.8H7.8A2.8 2.8 0 0 1 5 19Z",
  ),
  fill(color.yellow, "M7.6 14.6h8.8v3.8a1.4 1.4 0 0 1-1.4 1.4H9a1.4 1.4 0 0 1-1.4-1.4Z"),
  stroke(color.yellowDark, 1.1, "M7.6 16.4h8.8"),
  fill(color.navy, circle(9.8, 9.6, 0.95)),
  fill(color.navy, circle(14.2, 9.6, 0.95)),
  stroke(color.navy, 1, "M10.8 11.8c.8.6 1.6.6 2.4 0"),
]);

/** The first day back while its lessons aren't published yet: a calendar with days to come. */
export const calendar = Sticker.svg([
  fill(
    color.cream,
    "M5 5h14a1.8 1.8 0 0 1 1.8 1.8v12.4A1.8 1.8 0 0 1 19 21H5a1.8 1.8 0 0 1-1.8-1.8V6.8A1.8 1.8 0 0 1 5 5Z",
  ),
  fill(color.red, "M5 5h14a1.8 1.8 0 0 1 1.8 1.8v3.4H3.2V6.8A1.8 1.8 0 0 1 5 5Z"),
  stroke(color.navy, 1.7, "M8 3.2v3.4M16 3.2v3.4"),
  fill(
    color.blueLight,
    "M6 12.4h2.8v2.4H6ZM10.6 12.4h2.8v2.4h-2.8ZM15.2 12.4H18v2.4h-2.8ZM6 16.6h2.8V19H6Z",
  ),
  fill(color.yellow, "M10.6 16.6h2.8V19h-2.8Z"),
]);

/** Christmas Eve, and the days up to it. */
export const tree = Sticker.svg([
  fill(color.terracotta, "M10.4 18h3.2v4h-3.2Z"),
  fill(color.greenDark, "M12 8L20.4 18.8H3.6Z"),
  fill(color.green, "M12 3.4L18.4 12.6H5.6Z"),
  fill(color.yellow, "M12 .4l1.2 2.3 2.5.3-1.8 1.8.4 2.5L12 6.1 9.7 7.3l.4-2.5L8.3 3l2.5-.3Z"),
  fill(color.red, circle(9.4, 10.4, 1.1)),
  fill(color.yellow, circle(14.4, 15.4, 1.2)),
  fill(color.blueLight, circle(8.6, 16, 1.2)),
  fill(color.coral, circle(13.4, 9.2, 0.9)),
]);
