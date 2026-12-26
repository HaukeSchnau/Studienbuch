// The stickers of Profil's lists that nothing else shows (D147), so no subject's picture stands there.
import { Sticker } from "@stu/ui/Sticker";

export * as ProfileArt from "./ProfileArt.ts";

const { circle, color, fill, stroke } = Sticker;

/** Feedback: a speech bubble with a heart. */
export const talk = Sticker.svg([
  fill(
    color.blue,
    "M4 3.6h16a2.4 2.4 0 0 1 2.4 2.4v8.4a2.4 2.4 0 0 1-2.4 2.4h-8.4L7 21v-4.2H4a2.4 2.4 0 0 1-2.4-2.4V6A2.4 2.4 0 0 1 4 3.6Z",
  ),
  fill(
    color.white,
    "M12 14.2C8.8 12 7.6 10.7 7.6 9.2a2.2 2.2 0 0 1 4.4-.7 2.2 2.2 0 0 1 4.4.7c0 1.5-1.2 2.8-4.4 5Z",
  ),
]);

/** Studienbuch itself: the notebook of the app's icon, with its rings, its label and a loose page. */
export const notebook = Sticker.svg([
  fill(color.mist, "M15 4.600l7.400 4.200-6.200 11.400-4-2.200Z"),
  stroke(color.blueLight, 0.9, "M17.400 8.600l2.600 1.500M17 12l1.200.7"),
  fill(
    color.navy,
    "M5 2.200h11a1.200 1.200 0 0 1 1.200 1.200v17.200a1.200 1.200 0 0 1-1.200 1.200H5Z",
  ),
  fill(color.white, "M8.200 6.200h6v4.400h-6Z"),
  stroke(color.green, 1, "M9.800 7.800h2.800M9.800 9.200h2.800"),
  stroke("#7D8DA3", 1.2, "M3.400 5.200h3M3.400 9.600h3M3.400 14h3M3.400 18.400h3"),
]);

/** The licences: a sheet with a seal. */
export const sealed = Sticker.svg([
  fill(
    color.cream,
    "M4.600 2h12.800a1.200 1.200 0 0 1 1.200 1.200v17.400a1.200 1.200 0 0 1-1.200 1.200H4.600a1.200 1.200 0 0 1-1.200-1.200V3.200A1.200 1.200 0 0 1 4.600 2Z",
  ),
  stroke(color.terracotta, 1.3, "M6.800 6h8.400M6.800 9.200h8.400M6.800 12.400h3.400"),
  fill(color.blue, "M14 17.400l-1.200 5.400 3-1.400 3 1.400-1.200-5.400Z"),
  fill(color.red, circle(15.8, 15.6, 3.7)),
  fill(color.yellow, circle(15.8, 15.6, 1.7)),
]);

/** Diagnose: a magnifying glass that finds a pulse. */
export const pulse = Sticker.svg([
  stroke(color.navy, 3, "M16.4 16.4l5 5"),
  fill(color.blue, circle(10, 10, 8.4)),
  fill(color.glass, circle(10, 10, 6.2)),
  stroke(color.red, 1.4, "M5.6 10.4h2l1.6-3.600 2 6.400 1.400-2.800h1.800"),
]);
