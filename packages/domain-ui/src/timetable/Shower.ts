export * as Shower from "./Shower.ts";

/**
 * Snow that ends by itself. It comes in blocks of ten seconds, which hang above each other and fall
 * together. A touch hangs more on top, so what falls already never jumps, and nothing appears in the
 * air. Without blocks the sky is empty.
 */
export interface Shower {
  /** When it started, in the milliseconds of `performance.now()`. */
  readonly from: number;
  readonly blocks: ReadonlyArray<Block>;
  /** Since when it rests, while another screen is in front. */
  readonly rests?: number;
}

export interface Block {
  readonly id: number;
  /** When it starts to enter the sky from the top, in blocks since `from`. */
  readonly at: number;
}

/** The seconds of snow in one block. */
export const seconds = 10;

/** The Übersicht opens with snow in the air, for the finest flakes in the tallest hero. */
export const initial: Shower = {
  from: 0,
  blocks: [-3, -2, -1, 0, 1].map((at, id) => ({ id, at })),
  rests: 0,
};

/** The blocks a flake takes across the tallest hero, at the most. */
const across = 3;

/** A later block is drawn a moment after the touch, so it starts that much above the sky. */
const lead = 0.05;

/** Blocks since it started. */
const age = ({ from }: Shower, now: number) => (now - from) / 1000 / seconds;

const endOf = (blocks: ReadonlyArray<Block>) =>
  Math.max(...blocks.map(({ at }) => at + 1), Number.NEGATIVE_INFINITY);

/** Snow for about 20 more seconds. While it rests, nothing changes. */
export const more = (shower: Shower, now: number): Shower => {
  if (shower.rests !== undefined) return shower;

  if (shower.blocks.length === 0) {
    return {
      from: now,
      blocks: [
        { id: 0, at: 0 },
        { id: 1, at: 1 },
      ],
    };
  }

  const passed = age(shower, now);

  if (endOf(shower.blocks) >= passed + 1.5) return shower;

  // What has left the sky needs no drawing any more.
  const blocks = shower.blocks.filter(({ at }) => at + 1 + across > passed);
  let id = Math.max(...shower.blocks.map((block) => block.id));

  while (endOf(blocks) < passed + 1.5) {
    id += 1;
    blocks.push({ id, at: Math.max(endOf(blocks), passed + lead) });
  }

  return { ...shower, blocks };
};

/** It stops where it is. */
export const rested = (shower: Shower, now: number): Shower => ({ rests: now, ...shower });

/** It goes on from where it rested, for about 20 seconds. */
export const resumed = ({ from, blocks, rests }: Shower, now: number): Shower =>
  more({ from: rests === undefined ? from : from + now - rests, blocks }, now);

/** The milliseconds until its last flake has crossed the sky, which takes that one `crossing` seconds. */
export const left = ({ from, blocks }: Shower, now: number, crossing: number) =>
  Math.max(0, (endOf(blocks) * seconds + crossing) * 1000 - (now - from));

/** The empty sky, if its last flake has fallen. A touch may have come first. */
export const ended = (shower: Shower, now: number, crossing: number): Shower =>
  shower.rests !== undefined || left(shower, now, crossing) > early
    ? shower
    : { from: now, blocks: [] };

/** A timer may fire a little before its time. */
const early = 20;
