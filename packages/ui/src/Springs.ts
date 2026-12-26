// The new look's springs (roadmap design/new-look.md, "Motion"), one per thing that moves. The phones
// run them through `useSpring`, and the web gets the same curve as a CSS easing from `css`.
export * as Springs from "./Springs.ts";

/** Reanimated's `stiffness` and `damping`, with a mass of 1. */
export interface Spring {
  readonly stiffness: number;
  readonly damping: number;
}

export const springs = {
  /** A week, or any page of a `Pager`, settles with the finger's speed. */
  page: { stiffness: 230, damping: 27 },
  sheetOpen: { stiffness: 260, damping: 27 },
  sheetClose: { stiffness: 240, damping: 30 },
  /** A lesson's sticker flies into the sheet, and back. */
  stickerOut: { stiffness: 210, damping: 21 },
  stickerBack: { stiffness: 260, damping: 24 },
  /** A tapped weekday grows. */
  weekday: { stiffness: 300, damping: 25 },
  /** The tab bar's highlight moves to the chosen tab. */
  tab: { stiffness: 300, damping: 23 },
  /** The Halbjahr switch. */
  term: { stiffness: 380, damping: 28 },
  /** Stickers land on the wave, 75 ms apart. */
  land: { stiffness: 420, damping: 19 },
  /** The day marker returns to now. */
  marker: { stiffness: 120, damping: 17 },
  /** The day marker follows the mouse. */
  mouse: { stiffness: 300, damping: 32 },
  /** A row closes, such as a homework that is done. */
  rowClose: { stiffness: 260, damping: 28 },
  /** A row that was swiped springs back. */
  rowBack: { stiffness: 380, damping: 26 },
  /** Grade stickers move to a new Halbjahr. */
  grade: { stiffness: 190, damping: 15 },
  /** A dial runs out to the value it rests on. */
  dial: { stiffness: 240, damping: 26 },
  /** A photo flies up into the hand, and back to its place. */
  photoUp: { stiffness: 240, damping: 24 },
  photoDown: { stiffness: 260, damping: 28 },
  /** A lifted photo gets larger or smaller, or springs back after a drag. */
  photoMove: { stiffness: 260, damping: 26 },
  /** What was pressed springs back. */
  release: { stiffness: 420, damping: 19 },
} as const satisfies Record<string, Spring>;

export type SpringName = keyof typeof springs;

/**
 * Springs that take more than a second to settle, for what goes its way while the student reads on. Both
 * platforms step them frame by frame, so `css` doesn't take them.
 */
export const slow = {
  /** The backpack walks one stretch of the way in. */
  walk: { stiffness: 46, damping: 12 },
  /** The Notfallkarte turns over. */
  turn: { stiffness: 120, damping: 14 },
  /** What hangs on a ring swings out. */
  swing: { stiffness: 46, damping: 1.5 },
} as const satisfies Record<string, Spring>;

export type SlowName = keyof typeof slow;

/** How fast a spring calms down and how fast it swings. Each one of the table swings past its target. */
function rates({ stiffness, damping }: Spring) {
  const decay = damping / 2;

  return { decay, swing: Math.sqrt(stiffness - decay ** 2) };
}

/**
 * Where a spring is `seconds` after it starts, from 0 to its target 1. `speed` is its speed at the
 * start, in ways to go per second.
 */
export function position(spring: Spring, seconds: number, speed = 0) {
  const { decay, swing } = rates(spring);

  return (
    1 -
    Math.exp(-decay * seconds) *
      (Math.cos(swing * seconds) + ((decay - speed) / swing) * Math.sin(swing * seconds))
  );
}

/** Close enough to the target to stop: half a point on a phone's width. */
const settled = 0.001;

/** One stop of the easing per frame at 60 Hz. */
const frame = 1 / 60;

/** How many frames a spring takes to settle, from `speed` in ways to go per second. */
function framesOf(spring: Spring, speed: number) {
  const { decay, swing } = rates(spring);
  const reach = Math.hypot(1, (decay - speed) / swing);

  return Math.ceil(Math.log(reach / settled) / decay / frame);
}

const millis = (frames: number) => Math.round(frames * frame * 1000);

/** Milliseconds a spring takes from rest, for what has to wait until it has settled. */
export const takes = (name: SpringName) => millis(framesOf(springs[name], 0));

/**
 * A spring as a CSS transition: `transition-duration` and `transition-timing-function`. `speed` is
 * the finger's at release, in ways to go per second.
 */
export function css(name: SpringName, speed = 0) {
  const spring = springs[name];
  const frames = framesOf(spring, speed);

  const stops = Array.from({ length: frames }, (_, index) =>
    position(spring, index * frame, speed).toFixed(3),
  );

  return {
    transitionDuration: `${String(millis(frames))}ms`,
    transitionTimingFunction: `linear(${stops.join(",")},1)`,
  };
}
