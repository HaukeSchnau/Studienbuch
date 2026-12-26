import { assert, describe, it } from "@effect/vitest";

import { Pages } from "./Pages.ts";

describe("Pages.arrange", () => {
  it.each([
    ["a phone", 390, 844, "One"],
    ["iPhone Duo, folded", 466, 678, "One"],
    ["one point too narrow", 641, 641, "One"],
    ["the narrowest two pages", 642, 642, "Beside"],
    ["the first Pixel Fold, open", 673, 841, "Beside"],
    ["Pixel 10 Pro Fold, open", 852, 883, "Beside"],
    ["the same, turned", 883, 852, "Beside"],
    ["iPhone Duo, open and sideways, less its rail", 867, 669, "Beside"],
    ["a wide window, however tall", 840, 2000, "Beside"],
    ["one point narrower and as tall", 839, 2000, "Below"],
    ["iPhone Duo, open and upright", 669, 951, "Below"],
    ["a 4:3 fold, open and upright", 768, 1024, "Below"],
    ["an iPad held upright", 820, 1180, "Below"],
    ["an iPad held sideways", 1180, 820, "Beside"],
    ["a phone's browser held sideways", 844, 390, "One"],
    ["the lower half of a split fold", 852, 440, "One"],
    ["one point too low", 852, 479, "One"],
    ["the lowest two pages", 852, 480, "Beside"],
    ["just too tall for its width", 779, 1000, "Below"],
    ["just square enough", 780, 1000, "Beside"],
  ] as const)("%s", (_, width, height, expected) => {
    assert.strictEqual(Pages.arrange({ width, height }, false), expected);
  });

  it("large text keeps one page at any width", () => {
    assert.strictEqual(Pages.arrange({ width: 1376, height: 1032 }, true), "One");
  });
});

it("a page may hold two pages and still be too narrow for the Übersicht's two lists", () => {
  const fold = { width: 749, height: 834 };

  assert.strictEqual(Pages.arrange(fold, false), "Beside");
  assert.isFalse(Pages.listsBeside(fold, 1));
  assert.isTrue(Pages.listsBeside({ width: 804, height: 834 }, 1));
  assert.isFalse(Pages.listsBeside({ width: 804, height: 834 }, 1.1));
});

describe("Pages.split", () => {
  it.each([
    ["Pixel 10 Pro Fold: at the crease", { width: 852, height: 883 }, 426, 426],
    [
      "a browser with its rail: at the window's middle",
      { width: 1064, height: 800, middle: 424 },
      424,
      640,
    ],
    ["iPhone Duo's rail at the right", { width: 867, height: 669, middle: 475.5 }, 475.5, 391.5],
    [
      "a rail that would leave too little at the left",
      { width: 672, height: 834, middle: 288 },
      321,
      351,
    ],
  ] as const)("%s", (_, frame, first, second) => {
    const halves = Pages.split(frame, "Beside");

    assert.deepStrictEqual([halves.first.width, halves.second.width], [first, second]);
  });

  it("one above the other, both have the whole width and half the height", () => {
    const half = { width: 669, height: 475.5 };

    assert.deepStrictEqual(Pages.split({ width: 669, height: 951 }, "Below"), {
      first: half,
      second: half,
    });
  });
});

describe("Pages.aside", () => {
  const fold = { width: 852, height: 883 };
  const rail = { width: 756, height: 883, middle: 330 };
  const least = { width: 642, height: 642 };

  it.each([
    ["a lesson on the left has it on the right", fold, { left: 52, width: 150 }, 426, 426],
    ["one on the right has it on the left", fold, { left: 690, width: 150 }, 0, 426],
    ["one just right of the middle stays clear", fold, { left: 370, width: 150 }, 0, 362],
    ["a grown day that reaches past the middle too", fold, { left: 60, width: 440 }, 508, 344],
    ["beside a rail the left half is the narrower one", rail, { left: 580, width: 140 }, 0, 330],
    ["it never gets too narrow for its rows", least, { left: 285, width: 110 }, 0, 321],
    ["without a place it is on the right", fold, undefined, 426, 426],
  ])("%s", (_, frame, tapped, left, width) => {
    assert.deepStrictEqual(Pages.aside(frame, tapped), { left, width });
  });
});
