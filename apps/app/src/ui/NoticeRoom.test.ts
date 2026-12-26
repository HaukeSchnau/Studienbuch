import { assert, describe, it } from "@effect/vitest";
import { Tokens } from "@stu/ui/Tokens";

import { NoticeRoom } from "./NoticeRoom.ts";

const long = "Du bist auf diesem Gerät abgemeldet. ".repeat(5);
const row = Tokens.layout.minTarget;

const small = { height: 568, fontScale: 1, large: false, top: 20, above: 0 };
const largest = { ...small, fontScale: 3.1, large: true };

/** How tall the whole notice is whose text goes on. */
const heightOf = (wayOut: number, frame: NoticeRoom.Frame) =>
  frame.top +
  2 * Tokens.space.md +
  NoticeRoom.textHeight(long, wayOut, frame) +
  (NoticeRoom.isStacked(long, frame) ? Tokens.space.sm + wayOut : 0);

describe("NoticeRoom", () => {
  it.each([
    { name: "a small phone", frame: small, wayOut: row, most: 0.38 },
    { name: "a small phone at the largest text", frame: largest, wayOut: row, most: 0.38 },
    {
      name: "a phone at the largest text",
      frame: { ...largest, height: 852, top: 59 },
      wayOut: row,
      most: 0.36,
    },
    { name: "two rows of ways out", frame: { ...largest, height: 667 }, wayOut: 112, most: 0.41 },
    {
      name: "a phone held sideways",
      frame: { ...small, height: 375, top: 0 },
      wayOut: row,
      most: 0.36,
    },
  ])("on $name a long notice takes about a third", ({ frame, wayOut, most }) => {
    const share = heightOf(wayOut, frame) / frame.height;

    assert.isAtLeast(share, 0.25);
    assert.isAtMost(share, most);
  });

  it("a small phone at the largest text shows two lines and a half", () => {
    const line = Tokens.type.subhead.line * NoticeRoom.mostScale;

    assert.strictEqual(NoticeRoom.textHeight(long, row, largest), 2.5 * line);
  });

  it("the way out of a short notice stands beside it, and below it at large text", () => {
    assert.isFalse(NoticeRoom.isStacked("Kurz gesagt.", small));
    assert.isTrue(NoticeRoom.isStacked("Kurz gesagt.", largest));
  });

  it.each([
    { name: "the first notice never waits", frame: largest, waits: false },
    {
      name: "a phone has no room for a second",
      frame: { ...small, height: 852, above: 200 },
      waits: true,
    },
    { name: "a tablet has", frame: { ...small, height: 1180, above: 160 }, waits: false },
  ])("$name", ({ frame, waits }) => {
    assert.strictEqual(NoticeRoom.waits(long, frame), waits);
  });
});
