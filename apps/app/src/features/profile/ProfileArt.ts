// The one sticker of Profil's list that nothing else shows (D147), from the approved drawing.
import { Sticker } from "@stu/ui/Sticker";

export * as ProfileArt from "./ProfileArt.ts";

const { color, fill } = Sticker;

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
