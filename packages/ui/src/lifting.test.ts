import { describe, expect, it } from "vite-plus/test";

import { placed, reach, released, within } from "./lifting.ts";

describe("a lifted picture", () => {
  const insets = { top: 47, bottom: 34 };

  it("lies whole between the bars, whichever way it is longer", () => {
    const window = { width: 390, height: 844 };

    expect(placed({ width: 1536, height: 2048 }, window, insets)).toEqual({
      left: 0,
      top: 150.5,
      width: 390,
      height: 520,
    });
    expect(placed({ width: 2048, height: 1024 }, window, insets).height).toBe(195);

    // A small window: the height decides, and it stands in the middle.
    const small = placed({ width: 1536, height: 2048 }, { width: 360, height: 640 }, insets);
    expect([small.top, small.height, small.left * 2 + small.width]).toEqual([107, 403, 360]);
  });

  it("goes down, on to the next, or back to its place", () => {
    const both = { previous: true, next: true };
    const after = (x: number, y: number, speed = 0, has = both) => released({ x, y, speed }, has);

    expect([after(5, 140), after(0, -140), after(3, 40, 1200), after(3, 40)]).toEqual([
      "down",
      "down",
      "down",
      "stays",
    ]);
    expect([after(-90, 10), after(90, 10), after(-40, 10)]).toEqual(["next", "previous", "stays"]);
    expect(after(-90, 10, 0, { previous: true, next: false })).toBe("stays");
  });

  it("moves only as far as it is larger than the window", () => {
    expect([reach(390, 2, 390), reach(200, 1.5, 390)]).toEqual([195, 0]);
    expect([within(300, 195), within(-300, 195), within(20, 195)]).toEqual([195, -195, 20]);
  });
});
