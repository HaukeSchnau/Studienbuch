// The four states a record shows beside its words, as stickers (D85). StatusSticker draws one.
import { Sticker } from "@stu/ui/Sticker";
import * as Record from "effect/Record";

export * as StatusArt from "./StatusArt.ts";

const { circle, fill, stroke } = Sticker;

const { navy, greenDark, blue, yellow, yellowDark, amber, coral, red, wood, white } = Sticker.color;

const triangle = "M10.3 4.4a2 2 0 0 1 3.4 0l7.5 13a2 2 0 0 1-1.7 3H4.5a2 2 0 0 1-1.7-3Z";

// The dark green keeps the white tick at 4.5:1, which the brand green doesn't. The yellow triangle
// is 1.6:1 on a white card, so it gets a rim 0.8 units wide that holds 4.1:1.
const pieces = {
  /** Bestätigt, abgesichert, entschuldigt. */
  confirmed: [
    fill(greenDark, circle(12, 12, 8.6)),
    stroke(white, 2.3, "M8 12.4L10.8 15.2L16.2 9.2"),
  ],
  /** A signature or an excuse that isn't there. */
  missing: [fill(red, circle(12, 12, 8.6)), stroke(white, 2.3, "M9 9L15 15M15 9L9 15")],
  /** Something the student has to do. */
  attention: [
    stroke(amber, 1.6, triangle),
    fill(yellow, triangle),
    stroke(navy, 2.2, "M12 9.4V13.8"),
    fill(navy, circle(12, 16.9, 1.2)),
  ],
  /** A change waiting for the network. */
  waiting: [
    fill(blue, "M7.2 19.2h10a4 4 0 0 0 .7-7.94A6 6 0 0 0 6.1 10.8 4.25 4.25 0 0 0 7.2 19.2Z"),
    stroke(white, 1.8, "M12 16.6v-5M9.9 13.6 12 11.5l2.1 2.1"),
  ],
} satisfies Record.ReadonlyRecord<string, ReadonlyArray<Sticker.Piece>>;

export type Status = keyof typeof pieces;

export const drawings = Record.map(pieces, Sticker.svg);

/** The pencil that lies where someone still has to sign, its tip at the lower left. */
export const pencil = Sticker.svg([
  fill(yellow, "M15.2 3.4l5.4 5.4L9.4 20 4 14.6Z"),
  fill(yellowDark, "M17.9 6.1l2.7 2.7L9.4 20l-2.7-2.7Z"),
  fill(coral, "M17 1.6a2 2 0 0 1 2.8 0L22.4 4.2a2 2 0 0 1 0 2.8L20.6 8.8 15.2 3.4Z"),
  fill(wood, "M4 14.6L9.4 20 2 22Z"),
  fill(navy, "M2.9 18.9L5.1 21.1 2 22Z"),
]);
