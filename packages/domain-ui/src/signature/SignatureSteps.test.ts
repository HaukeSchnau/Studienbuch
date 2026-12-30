import { expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";

import { SignatureSteps } from "./SignatureSteps.ts";

const { Step } = SignatureSteps;

/** The windows a page can change between: folded, wider so that only the field's corner moves, unfolded. */
const windows = [
  { page: { width: 400, height: 800 }, field: { left: 30, top: 300, width: 340, height: 300 } },
  { page: { width: 600, height: 800 }, field: { left: 130, top: 300, width: 340, height: 300 } },
  { page: { width: 850, height: 880 }, field: { left: 120, top: 320, width: 600, height: 420 } },
] as const;

const kinds = ["touch", "move", "lift", "layout", "next window", "first window", "clear"] as const;

/** Where the finger is on the screen after so many moves: always inside every window's field. */
const finger = (moves: number) => ({ x: 200 + 17 * (moves % 7), y: 400 + 23 * (moves % 5) });

/** One order of steps so far, and what the finger really did. */
interface Walk {
  readonly drawn: SignatureSteps.Drawn;
  readonly window: number;
  readonly moves: number;
  /** The finger is on the field. */
  readonly touching: boolean;
  /** The window the finger came down in, until a step came in while the field lay elsewhere, or it was emptied. */
  readonly began: number | undefined;
  /** The field's size as it was last told. */
  readonly told: number | undefined;
}

const count = ({ strokes }: SignatureSteps.Drawn) => strokes.flat().length;

const step = (walk: Walk, kind: (typeof kinds)[number]): Walk | undefined => {
  const { window, moves, touching, drawn } = walk;
  const { page, field } = windows[window] ?? windows[0];
  const { x, y } = finger(moves);
  const touch = { at: { x: x - field.left, y: y - field.top }, page, most: 36 };
  const after = (to: SignatureSteps.Step) => SignatureSteps.next(drawn, to);

  const elsewhere = window !== walk.began;

  switch (kind) {
    case "touch":
      return touching
        ? undefined
        : { ...walk, drawn: after(Step.Touched(touch)), touching: true, began: window };
    case "move": {
      const to = finger(moves + 1);
      const at = { x: to.x - field.left, y: to.y - field.top };

      return {
        ...walk,
        drawn: after(Step.Moved({ ...touch, at })),
        moves: moves + 1,
        began: elsewhere ? undefined : window,
      };
    }

    case "lift":
      return touching
        ? { ...walk, drawn: after(Step.Lifted(touch)), touching: false, began: undefined }
        : undefined;
    case "layout":
      return {
        ...walk,
        drawn: after(Step.Laid(field)),
        told: window,
        // The first one, and one of the same size, only say where the field already is.
        began: walk.told === undefined || sameSize(walk.told, window) ? walk.began : undefined,
      };
    case "next window":
      return { ...walk, window: (window + 1) % windows.length };
    case "first window":
      return window === 0 ? undefined : { ...walk, window: 0 };
    case "clear":
      return { ...walk, drawn: after(Step.Cleared()), began: undefined };
  }
};

const sameSize = (one: number, other: number) =>
  windows[one]?.field.width === windows[other]?.field.width;

// Two readers in a row found a wrong order here by hand. This walks through all of them.
it("draws what the finger drew and nothing else, in every order of up to seven steps", () => {
  const reached = { orders: 0, lines: 0, windowUnderFinger: 0, touchBeforeLayout: 0 };

  const walkOn = (walk: Walk, done: ReadonlyArray<string>) => {
    for (const kind of kinds) {
      const next = step(walk, kind);

      if (next === undefined) continue;

      const order = [...done, kind];
      const added = count(next.drawn) - count(walk.drawn);
      const newStroke = next.drawn.strokes.length > walk.drawn.strokes.length;
      const says = (rule: string) => `${order.join(", ")}: ${rule}`;

      reached.orders++;

      if (kind === "touch" || kind === "move" || kind === "lift") {
        const steady = walk.touching && walk.began === walk.window;
        const may = kind === "touch" || steady;

        if (added > 0 && !may) expect.fail(says("a field that moved took a point"));

        if (kind === "lift" && newStroke) expect.fail(says("letting go started a stroke"));

        const must = kind === "move" && steady && walk.told !== undefined;

        if (must && added !== 1) expect.fail(says("a move was lost"));

        if (kind === "move" && added > 0 && !newStroke) reached.lines++;
      } else if (kind === "clear") {
        if (count(next.drawn) > 0) expect.fail(says("something stayed"));
      } else if (added !== 0) {
        expect.fail(says("the drawing changed without a finger"));
      }

      if (kind.endsWith("window") && walk.touching) reached.windowUnderFinger++;

      if (kind === "layout" && walk.touching && walk.told === undefined)
        reached.touchBeforeLayout++;

      if (order.length < 7) walkOn(next, order);
    }
  };

  walkOn(
    {
      drawn: SignatureSteps.nothing,
      window: 0,
      moves: 0,
      touching: false,
      began: undefined,
      told: undefined,
    },
    [],
  );

  // It proves something only if it got to these.
  expect(reached.orders).toBeGreaterThan(100_000);
  expect(reached.lines).toBeGreaterThan(1000);
  expect(reached.windowUnderFinger).toBeGreaterThan(1000);
  expect(reached.touchBeforeLayout).toBeGreaterThan(1000);
});

it("starts no stroke after the last one the field takes, and lets that one go on", () => {
  const page = windows[0].page;
  const at = (x: number) => ({ at: { x, y: 100 }, page, most: 2 });

  const drawn = Arr.reduce(
    [
      Step.Laid({ width: 340, height: 300 }),
      ...[10, 20, 30].flatMap((x) => [
        Step.Touched(at(x)),
        Step.Moved(at(x + 5)),
        Step.Lifted(at(x + 5)),
      ]),
    ],
    SignatureSteps.nothing,
    (before, each) => SignatureSteps.next(before, each),
  );

  expect(drawn.strokes.map((stroke) => stroke.length)).toEqual([3, 3]);
});
