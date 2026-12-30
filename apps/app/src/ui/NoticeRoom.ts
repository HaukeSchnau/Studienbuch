/**
 * How much of the window the notices above the screens take (`Banner`). All of them share a third, and
 * more only where a small phone's large text wraps the ways out. So the page below and its tabs stay
 * usable, whatever the notices say.
 */
export * as NoticeRoom from "./NoticeRoom.ts";

import { Tokens } from "@stu/ui/Tokens";

/** About two lines of a phone's width. A longer text gets the full width, its way out below. */
const twoLines = 100;

/** The lines of a notice that show at least, also where they take more than its share. */
const fewest = 2;

/** What a sheet needs at the usual text size to show a field and the button below it. */
const fieldAndButton = 4 * Tokens.layout.minTarget;

/** How tall Android's keyboard is on a phone at most, with the three buttons below it. */
const keyboard = 340;

/** How far a notice's words grow, as headings do. Larger ones would leave a small phone no page. */
export const mostScale = 2;

export interface Frame {
  /** The window's height. */
  readonly height: number;
  /** How many times its usual size the reader's text is. */
  readonly fontScale: number;
  /** `useLargeFont`: words this large need the whole width. */
  readonly large: boolean;
  /** What the notice keeps off at the top. */
  readonly top: number;
  /** The height of the notices above this one. */
  readonly above: number;
}

/** All notices' share of a window this high. */
export const all = (height: number) => height / 3;

/**
 * Whether the way out stands below the text. Beside large text it would leave the words no width. Else,
 * in a low window, side by side leaves the page more.
 */
export const isStacked = (text: string, { height, large }: Frame) =>
  large || (height >= Tokens.layout.leastHeight && text.length > twoLines);

const scaleOf = ({ fontScale }: Frame) => Math.min(fontScale, mostScale);
const lineOf = (frame: Frame) => Tokens.type.subhead.line * scaleOf(frame);

const linesBeside = (wayOut: number, text: string, frame: Frame) => {
  const below = isStacked(text, frame) && wayOut > 0 ? Tokens.space.sm + wayOut : 0;
  const rest = all(frame.height) - frame.above - frame.top - 2 * Tokens.space.md - below;

  return rest / lineOf(frame);
};

/** Whether the first lines of a notice find no place under those above, so it waits until they are gone. */
export const waits = (text: string, frame: Frame) =>
  frame.above > 0 && linesBeside(Tokens.layout.minTarget, text, frame) < fewest;

/**
 * Whether a notice that ends at `bottom` leaves a sheet below it too little to type in once the keyboard
 * opens. The sheet keeps `inset`, the window's own at the top, free below the notice.
 */
export const stepsAside = (bottom: number, inset: number, frame: Frame) =>
  frame.height - keyboard - bottom - inset < fieldAndButton * scaleOf(frame);

/**
 * How tall the text may be above a way out of the height `wayOut`. The last line is cut in half, which
 * shows that the text goes on. Android's large lines are lower than this counts, and its scroll bar
 * shows it there.
 */
export const textHeight = (text: string, wayOut: number, frame: Frame) =>
  lineOf(frame) * (Math.max(fewest, Math.round(linesBeside(wayOut, text, frame) - 0.5)) + 0.5);
