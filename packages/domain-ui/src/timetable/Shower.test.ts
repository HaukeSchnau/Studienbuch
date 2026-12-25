import { describe, expect, it } from "@effect/vitest";

import { Shower } from "./Shower.ts";

const at = (seconds: number) => seconds * 1000;

/** Until when new flakes enter, in seconds. */
const ends = ({ from, blocks }: Shower.Shower) =>
  from / 1000 + Math.max(...blocks.map((block) => block.at + 1)) * Shower.seconds;

/** The blocks of `next` that `last` didn't have, and how far each is already in the sky, in blocks. */
const depths = (last: Shower.Shower, next: Shower.Shower, now: number) =>
  next.blocks
    .filter(({ id }) => next.from !== last.from || !last.blocks.some((block) => block.id === id))
    .map((block) => (now - next.from) / 1000 / Shower.seconds - block.at);

const crossing = 18;

describe("Shower", () => {
  const opened = Shower.resumed(Shower.initial, at(100));

  it("snows for 20 seconds once the Übersicht is in front, with flakes in the air from the start", () => {
    expect(ends(opened)).toBe(120);
    expect(opened.blocks.some((block) => block.at < 0)).toBe(true);
    expect(opened.rests).toBeUndefined();
  });

  it("is over once the last flake has crossed the sky, and not before", () => {
    expect(Shower.left(opened, at(100), crossing)).toBe(at(38));
    expect(Shower.ended(opened, at(137), crossing)).toBe(opened);
    expect(Shower.ended(opened, at(138), crossing).blocks).toEqual([]);
  });

  it.each([
    { touch: 101, name: "right after it began" },
    { touch: 113, name: "while it snows" },
    { touch: 119, name: "just before its last flakes enter" },
    { touch: 124, name: "while the last flakes fall" },
    { touch: 137, name: "just before it is over" },
  ])("goes on for about 20 seconds after a touch $name, from the top", ({ touch }) => {
    const longer = Shower.more(opened, at(touch));

    expect(ends(longer) - touch).toBeGreaterThanOrEqual(15);
    expect(ends(longer) - touch).toBeLessThanOrEqual(26);
    expect(longer.from).toBe(opened.from);
    expect(Math.max(...depths(opened, longer, at(touch)))).toBeLessThanOrEqual(0);
  });

  it("lets no flake appear in the air, whenever the student touches it or changes tabs", () => {
    let shower = opened;
    let deepest = Number.NEGATIVE_INFINITY;
    let most = 0;

    // Quick touches, pauses while the last flakes fall, and some long enough for the sky to empty.
    for (let step = 1, now = at(100); step < 400; step++) {
      now += at(step % 9 === 0 ? 47 : step % 4 === 0 ? 26.3 : 0.7);

      const before = Shower.ended(shower, now, crossing);
      const away = step % 3 === 0;
      const later = away ? now + at(5) : now;

      shower = away ? Shower.resumed(Shower.rested(before, now), later) : Shower.more(before, now);

      if (before.blocks.length > 0) {
        const kept = away ? { ...before, from: before.from + at(5) } : before;

        deepest = Math.max(deepest, ...depths(kept, shower, later));
      }

      most = Math.max(most, shower.blocks.length);
      now = later;
    }

    expect(deepest).toBeLessThanOrEqual(0);
    // However long the student plays, it draws no more.
    expect(most).toBeLessThanOrEqual(7);
  });

  it("stays the same shower while enough of it is left, so a drag draws nothing again", () => {
    const longer = Shower.more(opened, at(113));

    expect(Shower.more(longer, at(114))).toBe(longer);
  });

  it("starts from the top when the sky was empty", () => {
    const empty = Shower.ended(opened, at(200), crossing);
    const again = Shower.more(empty, at(200));

    expect(again.from).toBe(at(200));
    expect(Math.min(...again.blocks.map((block) => block.at))).toBe(0);
    expect(ends(again)).toBe(220);
  });

  it("rests where it is while another screen is in front, and goes on from there", () => {
    const resting = Shower.rested(opened, at(105));
    const back = Shower.resumed(resting, at(305));

    // Five seconds had fallen, and five have fallen now.
    expect(at(305) - back.from).toBe(at(105) - opened.from);
    expect(ends(back) - 305).toBeGreaterThanOrEqual(15);
  });

  it("starts nothing and ends nothing while another screen is in front", () => {
    const resting = Shower.rested(opened, at(105));
    const emptied = Shower.rested(Shower.ended(opened, at(200), crossing), at(201));

    expect(Shower.more(resting, at(205))).toBe(resting);
    expect(Shower.ended(resting, at(305), crossing)).toBe(resting);
    expect(Shower.more(emptied, at(205))).toBe(emptied);
  });
});
