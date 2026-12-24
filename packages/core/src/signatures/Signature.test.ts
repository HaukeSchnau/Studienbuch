import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Signature } from "./Signature.ts";

const onBox = (strokes: ReadonlyArray<ReadonlyArray<Signature.Point>>, pad = Signature.box) =>
  Option.getOrUndefined(Signature.fromPoints(strokes, pad));

const decode = Schema.decodeOption(Signature.Strokes);

const tap = { x: 120, y: 210 };

/** A dense scribble over the whole box, which no small tolerance fits. */
const scribble = (seed: number) =>
  Array.from({ length: 200 }, (_, index) => ({
    x: 500 + 500 * Math.sin(index * 1.7 + seed),
    y: 175 + 175 * Math.cos(index * 2.3 + seed),
  }));

describe("Signature.fromPoints", () => {
  it.each([
    { rule: "a tap as a dot", strokes: [[tap]], is: "M120 210l0 0" },
    {
      rule: "a line without the points on it",
      strokes: [[tap, { x: 140, y: 210 }, { x: 160, y: 210 }]],
      is: "M120 210l40 0",
    },
    {
      rule: "a corner, and each stroke from its own start",
      strokes: [[tap, { x: 160, y: 210 }, { x: 160, y: 100 }], [], [{ x: 0, y: 0 }]],
      is: "M120 210l40 0 0 -110M0 0l0 0",
    },
    {
      rule: "a closed loop",
      strokes: [[tap, { x: 160, y: 250 }, tap]],
      is: "M120 210l40 40 -40 -40",
    },
    {
      rule: "what leaves the pad along its edge",
      strokes: [
        [
          { x: 990, y: 300 },
          { x: 1200, y: 400 },
        ],
      ],
      is: "M990 300l10 50",
    },
  ])("keeps $rule", ({ strokes, is }) => {
    expect(onBox(strokes)).toBe(is);
  });

  it("scales another pad onto the box, centred and undistorted", () => {
    const drawn = [
      [
        { x: 0, y: 0 },
        { x: 100, y: 100 },
      ],
    ];

    expect(Option.getOrUndefined(Signature.fromPoints(drawn, { width: 100, height: 100 }))).toBe(
      "M325 0l350 350",
    );
  });

  it("is none without a stroke", () => {
    expect(onBox([])).toBeUndefined();
    expect(onBox([[]])).toBeUndefined();
  });

  it("fits as many scribbles as the pad takes, simplifying more the more there is", () => {
    const few = onBox([scribble(0)]) ?? "";
    const most = onBox(Array.from({ length: Signature.maxStrokes }, (_, seed) => scribble(seed)));

    expect(few.length).toBeGreaterThan(1000);
    expect(most?.split("M")).toHaveLength(Signature.maxStrokes + 1);
  });
});

it("gives back each stroke's points", () => {
  expect(Signature.points(Signature.Strokes.make("M120 210l40 0 0 -110M5 6l0 0"))).toEqual([
    [tap, { x: 160, y: 210 }, { x: 160, y: 100 }],
    [
      { x: 5, y: 6 },
      { x: 5, y: 6 },
    ],
  ]);
});

describe("Signature.Strokes", () => {
  it.each(["", "M1 2", "M1 2l3", "M1 2l3 4 5", "M1 2l3 4z", "M1 2C3 4 5 6 7 8", "M1 2l3 4 "])(
    "refuses %j",
    (text) => {
      expect(Option.isNone(decode(text))).toBe(true);
    },
  );
});
