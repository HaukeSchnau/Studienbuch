import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Signature } from "./Signature.ts";

const stored = (strokes: ReadonlyArray<ReadonlyArray<Signature.Point>>) =>
  Option.getOrUndefined(Signature.fromPoints(strokes, Signature.maxLength));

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
    expect(stored(strokes)).toBe(is);
  });

  it("is none without a stroke", () => {
    expect(stored([])).toBeUndefined();
    expect(stored([[]])).toBeUndefined();
  });

  it.each([
    { room: Signature.maxLength, strokes: 36 },
    { room: 720, strokes: 36 },
    { room: 598, strokes: 29 },
  ])("fits as many scribbles as the pad takes into $room characters", ({ room, strokes }) => {
    expect(Signature.strokesIn(room)).toBe(strokes);

    // The longest ends there are, from corner to corner, and a scribble between them.
    const most = Array.from({ length: strokes }, (_, seed) => [
      { x: 1000, y: 350 },
      ...scribble(seed),
      { x: 0, y: 0 },
    ]);

    const fitting = Option.getOrThrow(Signature.fromPoints(most, room));

    expect(fitting.length).toBeLessThanOrEqual(room);
    expect(fitting.split("M")).toHaveLength(strokes + 1);
  });

  it("simplifies more the less room there is", () => {
    const [large, small] = [Signature.maxLength, 720].map(
      (room) => Option.getOrThrow(Signature.fromPoints([scribble(1), scribble(2)], room)).length,
    );

    expect(large).toBeGreaterThan(small ?? 0);
  });
});

describe("Signature.fit", () => {
  const phone: Signature.Field = { width: 326, height: 394, line: 342 };
  const unfolded: Signature.Field = { width: 608, height: 487, line: 435 };
  const low: Signature.Field = { width: 256, height: 130, line: 78 };

  /** The pad before round nine: the box's own shape, its points scaled by the width alone. */
  const before: Signature.Field = {
    width: 326,
    height: 114.1,
    line: Signature.boxField.line * 0.326,
  };

  const line = (...points: ReadonlyArray<readonly [number, number]>) =>
    points.map(([x, y]) => ({ x, y }));

  const tall = [line([39, 328], [80, 37], [120, 300]), line([200, 60], [253, 210])];
  const small = [line([140, 342], [160, 320], [180, 342])];

  const moved = (strokes: typeof tall, place: Signature.Place) =>
    strokes.map((stroke) => stroke.map(Signature.placed(place)));

  const bounds = (strokes: typeof tall) => {
    const xs = strokes.flat().map(({ x }) => x);
    const ys = strokes.flat().map(({ y }) => y);
    const [left, top] = [Math.min(...xs), Math.min(...ys)];

    return { left, top, width: Math.max(...xs) - left, height: Math.max(...ys) - top };
  };

  it.each([
    { what: "a tall drawing", strokes: tall },
    { what: "a small one on the line", strokes: small },
    { what: "a dot in the corner", strokes: [line([0, 0])] },
    { what: "a line across all of it", strokes: [line([0, 200], [326, 200])] },
  ])("brings $what onto every field in its own proportions", ({ strokes }) => {
    for (const to of [Signature.boxField, unfolded, low, phone]) {
      const [was, is] = [
        bounds(strokes),
        bounds(moved(strokes, Signature.fit(strokes, phone, to))),
      ];

      expect(is.width * was.height).toBeCloseTo(is.height * was.width, 6);
      expect(is.left).toBeGreaterThanOrEqual(0);
      expect(is.top).toBeGreaterThanOrEqual(0);
      expect(is.left + is.width).toBeLessThanOrEqual(to.width);
      expect(is.top + is.height).toBeLessThanOrEqual(to.height);
    }
  });

  it("leaves what fits as large against the width as it was, on the line", () => {
    const { scale, y } = Signature.fit(small, phone, Signature.boxField);

    expect(scale).toBeCloseTo(1000 / 326, 6);
    expect(342 * scale + y).toBeCloseTo(Signature.boxField.line, 6);
  });

  it("changes nothing on the field it was drawn on", () => {
    expect(moved(tall, Signature.fit(tall, phone, phone))).toEqual(tall);
  });

  it("stores a drawing of the old pad's shape as the old pad did", () => {
    const strokes = [line([40, 80], [90, 20], [150, 95.4]), line([200, 60], [280, 70])];
    const scale = 1000 / 326;

    expect(stored(moved(strokes, Signature.fit(strokes, before, Signature.boxField)))).toBe(
      stored(strokes.map((stroke) => stroke.map(({ x, y }) => ({ x: x * scale, y: y * scale })))),
    );
  });

  it("stores a tall drawing so that the app one release back reads it", () => {
    const strokes = stored(moved(tall, Signature.fit(tall, phone, Signature.boxField))) ?? "";

    // What that app decodes, written out here so that a change of ours can't change it too.
    expect(strokes).toMatch(
      /^(?:M\d{1,4} \d{1,3}l-?\d{1,4} -?\d{1,3}(?: -?\d{1,4} -?\d{1,3})*)+$/u,
    );

    expect(strokes.length).toBeLessThanOrEqual(6144);

    // And what it draws: all of it inside 1000 x 350, as steep as it was signed.
    const is = bounds(
      Signature.points(Signature.Strokes.make(strokes)).map((stroke) => [...stroke]),
    );

    expect(is.left + is.width).toBeLessThanOrEqual(1000);
    expect(is.top + is.height).toBeLessThanOrEqual(350);
    expect(is.width / is.height).toBeCloseTo(214 / 291, 1);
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
