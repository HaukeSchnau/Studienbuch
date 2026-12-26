// How a lifted picture lies in the window and what a finger does with it, apart from what moves it:
// Lightbox.tsx runs this on the phones' UI thread, Lightbox.web.tsx in the browser.

import type { ReactNode } from "react";

/** A place in the window, in points. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** A picture that can be lifted. Its size is in pixels. */
export interface Lifted {
  readonly id: string;
  readonly uri: string;
  readonly width: number;
  readonly height: number;
  readonly label: string;
}

export interface LightboxProps {
  /** Its name for screen readers. */
  readonly label: string;
  readonly pictures: ReadonlyArray<Lifted>;
  readonly index: number;
  /** What the system's bars take of the window. */
  readonly insets: { readonly top: number; readonly bottom: number };
  /** Where a picture lies on the page, so it flies up from there and back. */
  readonly from: (id: string) => Promise<Box | undefined>;
  readonly large: boolean;
  /** It goes back "down" to its place, or falls "away" for good. `onGone` follows either. */
  readonly leaving?: "down" | "away" | undefined;
  readonly onTurn: (index: number) => void;
  /** Two fingers or two taps changed its size. */
  readonly onLarge: (large: boolean) => void;
  /** It was pulled down, or the way back was pressed. */
  readonly onPutDown: () => void;
  readonly onGone: () => void;
  /** Its bars, which do with buttons what the fingers do. They fade while it is pulled down. */
  readonly children: ReactNode;
}

/** What the bars above and below a picture take, besides the screen's own insets. */
const bars = { top: 60, bottom: 96 };

/** Where a picture of `width` by `height` lies whole, between the bars. */
export function placed(
  picture: { readonly width: number; readonly height: number },
  window: { readonly width: number; readonly height: number },
  insets: { readonly top: number; readonly bottom: number },
): Box {
  const top = insets.top + bars.top;
  const room = Math.max(1, window.height - top - insets.bottom - bars.bottom);
  const scale = Math.min(window.width / picture.width, room / picture.height);
  const [width, height] = [picture.width * scale, picture.height * scale];

  return { left: (window.width - width) / 2, top: top + (room - height) / 2, width, height };
}

/** How much larger "Größer" and two taps make it, and how far two fingers go. */
export const larger = 2.2;

export const largest = 5;

/** What letting go does: the picture goes back down, the next or the one before comes, or neither. */
export type Release = "down" | "next" | "previous" | "stays";

/** Reads a drag of a picture that isn't enlarged, by how far and how fast it went. */
export function released(
  { x, y, speed }: { readonly x: number; readonly y: number; readonly speed: number },
  has: { readonly previous: boolean; readonly next: boolean },
): Release {
  "worklet";

  if (Math.abs(y) > Math.abs(x)) {
    return Math.abs(y) > 110 || Math.abs(speed) > 900 ? "down" : "stays";
  }

  if (Math.abs(x) <= 70) return "stays";

  return x < 0 ? (has.next ? "next" : "stays") : has.previous ? "previous" : "stays";
}

/** How far an enlarged picture may move from the middle before the window shows what is beside it. */
export function reach(size: number, scale: number, room: number) {
  "worklet";

  return Math.max(0, (size * scale - room) / 2);
}

export function within(value: number, most: number) {
  "worklet";

  return Math.min(most, Math.max(-most, value));
}
