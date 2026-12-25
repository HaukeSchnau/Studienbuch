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
