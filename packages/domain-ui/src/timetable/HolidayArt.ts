// The stickers of the days without school (D147): what the holidays are for, by where they stand.
import { CivilDate, type CivilTime } from "@stu/core";
import { Sticker } from "@stu/ui/Sticker";
import * as Record from "effect/Record";

export * as HolidayArt from "./HolidayArt.ts";

const { circle, fill, stroke } = Sticker;

const { navy, yellow, yellowDark, coral, red, terracotta, cream, glass, white } = Sticker.color;

const pieces = {
  /** The winter holidays, before New Year. */
  snowman: [
    stroke(terracotta, 1.2, "M6.6 13.4L2.4 10.4M17.4 13.4L21.6 10.2"),
    fill(glass, circle(12, 17, 5.6)),
    fill(white, circle(12, 16.4, 5)),
    fill(white, circle(12, 8.6, 4)),
    fill(navy, "M8 5.6h8a.7.7 0 0 0 0-1.4h-1.4V1.2H9.4v3H8a.7.7 0 0 0 0 1.4Z"),
    fill(red, "M8.6 11C10.8 12.4 13.2 12.4 15.4 11L16 12.6C13.4 14.2 10.6 14.2 8 12.6Z"),
    fill(red, "M13.6 12.8l2.4 3.6-2 .8-1.8-4Z"),
    fill(navy, circle(10.5, 8, 0.65)),
    fill(navy, circle(13.5, 8, 0.65)),
    fill(terracotta, "M12 9l4.2.9L12 10.8Z"),
    fill(navy, circle(12, 16, 0.7)),
    fill(navy, circle(12, 18.8, 0.7)),
  ],
  /** The week of New Year's Eve. */
  rocket: [
    stroke(terracotta, 1.3, "M12 14v8"),
    fill(red, "M9 6.4h6V15H9Z"),
    fill(yellow, "M12 1L16 6.6H8Z"),
    stroke(cream, 1.3, "M9 9.4l6-1.6M9 12.8l6-1.6"),
    stroke(yellow, 1.2, "M4.4 4.4l1.6 1.4M3.6 9h2M19.6 4.4L18 5.8M20.4 9h-2"),
  ],
  /** The winter holidays' last week: the school bag (`DayArt.bag`) on its way back. */
  sled: [
    stroke("#C4303A", 1.2, "M10.1 3.64a1.9 1.9 0 0 1 3.8 0"),
    fill(
      "#C4303A",
      "M7.07 7.12h1.68v4.14h-.56a1.12 1.12 0 0 1-1.12-1.12ZM15.25 7.12h1.68v3.02a1.12 1.12 0 0 1-1.12 1.12h-.56Z",
    ),
    fill(
      coral,
      "M8.08 6.44a3.36 3.36 0 0 1 3.36-3.36h1.12a3.36 3.36 0 0 1 3.36 3.36v4.82a1.57 1.57 0 0 1-1.57 1.57h-4.7a1.57 1.57 0 0 1-1.57-1.57Z",
    ),
    fill(yellow, "M9.54 8.8h4.92v2.13a.78.78 0 0 1-.78.78h-3.36a.78.78 0 0 1-.78-.78Z"),
    stroke(yellowDark, 0.7, "M9.54 9.8h4.92"),
    fill(navy, circle(10.77, 6, 0.55)),
    fill(navy, circle(13.23, 6, 0.55)),
    stroke(navy, 0.6, "M11.33 7.23c.45.34.9.34 1.34 0"),
    stroke(terracotta, 1.4, "M5.8 15v4M16 15v4"),
    fill(red, "M2.6 12.8h16.6a1.2 1.2 0 0 1 0 2.4H2.6a1.2 1.2 0 0 1 0-2.4Z"),
    stroke(terracotta, 1.6, "M1.6 19.4H18.6C22 19.4 23.4 16.2 21.2 14.4"),
  ],
  /** Every other day off. */
  sun: [
    stroke(
      yellow,
      2.2,
      "M12 1.6v1.6M12 20.8v1.6M1.6 12h1.6M20.8 12h1.6M4.6 4.6l1.2 1.2M18.2 18.2l1.2 1.2M4.6 19.4l1.2-1.2M18.2 5.8l1.2-1.2",
    ),
    fill(yellow, circle(12, 12, 7)),
    fill(navy, "M5.8 9.4h5.5v1.4a2.6 2.6 0 0 1-5.2 0ZM12.7 9.4h5.5l-.3 1.4a2.6 2.6 0 0 1-5.2 0Z"),
    stroke(navy, 1.1, "M11 9.8h2"),
    stroke(navy, 1.2, "M9.4 15.4c1.6 1.2 3.6 1.2 5.2 0"),
  ],
} satisfies Record.ReadonlyRecord<string, ReadonlyArray<Sticker.Piece>>;

export type Name = keyof typeof pieces;

export const drawings = Record.map(pieces, Sticker.svg);

/** Whether snow lies in the picture of these holidays. */
export const isWinter = (name: Name) => name !== "sun";

/**
 * The sticker of a closure called `name` that ends on `until`, in the week from `monday`. Snow is for
 * the winter holidays, by their name or, as for "Ferien" and "Neujahr", by their dates.
 */
export const of = (name: string, monday: CivilTime.PlainDate, until: CivilTime.PlainDate): Name => {
  const { month, day } = monday;

  const winter =
    /weihnacht|winter/iu.test(name) || (month === 12 && day >= 18) || (month === 1 && day <= 4);

  if (!winter) return "sun";

  if (month === 12 && day >= 25) return "rocket";

  return CivilDate.order(until, CivilDate.addDays(monday, 6)) <= 0 ? "sled" : "snowman";
};
