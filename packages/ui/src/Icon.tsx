import { Vector, type VectorPath } from "./Vector.tsx";

// The few line glyphs our own content draws, on a 24-point grid: actions and controls. Chrome uses
// the platform's symbols, and states, subjects and grade kinds are stickers (Sticker.ts).
const stroked =
  (d: string) =>
  (color: string): ReadonlyArray<VectorPath> => [{ d, stroke: color, strokeWidth: 2.4 }];

const glyphs = {
  check: stroked("M5 12.5l4.5 4.5L19 7.5"),
  chevron: stroked("M9.5 6l6 6-6 6"),
  back: stroked("M14.5 6l-6 6 6 6"),
  /** There is more text, such as a homework's description. */
  lines: stroked("M5 7.5h14M5 12h14M5 16.5h8.5"),
  /** The Flutter app's way back: an arrow with its shaft. */
  arrowBack: stroked("M19.5 12h-15M11 5.5 4.5 12l6.5 6.5"),
  plus: stroked("M12 5v14M5 12h14"),
  alert: stroked("M12 7.5v6M12 17v.01"),
  alertCircle: stroked("M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M12 7.5v5M12 16.25v.01"),
  /** A bin, for deleting. */
  delete: stroked("M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10 11v5.5M14 11v5.5"),
  /** A pencil, for editing. */
  edit: stroked("M4.5 19.5l1-4.5L15.5 5a2.1 2.1 0 0 1 3 3l-10 10zM13.5 7l3 3"),
  /** A cross, for a step not done yet. */
  cross: stroked("M6.5 6.5l11 11M17.5 6.5l-11 11"),
  calendar: stroked(
    "M5.5 5.5h13a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1v-12a1 1 0 0 1 1-1zM4.5 10h15M8.5 3.5v4M15.5 3.5v4",
  ),
  clock: stroked("M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M12 7.5V12l3 2"),
  cloudOff: stroked(
    "M7 19h10a4 4 0 0 0 .7-7.94A6 6 0 0 0 6.1 10.6 4.25 4.25 0 0 0 7 19zM4 4l16 16",
  ),
  lock: stroked(
    "M8 11V8a4 4 0 0 1 8 0v3M6.5 11h11a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1z",
  ),
  /** A person with a key. */
  passkey: stroked(
    "M6 8a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0M3 19.5c.6-3 2.9-5 6.5-5 1.2 0 2.3.2 3.2.6M15.5 13a2 2 0 1 0 4 0a2 2 0 1 0-4 0M17.5 15v5.5M17.5 18h1.75M17.5 20.25h1.25",
  ),
  retry: stroked("M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5V9H15"),
  /** Someone's account. */
  person: stroked("M8 8a4 4 0 1 0 8 0a4 4 0 1 0-8 0M4.5 20c.8-3.6 3.7-6 7.5-6s6.7 2.4 7.5 6"),
  /** The notebook's key. */
  key: stroked(
    "M4.5 15.5a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0M10.5 13 19 4.5M16 7.5l2.5 2.5M18.5 5l2 2",
  ),
  /** An open book, for homework. */
  book: stroked(
    "M12 6.5C9.8 5 7.2 4.6 4.5 5.3v13c2.7-.7 5.3-.3 7.5 1.2 2.2-1.5 4.8-1.9 7.5-1.2v-13c-2.7-.7-5.3-.3-7.5 1.2zM12 6.5v13",
  ),
  /** A pulse line, for how this device runs. */
  pulse: stroked("M3 12h4l2.5-6 5 12 2.5-6h4"),
  /** An "i" in a circle, for what the app is. */
  info: stroked("M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M12 11v5.5M12 7.75v.01"),
  /** A speech bubble with an exclamation mark, legacy's feedback glyph. */
  chat: stroked(
    "M5.5 4.5h13a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1H10l-4.5 3.5V16a1 1 0 0 1-1-1V5.5a1 1 0 0 1 1-1zM12 7.5v3.5M12 13.25v.01",
  ),
  /** An envelope, for a mail to us. */
  mail: stroked(
    "M4.5 6h15a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zM4 7l8 6 8-6",
  ),
  /** A page with lines, for a text such as the Impressum. */
  document: stroked(
    "M6.5 3.5h7l4 4v12a1 1 0 0 1-1 1h-10a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1zM13.5 3.5v4h4M8.5 12h7M8.5 15.5h7",
  ),
  /** A phone, for a device of the account. */
  phone: stroked(
    "M8.5 2.5h7A1.5 1.5 0 0 1 17 4v16a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 7 20V4a1.5 1.5 0 0 1 1.5-1.5zM11 18.5h2",
  ),
  /** Two sheets, for copying a text. */
  copy: stroked(
    "M10.5 9h8a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5h-8A1.5 1.5 0 0 1 9 18.5v-8A1.5 1.5 0 0 1 10.5 9zM15 9V5.5A1.5 1.5 0 0 0 13.5 4h-8A1.5 1.5 0 0 0 4 5.5v8A1.5 1.5 0 0 0 5.5 15H9",
  ),
  /** A camera, for adding a photo. */
  camera: stroked(
    "M8.5 6L10 3.8h4L15.5 6H19a2 2 0 0 1 2 2v9.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zM8.3 12.6a3.7 3.7 0 1 0 7.4 0a3.7 3.7 0 1 0-7.4 0",
  ),
  /** A picture with a mountain, for photos that are there. */
  photo: stroked(
    "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM3.5 17l5.3-5.6 4 4 2.6-2.4 5.3 4.8M15.8 8.6v.01",
  ),
  /** A shield, for the privacy notice. */
  shield: stroked("M12 3.5l7 2.5v5.5c0 4.5-3 7.6-7 9-4-1.4-7-4.5-7-9V6zM9 12l2 2 4-4"),
};

export type IconName = keyof typeof glyphs;

export interface IconProps {
  readonly name: IconName;
  readonly color: string;
  readonly size?: number;
}

export function Icon({ name, color, size = 24 }: IconProps) {
  return <Vector width={size} height={size} viewBox="0 0 24 24" paths={glyphs[name](color)} />;
}
