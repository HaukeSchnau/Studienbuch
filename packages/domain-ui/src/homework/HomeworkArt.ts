// The sun of a finished afternoon, as a sticker (D85), from the approved prototype (D147).
import { Sticker } from "@stu/ui/Sticker";

export * as HomeworkArt from "./HomeworkArt.ts";

const { circle, fill, stroke } = Sticker;

const { navy, yellow } = Sticker.color;

export const sun = Sticker.svg([
  stroke(
    yellow,
    2.2,
    "M12 1.6v1.6M12 20.8v1.6M1.6 12h1.6M20.8 12h1.6M4.6 4.6l1.2 1.2M18.2 18.2l1.2 1.2M4.6 19.4l1.2-1.2M18.2 5.8l1.2-1.2",
  ),
  fill(yellow, circle(12, 12, 7)),
  fill(navy, "M5.8 9.4h5.5v1.4a2.6 2.6 0 0 1-5.2 0ZM12.7 9.4h5.5l-.3 1.4a2.6 2.6 0 0 1-5.2 0Z"),
  stroke(navy, 1.1, "M11 9.8h2"),
  stroke(navy, 1.2, "M9.4 15.4c1.6 1.2 3.6 1.2 5.2 0"),
]);
