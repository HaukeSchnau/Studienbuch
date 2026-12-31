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

const letter = [
  fill(
    color.blueLight,
    "M2.4 5.4h19.2a1.4 1.4 0 0 1 1.4 1.4v10.8a1.4 1.4 0 0 1-1.4 1.4H2.4A1.4 1.4 0 0 1 1 17.6V6.8a1.4 1.4 0 0 1 1.4-1.4Z",
  ),
  fill(color.glass, "M1.6 6L12 14.2 22.4 6a1.4 1.4 0 0 0-.8-.6H2.4a1.4 1.4 0 0 0-.8.6Z"),
  stroke(color.blue, 1.2, "M1.6 6.2L12 14.4 22.4 6.2"),
  fill(color.red, circle(12, 13.4, 2)),
];

/** The email address: a closed letter. */
export const mail = Sticker.svg(letter);

/** The email address goes. */
export const mailOff = Sticker.svg([
  ...letter,
  fill(color.white, circle(19, 17.4, 5)),
  fill(color.red, circle(19, 17.4, 4.1)),
  stroke(color.white, 1.7, "M17 17.4h4"),
]);

/** Writing the code down. */
export const pencil = Sticker.svg([
  fill(color.yellow, "M5.2 14.8 15.6 4.4l4 4L9.2 18.8Z"),
  fill(color.wood, "M5.2 14.8l4 4-6 2Z"),
  fill(color.navy, "M4 18.5l1.5 1.5-2.3.8Z"),
  fill(color.coral, "M16.8 3.2a1.8 1.8 0 0 1 2.5 0l1.5 1.5a1.8 1.8 0 0 1 0 2.5l-1.2 1.2-4-4Z"),
  stroke(color.yellowDark, 1.1, "M7.4 16.8 17.6 6.6"),
]);

/** The card as a PDF. */
export const sheet = Sticker.svg([
  fill(
    color.white,
    "M5 2.6h9l5 5v13a1.4 1.4 0 0 1-1.4 1.4H5a1.4 1.4 0 0 1-1.4-1.4V4A1.4 1.4 0 0 1 5 2.6Z",
  ),
  fill(color.mist, "M14 2.6l5 5h-3.6A1.4 1.4 0 0 1 14 6.2Z"),
  stroke(color.blue, 1.5, "M6.6 9.4h5M6.600 12.600h8.600"),
  stroke(color.red, 2, "M8.400 17.200l2 2 4-4.400"),
]);

/** The password manager: a safe. */
export const safe = Sticker.svg([
  fill(
    color.blue,
    "M4 3h16a1.6 1.6 0 0 1 1.6 1.6v13.2a1.6 1.6 0 0 1-1.6 1.6H4a1.6 1.6 0 0 1-1.6-1.6V4.6A1.6 1.6 0 0 1 4 3Z",
  ),
  fill(color.blueLight, "M5 5.6h14v11.2H5Z"),
  stroke(color.navy, 1.5, circle(12, 11.2, 3)),
  stroke(color.navy, 1.3, "M12 9.4v3.6M10.2 11.2h3.6"),
  stroke(color.navy, 1.8, "M6 20.4v1M18 20.4v1"),
]);

/** The notebook's lock. */
export const lock = Sticker.svg([
  stroke("#56667C", 2.4, "M7.6 11V8a4.4 4.4 0 0 1 8.8 0v3"),
  fill(
    color.yellow,
    "M5.4 10.2h13.2a1.8 1.8 0 0 1 1.8 1.8v7.6a1.8 1.8 0 0 1-1.8 1.8H5.4a1.8 1.8 0 0 1-1.8-1.8V12a1.8 1.8 0 0 1 1.8-1.8Z",
  ),
  fill(color.navy, circle(12, 14.8, 1.6)),
  stroke(color.navy, 1.5, "M12 15.4v2.6"),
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
