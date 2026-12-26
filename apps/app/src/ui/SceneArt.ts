// The large drawings of a scene with little to say (D147), one object each.
import { Sticker } from "@stu/ui/Sticker";

export * as SceneArt from "./SceneArt.ts";

const { circle, fill, stroke, color } = Sticker;

/** "Passwort vergessen?": a memory like a sieve, and the password's dots that fell through. */
export const sieve = Sticker.svgWith(
  [
    stroke(color.navy, 1.9, "M14.29 4.55L21.79 1.22"),
    fill(color.blue, "M2.42 9.84L13.38 4.96A6 6.4 0 0 1 2.42 9.84Z"),
    stroke(color.blueLight, 1.7, "M2.05 10L13.75 4.8"),
    fill(color.navy, circle(6.6, 18, 1.15) + circle(12.4, 19.4, 1.15) + circle(18.2, 21.6, 1.15)),
  ],
  {
    holes:
      "M5.26 10.87A0.72 0.72 0 1 0 6.58 10.29A0.72 0.72 0 1 0 5.26 10.87M8.1 9.61A0.72 0.72 0 1 0 9.41 9.03A0.72 0.72 0 1 0 8.1 9.61M10.93 8.35A0.72 0.72 0 1 0 12.24 7.76A0.72 0.72 0 1 0 10.93 8.35M7.53 12.27A0.72 0.72 0 1 0 8.85 11.69A0.72 0.72 0 1 0 7.53 12.27M10.45 10.97A0.72 0.72 0 1 0 11.77 10.38A0.72 0.72 0 1 0 10.45 10.97",
  },
);

/** "Seite nicht gefunden": a page of a notebook that has flown away. */
export const plane = Sticker.svgWith(
  [
    fill(color.mist, "M22.6 1.8L12.7 11.6L12.9 16.6L15.26 13.11Z"),
    fill(color.white, "M22.6 1.8L6.6 8.2L10.6 10.6ZM22.6 1.8L12.7 11.6L18.8 15.2Z"),
    fill(color.blueLight, "M22.6 1.8L10.6 10.6L12.9 16.6L12.7 11.6Z"),
    stroke(
      color.blue,
      0.5,
      "M17.04 4.22L18.08 4.85M14.57 5.3L16.07 6.2M12.1 6.38L14.06 7.56M9.63 7.46L12.05 8.91M19.34 5.51L20.92 6.44M17.9 7.16L20.18 8.51M16.45 8.81L19.44 10.57M15 10.46L18.69 12.63",
    ),
  ],
  {
    trail:
      "M10.4 17C9.2 20.4 4 20.8 3.6 17.200C3.300 14.200 8 13.800 7.800 17.600C7.600 20.800 4.600 22.600 0 22.400",
  },
);

/** "Konto anlegen": a locker of one's own at school, with the backpack in it. */
export const locker = Sticker.svg([
  fill(color.teal, "M8.6 1h12a1.4 1.4 0 0 1 1.4 1.4v19.2a1.4 1.4 0 0 1 -1.4 1.4h-12Z"),
  fill(color.navy, "M9.6 3h10.4v18h-10.4Z"),
  fill(color.teal, "M9.6 7h10.4v1.1h-10.4Z"),
  fill(color.tealLight, "M9 1.600 2.200 3.400a.8.8 0 0 0 -.6.8v17.600a.8.8 0 0 0 1 .8L9 21.600Z"),
  stroke(color.navy, 0.8, "M3.800 6.400l3-.6M3.800 8.200l3-.6M3.800 10l3-.6"),
  stroke(color.yellowDark, 1.2, "M3.600 13.400v2.200"),
  stroke("#C4303A", 1, "M13.7 12A1.7 1.7 0 0 1 17.1 12"),
  fill(
    "#C4303A",
    "M11 15.1L12.5 15.1L12.5 18.8L12 18.8A1 1 0 0 1 11 17.8ZM18.3 15.1L19.8 15.1L19.8 17.8A1 1 0 0 1 18.8 18.8L18.3 18.8Z",
  ),
  fill(
    color.coral,
    "M11.9 14.5A3 3 0 0 1 14.9 11.5L15.9 11.5A3 3 0 0 1 18.9 14.5L18.9 18.8A1.4 1.4 0 0 1 17.5 20.2L13.3 20.2A1.4 1.4 0 0 1 11.9 18.8Z",
  ),
  fill(
    color.yellow,
    "M13.2 16.6L17.6 16.6L17.6 18.5A0.7 0.7 0 0 1 16.9 19.2L13.9 19.2A0.7 0.7 0 0 1 13.2 18.5Z",
  ),
  stroke(color.yellowDark, 0.55, "M13.2 17.5L17.6 17.5"),
  fill(color.navy, circle(14.3, 14.1, 0.5) + circle(16.5, 14.1, 0.5)),
  stroke(color.navy, 0.5, "M14.8 15.2C15.2 15.5 15.6 15.5 16 15.2"),
]);
