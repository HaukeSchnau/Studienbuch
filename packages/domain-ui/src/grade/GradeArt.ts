// The three kinds of grade (domain.md 2.5) as stickers (D85). GradeMarker draws them on a blob.
import { Sticker } from "@stu/ui/Sticker";
import * as Record from "effect/Record";

export * as GradeArt from "./GradeArt.ts";

const { circle, fill, stroke } = Sticker;

const { navy, blue, blueLight, yellow, yellowDark, red, glass, white } = Sticker.color;

const pieces = {
  /** Gesamtnote: a medal. */
  Overall: [
    fill(red, "M6.4 1.8h4L13 9.6H9.4Z"),
    fill(blue, "M17.6 1.8h-4L11 9.6h3.6Z"),
    fill(yellow, circle(12, 15.2, 6.4)),
    stroke(yellowDark, 1.7, "M10.4 13.2l1.8-1.4v6.8"),
  ],
  /** Mündlich: a speech bubble. */
  Oral: [
    fill(
      blue,
      "M5 3.6h14a3 3 0 0 1 3 3v7.2a3 3 0 0 1-3 3h-6.2L8 21.2v-4.4H5a3 3 0 0 1-3-3V6.6a3 3 0 0 1 3-3Z",
    ),
    fill(white, circle(7.6, 10.2, 1.4)),
    fill(white, circle(12, 10.2, 1.4)),
    fill(white, circle(16.4, 10.2, 1.4)),
  ],
  /** Schriftlich: an exam sheet with a red tick. */
  Written: [
    fill(glass, "M5.6 2.4h9.6L19 6.2v15.4H5.6Z"),
    fill(blueLight, "M15.2 2.4v3.8H19Z"),
    stroke(navy, 1, "M8.4 9h7.2M8.4 12h7.2M8.4 15h3.4"),
    stroke(red, 1.8, "M12.8 17.6l1.8 1.8 3.4-4"),
  ],
} satisfies Record.ReadonlyRecord<string, ReadonlyArray<Sticker.Piece>>;

export type Kind = keyof typeof pieces;

export const drawings = Record.map(pieces, Sticker.svg);
