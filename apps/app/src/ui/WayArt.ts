// The stickers of the way in (D147): what the student gets and keeps in the backpack.
import { Sticker } from "@stu/ui/Sticker";

export * as WayArt from "./WayArt.ts";

const { circle, fill, stroke, color } = Sticker;

const cardRed = "#C4303A";

/** The passkey: a key, lying with its teeth to the right. */
export const key = Sticker.svg([
  fill(color.yellow, circle(7.4, 12, 5.4)),
  fill(color.yellow, "M11.4 10.4h10.4v3.2h-1.6v3h-3v-3h-1.4v2h-2.6v-2h-1.8Z"),
  fill(color.yellowDark, circle(6.6, 12, 1.9)),
  stroke(color.cream, 1.1, "M4.6 8.8A4.6 4.6 0 0 1 8 7.6"),
]);

/** The ring a key hangs on. */
export const ring = Sticker.svg([stroke("#7D8DA3", 1.3, circle(12, 12, 9.6))]);

/** The email address: a closed letter. */
export const mail = Sticker.svg([
  fill(
    color.blueLight,
    "M2.4 5.4h19.2a1.4 1.4 0 0 1 1.4 1.4v10.8a1.4 1.4 0 0 1-1.4 1.4H2.4A1.4 1.4 0 0 1 1 17.6V6.8a1.4 1.4 0 0 1 1.4-1.4Z",
  ),
  fill(color.glass, "M1.6 6L12 14.2 22.4 6a1.4 1.4 0 0 0-.8-.6H2.4a1.4 1.4 0 0 0-.8.6Z"),
  stroke(color.blue, 1.2, "M1.6 6.2L12 14.4 22.4 6.2"),
  fill(color.red, circle(12, 13.4, 2)),
]);

/** The Notfallkarte. */
export const card = Sticker.svg([
  fill(
    color.coral,
    "M3 4.6h18a1.8 1.8 0 0 1 1.8 1.8v11.2a1.8 1.8 0 0 1-1.8 1.8H3a1.8 1.8 0 0 1-1.8-1.8V6.4A1.8 1.8 0 0 1 3 4.6Z",
  ),
  fill(color.white, "M3.6 7h6.2v7H3.6Z"),
  fill(cardRed, circle(6.7, 9.6, 1.5)),
  fill(cardRed, "M4.4 14c.2-1.8 1.2-2.6 2.3-2.6S8.8 12.2 9 14Z"),
  stroke(color.cream, 1.5, "M12.4 8.2h7.4M12.4 11.2h5M4 16.8h15.8"),
]);
